import type { TargetedPointerEvent } from "preact";
import { setLook } from "../state/actions";

function FoldChevron() {
  return (
    <svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M5.4 3.5 9 7l-3.6 3.5" />
    </svg>
  );
}

/** The inspector's left edge: drag to resize, the arrow folds to the icon rail. */
export function Edge({
  width,
  begin,
}: {
  width: number;
  begin: (event: TargetedPointerEvent<HTMLElement>) => void;
}) {
  return (
    <div
      class="v17rz-edge"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the right sidebar"
      aria-valuenow={width}
      aria-valuemin={350}
      tabindex={0}
      title="Drag to resize - click the arrow to fold to icons"
      onPointerDown={begin}
    >
      <span class="v17rz-chev" title="Fold to icons" onClick={() => setLook({ rightFolded: true })}>
        <FoldChevron />
      </span>
    </div>
  );
}
