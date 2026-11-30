import { setLook } from "../state/actions";
import { useStore } from "../state/store";

/** The folded left sidebar: one button per workspace and the edge that opens it again. */
export function Rail() {
  const workspaces = useStore((s) => s.workspaces);
  return (
    <nav class="v17rz-rail v17rz-l den-sidebar-rail" aria-label="Sidebar (folded)">
      {workspaces.map((workspace) => (
        <button
          key={workspace.id}
          type="button"
          class="v17rz-tgb"
          style={{ "--wc": workspace.color ?? "#999999" }}
          title={workspace.name}
        >
          <span class="v17rz-tag">{workspace.short}</span>
        </button>
      ))}
      <span class="v17rz-flex" />
      <div
        class="v17rz-edge"
        role="separator"
        aria-orientation="vertical"
        aria-label="Left sidebar: drag or press Enter to open"
        tabindex={0}
        title="Drag to open - click the arrow to open"
        onClick={() => setLook({ leftFolded: false })}
      >
        <span class="v17rz-chev" title="Open the sidebar">
          <svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M5.4 3.5 9 7l-3.6 3.5" />
          </svg>
        </span>
      </div>
    </nav>
  );
}
