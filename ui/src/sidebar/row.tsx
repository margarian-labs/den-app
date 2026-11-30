import type { SessionInfo, TerminalId } from "../ipc";
import { resume, selectTab } from "../state/actions";
import { setState } from "../state/store";
import { relTime } from "./time";

type Look = "err" | "need" | "done" | "work" | "sleep" | "past";

function lookOf(row: SessionInfo): Look {
  if (row.state === "error") return "err";
  if (row.state === "needsYou") return "need";
  if (row.state === "done" && !row.seen) return "done";
  if (row.state === "working" || row.state === "starting") return "work";
  if (row.state === "asleep") return "sleep";
  return "past";
}

const WORD: Record<SessionInfo["state"], string> = {
  starting: "starting",
  idle: "idle",
  working: "working",
  needsYou: "needs you",
  done: "done",
  error: "error",
  ended: "ended",
  asleep: "asleep",
};

function lastFolder(cwd: string): string {
  const parts = cwd.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

export function Row({ row, selected }: { row: SessionInfo; selected: TerminalId | null }) {
  const look = lookOf(row);
  const on = row.terminal !== null && row.terminal === selected;
  const folder = lastFolder(row.cwd);
  const open = (): void => {
    if (row.terminal !== null) selectTab(row.terminal);
  };
  const resumeIt = (): void => {
    if (row.terminal === null) void resume(row.claudeSessionId);
  };
  const menu = (event: MouseEvent): void => {
    event.preventDefault();
    setState({ overlay: { kind: "menu", claudeSessionId: row.claudeSessionId, x: event.clientX, y: event.clientY } });
  };
  return (
    <div
      class={"v17s-sr v17s-sr-" + look + (on ? " v17s-on" : "")}
      onClick={open}
      onDblClick={resumeIt}
      onContextMenu={menu}
    >
      <span class={"v17d-dot v17d-st-" + look} />
      <div class="v17s-sr-m">
        <div class="v17s-l1">
          <span class="v17s-nm">{row.name ?? "Untitled session"}</span>
          <span class="v17s-tm">{relTime(row.lastActive)}</span>
        </div>
        <div class="v17s-l2">
          <span class="v17s-st">{WORD[row.state]}</span>
          {folder && <span class="v17s-mb">{folder}</span>}
        </div>
      </div>
    </div>
  );
}
