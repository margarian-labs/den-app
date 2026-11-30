import { useState } from "preact/hooks";
import type { SessionInfo, TerminalId, WorkspaceInfo } from "../ipc";
import { toggleWorkspace } from "../state/actions";
import { Row } from "./row";

const FIRST = 5;
const STEP = 10;

function Chevron() {
  return (
    <svg class="v17s-chev" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3.5 5.2 7 8.8l3.5-3.6" />
    </svg>
  );
}

interface BlockProps {
  workspace: WorkspaceInfo;
  rows: SessionInfo[];
  open: boolean;
  selected: TerminalId | null;
}

export function WorkspaceBlock({ workspace, rows, open, selected }: BlockProps) {
  const [shown, setShown] = useState(FIRST);
  const needs = rows.filter((row) => row.state === "needsYou").length;
  const hidden = rows.length > shown;
  const classes = ["v17s-ws"];
  if (workspace.id === "general") classes.push("v17s-ws-gen");
  if (!open) classes.push("v17s-folded");
  return (
    <div class={classes.join(" ")} style={{ "--wc": workspace.color ?? "#999999" }}>
      <div class="v17s-whd" onClick={() => toggleWorkspace(workspace.id)}>
        <Chevron />
        <span class="v17s-wn">{workspace.name}</span>
        {needs > 0 && (
          <span class="v17s-act v17s-act-need">
            <i />
            {needs}
          </span>
        )}
        <span class="v17s-cnt">{rows.length}</span>
      </div>
      <div class="v17s-rows">
        {rows.slice(0, shown).map((row) => (
          <Row key={row.claudeSessionId} row={row} selected={selected} />
        ))}
      </div>
      {hidden && (
        <div class="v17s-more">
          <button type="button" class="v17s-lk" onClick={() => setShown((count) => count + STEP)}>
            Show more
          </button>
          <span class="v17s-sep">·</span>
          <button type="button" class="v17s-lk" onClick={() => setShown(rows.length)}>
            Show all ({rows.length})
          </button>
        </div>
      )}
    </div>
  );
}
