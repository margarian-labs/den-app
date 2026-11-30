import type { TerminalId } from "../src/ipc";
import * as ipc from "../src/ipc";
import { DenTerminal } from "../src/terminal/term";
import { installWindowState } from "../src/window-state";

declare global {
  interface Window {
    /** A test sets this to an empty array to keep every byte in and out. */
    denCapture?: ["out" | "in", number, number[]][];
  }
}

installWindowState();

function el(tag: string, className?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

const logStart = performance.now();

const app = document.getElementById("app");
if (!app) throw new Error("missing #app");

const left = el("div", "left");
const main = el("div", "main");
app.append(left, main);

interface Field {
  row: HTMLElement;
  input: HTMLInputElement;
}

function labeled(text: string, input: HTMLElement): Field {
  const label = el("label");
  label.append(text, input);
  return { row: label, input: input as HTMLInputElement };
}

function textField(label: string, value: string, placeholder: string): Field {
  const input = el("input") as HTMLInputElement;
  input.type = "text";
  input.value = value;
  input.placeholder = placeholder;
  return labeled(label, input);
}

const program = textField("Program", "", "empty = Claude Code");
const args = textField("Arguments", "", "");
const cwd = textField("Working folder", "C:\\", "");

const envLabel = el("label");
const env = el("textarea") as HTMLTextAreaElement;
env.rows = 4;
env.placeholder = "NAME=value";
envLabel.append("Environment", env);

const cols = el("input") as HTMLInputElement;
cols.type = "number";
cols.value = "100";
const rows = el("input") as HTMLInputElement;
rows.type = "number";
rows.value = "30";
const dimensions = el("div", "dimensions");
dimensions.append(labeled("Columns", cols).row, labeled("Rows", rows).row);

const startButton = el("button");
startButton.textContent = "Start";
const launchError = el("div", "error");

const form = el("div", "launch");
form.append(program.row, args.row, cwd.row, envLabel, dimensions, startButton, launchError);

const list = el("div", "terminals");
left.append(form, list);

const terminalArea = el("div", "terminal");
const logSection = el("div", "log-section");
main.append(terminalArea, logSection);

const logBody = el("tbody");
const logTable = el("table", "log-table");
logTable.append(logBody);
const logView = el("div", "log");
logView.append(logTable);

const toolbar = el("div", "log-toolbar");
const clearButton = el("button");
clearButton.textContent = "Clear";
const pauseLabel = el("label");
const pauseBox = el("input") as HTMLInputElement;
pauseBox.type = "checkbox";
pauseLabel.append(pauseBox, "Pause");
const filterSelect = el("select") as HTMLSelectElement;
for (const value of ["all", "out", "in"]) {
  const option = el("option") as HTMLOptionElement;
  option.value = value;
  option.textContent = value;
  filterSelect.append(option);
}
const hexFilter = el("input") as HTMLInputElement;
hexFilter.type = "text";
hexFilter.placeholder = "hex filter";
toolbar.append(clearButton, pauseLabel, filterSelect, hexFilter);

const sendBox = el("div", "send-box");
const sendInput = el("input") as HTMLInputElement;
sendInput.type = "text";
sendInput.placeholder = "Send";
const sendButton = el("button");
sendButton.textContent = "Send";
sendBox.append(sendInput, sendButton);

logSection.append(toolbar, logView, sendBox);

interface Entry {
  id: TerminalId;
  pid: number;
  running: boolean;
  exitCode: number | null;
  paused: boolean;
  claudeSessionId: string | null;
  state: ipc.SessionState;
  detail: string | null;
  term: DenTerminal | null;
  host: HTMLElement | null;
}

const entries = new Map<TerminalId, Entry>();
let selectedId: TerminalId | null = null;

interface LogRow {
  time: number;
  direction: "out" | "in";
  length: number;
  hex: string;
  text: string;
}

const log: LogRow[] = [];
const MAX_ROWS = 500;
const HEX_LIMIT = 64;
const HEX_DIGITS = "0123456789abcdef";
let logPaused = false;

function toHex(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < Math.min(bytes.length, HEX_LIMIT); i++) {
    parts.push(HEX_DIGITS[bytes[i] >> 4] + HEX_DIGITS[bytes[i] & 15]);
  }
  return parts.join(" ");
}

function toText(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < Math.min(bytes.length, HEX_LIMIT); i++) {
    text += bytes[i] >= 32 && bytes[i] <= 126 ? String.fromCharCode(bytes[i]) : ".";
  }
  return text;
}

function admit(row: LogRow): boolean {
  if (filterSelect.value !== "all" && row.direction !== filterSelect.value) return false;
  const query = hexFilter.value.trim().toLowerCase().replace(/ /g, "");
  return query === "" || row.hex.replace(/ /g, "").includes(query);
}

function tableRow(row: LogRow): HTMLTableRowElement {
  const tr = el("tr") as HTMLTableRowElement;
  tr.classList.add(row.direction === "in" ? "dir-in" : "dir-out");
  const values: [string, string][] = [
    ["time", row.time.toFixed(1)],
    ["dir", row.direction],
    ["length", String(row.length)],
    ["hex", row.hex + (row.length > HEX_LIMIT ? "..." : "")],
    ["text", row.text],
  ];
  for (const [className, value] of values) {
    const td = el("td", className);
    td.textContent = value;
    tr.append(td);
  }
  return tr;
}

function rebuildLog(): void {
  logBody.textContent = "";
  for (const row of log) if (admit(row)) logBody.append(tableRow(row));
}

function addBytes(direction: "out" | "in", bytes: Uint8Array): void {
  window.denCapture?.push([direction, performance.now(), Array.from(bytes)]);
  if (logPaused) return;
  if (log.length >= MAX_ROWS) {
    const oldest = log.shift();
    if (oldest && admit(oldest) && logBody.firstChild) logBody.firstChild.remove();
  }
  const row: LogRow = {
    time: Math.round(performance.now() - logStart),
    direction,
    length: bytes.length,
    hex: toHex(bytes),
    text: toText(bytes),
  };
  log.push(row);
  if (admit(row)) logBody.append(tableRow(row));
}

clearButton.addEventListener("click", () => {
  log.length = 0;
  rebuildLog();
});

pauseBox.addEventListener("change", () => {
  logPaused = pauseBox.checked;
});

filterSelect.addEventListener("change", rebuildLog);
hexFilter.addEventListener("input", rebuildLog);

function entryRow(entry: Entry): HTMLElement {
  const row = el("div", "term-row");
  row.classList.toggle("selected", entry.id === selectedId);
  const info = el("div", "info");
  const state = entry.running ? "running" : "exited (" + entry.exitCode + ")";
  const paused = entry.paused ? "  paused" : "";
  const session = entry.claudeSessionId ? "  " + entry.claudeSessionId.slice(0, 8) : "";
  const said = entry.state === "starting" ? "" : "  " + entry.state + (entry.detail ? ": " + entry.detail : "");
  info.textContent = `#${entry.id}  pid ${entry.pid}  ${state}${paused}${session}${said}`;
  row.append(info);
  if (!entry.running) {
    const forget = el("button");
    forget.textContent = "Forget";
    forget.addEventListener("click", (event) => {
      event.stopPropagation();
      void ipc
        .forgetTerminal(entry.id)
        .then(() => removeEntry(entry.id))
        .catch(() => undefined);
    });
    row.append(forget);
  }
  const kill = el("button");
  kill.textContent = "Kill";
  kill.addEventListener("click", (event) => {
    event.stopPropagation();
    void ipc.killTerminal(entry.id).catch(() => undefined);
  });
  row.append(kill);
  row.addEventListener("click", () => select(entry.id));
  return row;
}

function renderList(): void {
  list.textContent = "";
  for (const entry of entries.values()) list.append(entryRow(entry));
}

function removeEntry(id: TerminalId): void {
  const entry = entries.get(id);
  if (!entry) return;
  entries.delete(id);
  if (selectedId === id) {
    selectedId = null;
    if (entry.term) entry.term.dispose();
    if (entry.host) entry.host.remove();
  }
  renderList();
}

function setEntry(entry: Entry): void {
  entries.set(entry.id, entry);
  renderList();
}

function select(id: TerminalId): void {
  if (id === selectedId) return;
  const previous = selectedId === null ? undefined : entries.get(selectedId);
  if (previous) {
    if (previous.term) previous.term.dispose();
    if (previous.host) previous.host.remove();
    previous.term = null;
    previous.host = null;
  }
  selectedId = id;
  const entry = entries.get(id);
  if (entry) {
    const host = el("div", "terminal-host");
    terminalArea.append(host);
    const term = new DenTerminal(host, id);
    term.onBytes = (direction, bytes) => addBytes(direction, bytes);
    entry.host = host;
    entry.term = term;
    void term
      .attach()
      .then(() => {
        if (selectedId !== id) return;
        term.fit();
        term.focus();
      })
      .catch(() => undefined);
  }
  renderList();
}

async function start(): Promise<void> {
  launchError.textContent = "";
  const envPairs: [string, string][] = [];
  for (const line of env.value.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const at = trimmed.indexOf("=");
    if (at < 0) {
      launchError.textContent = "Bad environment line: " + trimmed;
      return;
    }
    envPairs.push([trimmed.slice(0, at), trimmed.slice(at + 1)]);
  }
  const request: ipc.StartRequest = {
    cwd: cwd.input.value,
    program: program.input.value || null,
    args: args.input.value.split(" ").filter((part) => part.length > 0),
    env: envPairs,
    cols: Number(cols.value) || 100,
    rows: Number(rows.value) || 30,
  };
  try {
    const started = await ipc.startTerminal(request);
    setEntry({
      id: started.id,
      pid: started.pid,
      running: true,
      exitCode: null,
      paused: false,
      claudeSessionId: started.claudeSessionId,
      state: "starting",
      detail: null,
      term: null,
      host: null,
    });
    select(started.id);
    void refresh(started.id);
  } catch (error) {
    launchError.textContent = String(error);
  }
}

// Events that came before the row existed found no row: the exit and the first states.
async function refresh(id: TerminalId): Promise<void> {
  const info = (await ipc.listTerminals()).find((t) => t.id === id);
  const entry = entries.get(id);
  if (!info || !entry) return;
  entry.state = info.state;
  entry.detail = info.detail;
  if (!info.running) {
    entry.running = false;
    entry.exitCode = info.exitCode;
  }
  renderList();
}

startButton.addEventListener("click", () => void start());

function send(): void {
  const entry = selectedId === null ? undefined : entries.get(selectedId);
  if (!entry || !entry.term) return;
  void entry.term.send(parseEscapes(sendInput.value)).catch(() => undefined);
}

sendButton.addEventListener("click", send);
sendInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    send();
  }
});

let resizeTimer: number | null = null;
window.addEventListener("resize", () => {
  if (resizeTimer !== null) clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    const entry = selectedId === null ? undefined : entries.get(selectedId);
    if (entry && entry.term) entry.term.fit();
  }, 100);
});

export function parseEscapes(text: string): Uint8Array {
  const encoder = new TextEncoder();
  const bytes: number[] = [];
  const pushChar = (at: number): number => {
    const first = text.charCodeAt(at);
    const next = first >= 0xd800 && first <= 0xdbff && at + 1 < text.length ? text.charCodeAt(at + 1) : 0;
    const wide = next >= 0xdc00 && next <= 0xdfff;
    bytes.push(...encoder.encode(text.slice(at, at + (wide ? 2 : 1))));
    return wide ? 2 : 1;
  };
  let i = 0;
  while (i < text.length) {
    if (text[i] !== "\\") {
      i += pushChar(i);
    } else if (i + 1 >= text.length) {
      bytes.push(92);
      i++;
    } else {
      const next = text[i + 1];
      if (next === "r") {
        bytes.push(13);
        i += 2;
      } else if (next === "n") {
        bytes.push(10);
        i += 2;
      } else if (next === "t") {
        bytes.push(9);
        i += 2;
      } else if (next === "e") {
        bytes.push(27);
        i += 2;
      } else if (next === "\\") {
        bytes.push(92);
        i += 2;
      } else if (next === "x" && /^[0-9a-fA-F]{2}$/.test(text.slice(i + 2, i + 4))) {
        bytes.push(parseInt(text.slice(i + 2, i + 4), 16));
        i += 4;
      } else {
        bytes.push(92);
        i++;
      }
    }
  }
  return new Uint8Array(bytes);
}

function sameBytes(bytes: Uint8Array, expected: number[]): boolean {
  return bytes.length === expected.length && expected.every((byte, at) => bytes[at] === byte);
}

function selfCheck(): void {
  console.assert(sameBytes(parseEscapes("a\\x41\\e[A\\r"), [0x61, 0x41, 0x1b, 0x5b, 0x41, 0x0d]), "selftest hex/e/CR");
  console.assert(sameBytes(parseEscapes("a\\nb\\t\\\\c"), [0x61, 0x0a, 0x62, 0x09, 0x5c, 0x63]), "selftest n/t/backslash");
  console.assert(sameBytes(parseEscapes("\\xZZ \\q \\"), [0x5c, 0x78, 0x5a, 0x5a, 0x20, 0x5c, 0x71, 0x20, 0x5c]), "selftest bad escapes");
  console.assert(sameBytes(parseEscapes("é€"), [0xc3, 0xa9, 0xe2, 0x82, 0xac]), "selftest utf8");
}

if (new URLSearchParams(location.search).has("selftest")) selfCheck();

void ipc
  .onCoreEvent((event) => {
    const entry = entries.get(event.id);
    if (!entry) return;
    if (event.type === "exited") {
      entry.running = false;
      entry.exitCode = event.code;
      entry.paused = false;
    } else if (event.type === "state") {
      entry.state = event.state;
      entry.detail = event.detail;
    } else if (event.type === "paused") {
      entry.paused = true;
    } else {
      entry.paused = false;
    }
    renderList();
  })
  .catch(() => undefined);

void ipc
  .listTerminals()
  .then((infos) => {
    for (const info of infos) {
      entries.set(info.id, {
        id: info.id,
        pid: info.pid,
        running: info.running,
        exitCode: info.exitCode,
        paused: false,
        claudeSessionId: info.claudeSessionId,
        state: info.state,
        detail: info.detail,
        term: null,
        host: null,
      });
    }
    renderList();
  })
  .catch(() => undefined);
