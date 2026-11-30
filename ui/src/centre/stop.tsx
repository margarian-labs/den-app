import { useLayoutEffect, useState } from "preact/hooks";
import type { TerminalId } from "../ipc";
import { actSession, cancelAct } from "../ipc";
import { rowOfTerminal, useStore } from "../state/store";
import "./stop.css";

function CancelX({ id }: { id: TerminalId }) {
  return (
    <span
      class="den-centre-x"
      title="Cancel the waiting action"
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        void cancelAct(id).catch(() => undefined);
      }}
    >
      <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
        <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
      </svg>
    </span>
  );
}

function StopPill({ id, onStop }: { id: TerminalId; onStop: () => void }) {
  return (
    <span
      id="ix-stop"
      class="v17sb-stop"
      title="Stop Claude (Esc)"
      onMouseDown={(event) => event.preventDefault()}
      onClick={() =>
        void actSession(id, { kind: "interrupt" })
          .then(() => onStop())
          .catch(() => undefined)
      }
    >
      <i></i>Stop<em>Esc</em>
    </span>
  );
}

function PendingLine({ id, label }: { id: TerminalId; label: string }) {
  return (
    <span class="v17sb-stop den-centre-pending" title="Den types it when the session is idle">
      {label} runs when the session is idle
      <CancelX id={id} />
    </span>
  );
}

/** The Stop pill and the waiting-action line, in the terminal's top-right corner. */
export function SessionStops({ id }: { id: TerminalId }) {
  const s = useStore((state) => state);
  const row = rowOfTerminal(id, s);
  const state = row?.state;
  const [stopped, setStopped] = useState(false);
  useLayoutEffect(() => {
    setStopped(false);
  }, [id, state]);
  if (!row) return null;
  const running = state === "working" && !stopped;
  if (!running && row.pending === null) return null;
  return (
    <div class="den-centre-stops">
      {running && <StopPill id={id} onStop={() => setStopped(true)} />}
      {row.pending !== null && <PendingLine id={id} label={row.pending} />}
    </div>
  );
}
