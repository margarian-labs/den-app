import { DenMark, moodOf } from "../brand/den";
import type { SessionInfo, SessionState, WorkspaceInfo } from "../ipc";
import { relTime } from "./rows";

const TAG_CLASS: Record<string, string> = {
  gen: "v17d-gen",
  nwd: "v17d-nwd",
  hlx: "v17d-hlx",
  ldg: "v17d-ldg",
};

const STATE_WORDS: Record<SessionState, string> = {
  starting: "starting",
  idle: "idle",
  working: "working",
  needsYou: "needs you",
  done: "done",
  error: "error",
  ended: "ended",
  asleep: "asleep",
};

interface RowProps {
  row: SessionInfo;
  workspace: WorkspaceInfo | undefined;
  isOpen: boolean;
  current: boolean;
  selected: boolean;
  onPick: () => void;
}

export function Row({ row, workspace, current, selected, onPick }: RowProps) {
  const name = row.name ?? "Untitled session";
  const tint = workspace ? (TAG_CLASS[workspace.short.toLowerCase()] ?? "") : "";
  const title = [name, workspace?.name, STATE_WORDS[row.state]].filter((part) => part != null).join(" - ");
  const cls = "v17tl-row" + (current ? " v17tl-cur" : "") + (selected ? " v17tl-sel" : "");
  return (
    <div class={cls} title={title} onClick={onPick}>
      <span class={"v17tl-ico " + tint} style={tint || !workspace?.color ? undefined : { color: workspace.color, borderColor: workspace.color }}>
        <DenMark size={16} mood={moodOf(row.state)} />
      </span>
      <span class="v17tl-t">
        <span class="v17tl-n">{name}</span>
        <span class="v17tl-m">
          {workspace && <span class="v17tl-ws">{workspace.name}</span>}
          {workspace ? " \u00b7 " : ""}
          {relTime(row.lastActive)}
        </span>
      </span>
      <span />
    </div>
  );
}
