import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { ackTerminal, attachTerminal, detachTerminal, resizeTerminal, writeTerminal } from "../ipc";
import type { TerminalId } from "../ipc";
import { denKeyAction } from "../keys";
import { getState, rowOfTerminal, subscribe } from "../state/store";
import type { Look } from "../state/store";
import { terminalTheme } from "../theme";
import { ADDONS } from "./addon-list";
import { guard } from "./addons";
import { translate } from "./keymap";

const ACK_DELAY_MS = 50;
const ACK_BATCH_BYTES = 256 * 1024;
const FIRST_OUTPUT_WAIT_MS = 100;
/** Well below the 1 MiB the program's input queue holds. */
const MAX_WRITE_BYTES = 64 * 1024;
const BUSY_RETRY_MS = 10;
const DEFAULT_FONT = "Cascadia Mono, Consolas, monospace";
const DEFAULT_FONT_SIZE = 13;

const encoder = new TextEncoder();

/** The look values one terminal draws with. */
interface AppliedLook {
  theme: string | undefined;
  fontFamily: string;
  fontSize: number;
}

const appliedOf = (look: Look): AppliedLook => ({
  theme: look.theme,
  fontFamily: look.termFont || DEFAULT_FONT,
  fontSize: look.termFontSize ?? DEFAULT_FONT_SIZE,
});

/** The zoom add-on's percent for a terminal; missing is 100. */
const zoomOf = (id: TerminalId): number => getState().zoom[id] ?? 100;

/** The font size a terminal draws with: its base size times its own zoom. */
const fontSizeOf = (base: number, id: TerminalId): number => Math.round((base * zoomOf(id)) / 100);

function join(chunks: Uint8Array[]): Uint8Array {
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  chunks.reduce((at, c) => (all.set(c, at), at + c.length), 0);
  return all;
}

/** Draws one terminal of the core. Used by the real UI and by the developer panel. */
export class DenTerminal {
  /** Every chunk the program wrote (`out`) and every chunk sent to it (`in`), for the byte log. */
  onBytes: ((direction: "out" | "in", bytes: Uint8Array) => void) | null = null;

  private readonly terminal: Terminal;
  private readonly fitAddon = new FitAddon();
  private readonly unsubscribe: () => void;
  private readonly cleanUps: { name: string; run: () => void }[] = [];
  private appliedLook: AppliedLook;
  private firstDrawn: (() => void) | null = null;
  private drawnBytes = 0;
  private ackTimer: number | null = null;
  private sentCols = 0;
  private sentRows = 0;
  private disposed = false;
  private outbox: Uint8Array[] = [];
  private sending: Promise<void> | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly id: TerminalId,
  ) {
    this.appliedLook = appliedOf(getState().look);
    this.terminal = new Terminal({
      allowProposedApi: false,
      scrollback: 10000,
      theme: terminalTheme(this.appliedLook.theme ?? "dark"),
      fontFamily: this.appliedLook.fontFamily,
      fontSize: fontSizeOf(this.appliedLook.fontSize, this.id),
      cursorBlink: false,
    });
    this.terminal.loadAddon(this.fitAddon);
    this.terminal.open(host);
    this.installAddons(host);
    this.terminal.attachCustomKeyEventHandler((event) => this.handleKey(event));
    host.addEventListener("paste", (event) => this.pasteImage(event), true);
    this.terminal.onData((data) => void this.send(encoder.encode(data)));
    this.terminal.onBinary((data) => void this.send(Uint8Array.from(data, (c) => c.charCodeAt(0))));
    this.unsubscribe = subscribe(() => this.followLook());
  }

  /** Installs every switched-on add-on; one that throws at install is skipped, the terminal goes on. */
  private installAddons(host: HTMLElement): void {
    const view = getState().look.terminalView ?? {};
    for (const addon of ADDONS) {
      if (view[addon.name] === false) continue;
      const cleanUp = guard(addon.name, () =>
        addon.install({
          terminal: this.terminal,
          id: this.id,
          host,
          fit: () => this.fit(),
          cwd: () => rowOfTerminal(this.id)?.cwd ?? null,
        }),
      );
      if (cleanUp) this.cleanUps.push({ name: addon.name, run: cleanUp });
    }
  }

  /** Resolves when the replay has been drawn. */
  attach(): Promise<void> {
    // The replay must be drawn at the final size: a full-screen program's output does not reflow.
    this.fit();
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(resolve, FIRST_OUTPUT_WAIT_MS);
      this.firstDrawn = () => {
        window.clearTimeout(timer);
        resolve();
      };
      attachTerminal(this.id, (chunk) => this.draw(chunk)).catch((error) => {
        window.clearTimeout(timer);
        reject(error);
      });
    });
  }

  /** Sends bytes as if they were typed. */
  send(bytes: Uint8Array): Promise<void> {
    this.onBytes?.("in", bytes);
    this.outbox.push(bytes);
    this.sending ??= this.drainOutbox();
    return this.sending;
  }

  // One call at a time: two calls in flight could reach the program in the wrong order.
  private async drainOutbox(): Promise<void> {
    while (this.outbox.length > 0) {
      const pending = join(this.outbox);
      this.outbox = [];
      for (let at = 0; at < pending.length; at += MAX_WRITE_BYTES) {
        await this.writeWhole(pending.subarray(at, at + MAX_WRITE_BYTES));
      }
    }
    this.sending = null;
  }

  /** Applies a look that changed since the terminal was last drawn: theme, font and size, then a fit. */
  private followLook(): void {
    const next = appliedOf(getState().look);
    const last = this.appliedLook;
    if (next.theme === last.theme && next.fontFamily === last.fontFamily && next.fontSize === last.fontSize) return;
    this.appliedLook = next;
    this.terminal.options.theme = terminalTheme(next.theme ?? "dark");
    this.terminal.options.fontFamily = next.fontFamily;
    this.terminal.options.fontSize = fontSizeOf(next.fontSize, this.id);
    this.fit();
  }

  /** Fits the terminal to its host and tells the program. */
  fit(): void {
    if (this.host.offsetWidth === 0 || this.host.offsetHeight === 0) return;
    this.fitAddon.fit();
    const { cols, rows } = this.terminal;
    if (cols === this.sentCols && rows === this.sentRows) return;
    this.sentCols = cols;
    this.sentRows = rows;
    resizeTerminal(this.id, cols, rows).catch(console.error);
  }

  size(): { cols: number; rows: number } {
    return { cols: this.terminal.cols, rows: this.terminal.rows };
  }

  focus(): void {
    this.terminal.focus();
  }

  /** Detaches from the core and frees everything. The program goes on. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe();
    for (const cleanUp of this.cleanUps) guard(cleanUp.name, cleanUp.run);
    this.cleanUps.length = 0;
    if (this.ackTimer !== null) window.clearTimeout(this.ackTimer);
    detachTerminal(this.id).catch(console.error);
    this.terminal.dispose();
  }

  private async writeWhole(bytes: Uint8Array): Promise<void> {
    for (;;) {
      try {
        return await writeTerminal(this.id, bytes);
      } catch (error) {
        // Keys typed after the session's Claude Code exited hit a closed pipe; that is expected.
        if (error !== "busy") return /broken pipe/i.test(String(error)) ? undefined : console.error(error);
      }
      await new Promise((resolve) => setTimeout(resolve, BUSY_RETRY_MS));
    }
  }

  private draw(chunk: Uint8Array): void {
    if (this.disposed) return;
    this.onBytes?.("out", chunk);
    this.terminal.write(chunk, () => {
      this.firstDrawn?.();
      this.firstDrawn = null;
      this.drawnBytes += chunk.length;
      this.scheduleAck();
    });
  }

  private scheduleAck(): void {
    if (this.disposed) return;
    if (this.drawnBytes >= ACK_BATCH_BYTES) {
      this.flushAck();
    } else if (this.ackTimer === null) {
      this.ackTimer = window.setTimeout(() => this.flushAck(), ACK_DELAY_MS);
    }
  }

  private flushAck(): void {
    if (this.ackTimer !== null) window.clearTimeout(this.ackTimer);
    this.ackTimer = null;
    const bytes = this.drawnBytes;
    this.drawnBytes = 0;
    if (bytes > 0) ackTerminal(this.id, bytes).catch(console.error);
  }

  private handleKey(event: KeyboardEvent): boolean {
    if (denKeyAction(event)) return false;
    const isPaste = event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && event.code === "KeyV";
    if (isPaste) return false;
    const isCopy = event.type === "keydown" && event.ctrlKey && event.shiftKey && event.code === "KeyC";
    if (isCopy) {
      event.preventDefault();
      this.copySelection();
      return false;
    }
    const sequence = translate(event);
    if (sequence === null) return true;
    if (event.type === "keydown") {
      event.preventDefault();
      void this.send(encoder.encode(sequence));
    }
    return false;
  }

  /** An image with no text on the clipboard goes to Claude Code as Alt+V, which reads the image itself. */
  private pasteImage(event: ClipboardEvent): void {
    const data = event.clipboardData;
    if (!data || data.types.includes("text/plain")) return;
    if (!Array.from(data.items).some((item) => item.type.startsWith("image/"))) return;
    event.preventDefault();
    event.stopPropagation();
    void this.send(encoder.encode("\x1bv"));
  }

  private copySelection(): void {
    const selection = this.terminal.getSelection();
    if (!selection) return;
    navigator.clipboard.writeText(selection).catch(() => {
      const area = document.createElement("textarea");
      area.value = selection;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
      this.terminal.focus();
    });
  }
}
