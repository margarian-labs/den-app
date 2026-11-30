import { useEffect, useRef } from "preact/hooks";
import type { TerminalId } from "../ipc";
import { setTerminalSize } from "../state/actions";
import { DenTerminal } from "../terminal/term";

const REFIT_DELAY_MS = 150;

const live = new Map<TerminalId, DenTerminal>();

export const terminalOf = (id: TerminalId): DenTerminal | undefined => live.get(id);

function fitAndReport(terminal: DenTerminal): void {
  terminal.fit();
  const { cols, rows } = terminal.size();
  setTerminalSize(cols, rows);
}

/** One terminal per tab, alive for as long as the tab exists. It attaches the first time it is shown. */
export function TerminalView({ id, visible }: { id: TerminalId; visible: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<DenTerminal | null>(null);
  const attached = useRef(false);
  const shown = useRef(visible);
  shown.current = visible;

  useEffect(() => {
    if (!host.current) return;
    const created = new DenTerminal(host.current, id);
    terminal.current = created;
    live.set(id, created);
    return () => {
      live.delete(id);
      terminal.current = null;
      created.dispose();
    };
  }, [id]);

  useEffect(() => {
    const element = host.current;
    const current = terminal.current;
    if (!visible || !element || !current) return;
    let timer: number | undefined;
    const frame = requestAnimationFrame(() => {
      fitAndReport(current);
      if (!attached.current) {
        attached.current = true;
        current
          .attach()
          .then(() => {
            if (!shown.current) return;
            fitAndReport(current);
            current.focus();
          })
          .catch(console.error);
      } else {
        current.focus();
      }
    });
    const watch = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => fitAndReport(current), REFIT_DELAY_MS);
    });
    watch.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      watch.disconnect();
    };
  }, [visible]);

  return <div class={visible ? "den-term-host" : "den-term-host den-term-hidden"} ref={host} />;
}
