import { useEffect, useState } from "preact/hooks";
import type { SessionInfo } from "../ipc";
import { rowOfTerminal, useStore } from "../state/store";
import { ContextMenu } from "./ctx";
import { ModeChip } from "./mode";
import { ModelMenus } from "./model";
import { UpdateItem } from "../update";
import { ViewChip } from "./view";

const lastPart = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

function tokenText(value: number, exact: boolean): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1000) return exact ? `${(value / 1000).toFixed(1)}k` : `${Math.floor(value / 1000)}k`;
  return String(value);
}

function timeText(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function StatusBar() {
  const s = useStore((state) => state);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const row = s.selected === null ? undefined : rowOfTerminal(s.selected, s);
  if (!row) return <div class="v17c-dock" />;

  const status = row.status;
  const hidden = s.look.statusHidden ?? [];
  const hide = (id: string): boolean => hidden.includes(id);
  const branch = hide("branch") ? null : (status?.branch ?? null);
  const folder = !hide("folder");
  const model = hide("model") ? null : (status?.model ?? null);
  const effort = hide("effort") ? null : (status?.effort ?? null);
  const mode = hide("mode") ? null : (status?.permissionMode ?? null);
  const tokens = status?.contextTokens ?? null;
  const limit = status?.contextLimit ?? null;
  const time = !hide("time");
  const cost = hide("cost") ? null : (status?.costUsd ?? null);
  const context =
    hide("context") || tokens === null || limit === null || limit <= 0
      ? null
      : { tokens, limit, pct: Math.round((tokens / limit) * 100) };
  const hasHow = model !== null || effort !== null || mode !== null;
  const chipRow: SessionInfo =
    status === null ? row : { ...row, status: { ...status, model, effort, permissionMode: mode } };
  const workspace = s.workspaces.find((w) => w.id === row.workspace);

  return (
    <div class="v17c-dock">
      {branch !== null && (
        <span class="v17-stchip v17-stchip-branch" title={branch}>
          {branch}
        </span>
      )}
      {folder && (
        <span class="v17-dock-folder" title={row.cwd}>
          {`${workspace?.name ?? row.workspace}\\${lastPart(row.cwd)}`}
        </span>
      )}
      {hasHow && <span class="v17c-sep" />}
      <ModelMenus row={chipRow} />
      <ModeChip row={chipRow} />
      {hasHow && <span class="v17c-sep" />}
      {context !== null && (
        <span
          class={"v17c-dk v17ch-ctxg" + (context.tokens >= 480000 ? " v17cs-ctx-warn" : "")}
          title="Context and session size - click for Continue fresh"
        >
          <span
            class="v17ch-ctxg-i"
            title={`Context: ${context.pct}% used, ${tokenText(context.tokens, true)} of ${tokenText(context.limit, true)} tokens`}
          >
            <b class="v17-ctx-v">{context.pct}%</b>
            <span class="v17-ctx-bar">
              <i style={{ width: `${context.pct}%` }} />
            </span>
            <span class="v17-ctx-gray">
              {tokenText(context.tokens, false)} / {tokenText(context.limit, false)}
            </span>
          </span>
        </span>
      )}
      <ContextMenu row={row} />
      {time && (
        <span class="v17c-dk" title="Session time">
          <span class="v17-clock">&#9201;</span>
          <b>{timeText(Math.max(0, now - row.created))}</b>
        </span>
      )}
      {cost !== null && (
        <span class="v17c-dk" title="Session cost">
          <b class="v17-dock-cost">{`$${cost.toFixed(2)}`}</b>
        </span>
      )}
      <span class="v17-dockgap" />
      <ViewChip row={row} />
      {row.chrome && (
        <span class="v17c-dk v17sb-chrome" title="Claude is using Chrome in this session">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="2" y="3" width="12" height="10" rx="1.8" />
            <path d="M2 6.2h12" />
          </svg>{" "}
          Chrome
        </span>
      )}
      {row.remoteControl !== null && (
        <span
          class={"v17c-dk v17-rc" + (row.remoteControl ? "" : " v17-rc-off")}
          title={row.remoteControl ? "Remote control is on" : "Remote control is off"}
        >
          <span class="v17-remote-dot"></span>
          <span class="v17-remote-on">{row.remoteControl ? "rc on" : "rc off"}</span>
        </span>
      )}
      <span class="v17c-sep" />
      <span
        class="v17c-dk"
        title={`Copy session id ${row.claudeSessionId.slice(0, 13)}...`}
        onClick={() => void navigator.clipboard.writeText(row.claudeSessionId).catch(() => undefined)}
      >
        <span class="v17c-copy">
          <svg
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
            <path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" />
          </svg>
        </span>
      </span>
      <UpdateItem />
    </div>
  );
}
