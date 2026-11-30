import { NeedsCards } from "../needs";
import { setLook } from "../state/actions";
import { rowsOfWorkspace, useStore } from "../state/store";
import { SessionMenu } from "./menu";
import { Rail } from "./rail";
import { useResize } from "./resize";
import "./sidebar.css";
import { WorkspaceBlock } from "./workspace";

function FoldChevron() {
  return (
    <svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M8.6 3.5 5 7l3.6 3.5" />
    </svg>
  );
}

export function Sidebar() {
  const s = useStore((state) => state);
  const { width: live, begin } = useResize();
  if (s.look.leftFolded === true) {
    return (
      <>
        <Rail />
        {s.overlay?.kind === "menu" && <SessionMenu />}
      </>
    );
  }
  const open = s.look.openWorkspaces ?? [];
  const width = live ?? s.look.leftWidth;
  return (
    <>
      <aside class="v17-side" style={width === undefined ? undefined : { "--v17-lw": width + "px" }}>
        <NeedsCards />
        <div class="v17s-hd v17s-ws-head">
          <span class="v17s-lab v17s-clk">WORKSPACES</span>
          <span class="v17s-cnt">{s.workspaces.length}</span>
        </div>
        <div class="v17s-wwrap">
          <div class="v17s-wscroll">
            {s.workspaces.map((workspace) => (
              <WorkspaceBlock
                key={workspace.id}
                workspace={workspace}
                rows={rowsOfWorkspace(workspace.id, s)}
                open={open.includes(workspace.id)}
                selected={s.selected}
              />
            ))}
          </div>
        </div>
        <div
          class="v17rz-edge"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the left sidebar"
          aria-valuenow={width ?? 290}
          aria-valuemin={220}
          aria-valuemax={480}
          tabindex={0}
          title="Drag to resize - click the arrow to fold to icons"
          onPointerDown={begin}
        >
          <span class="v17rz-chev" title="Fold to icons" onClick={() => setLook({ leftFolded: true })}>
            <FoldChevron />
          </span>
        </div>
      </aside>
      {s.overlay?.kind === "menu" && <SessionMenu />}
    </>
  );
}
