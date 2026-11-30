import { useStore } from "../../state/store";

/** The worktree chip and base menu on the start page. */
export function WorktreeChip({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const available = useStore((s) => s.settings?.newSessions.worktreeOptions ?? false);
  if (!available) return null;
  return (
    <span
      class={"v17n-chip ix-wt-only" + (on ? " v17n-chip-wt" : " v17n-chip-muted")}
      data-menu="wt"
      onClick={onToggle}
    >
      <svg class="v17n-ico" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2.5" y="2.5" width="7" height="7" rx="1.2" />
        <rect x="6.5" y="6.5" width="7" height="7" rx="1.2" />
      </svg>
      <span class="v17n-v">Worktree: {on ? "new" : "off"}</span>
      <span class="v17n-caret">{"\u25BE"}</span>
    </span>
  );
}
