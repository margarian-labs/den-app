/** One tickable row of the uninstaller, as the mockup's `.wun-row`. */
const CHECK = (
  <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M2.6 6.3 5 8.7l4.4-5.2" />
  </svg>
);

export function UndoRow({
  name,
  detail,
  ticked,
  canUndo,
  onToggle,
}: {
  name: string;
  detail: string;
  ticked: boolean;
  canUndo: boolean;
  onToggle?: () => void;
}) {
  const on = ticked && canUndo;
  return (
    <div
      class={"wun-row" + (on ? " wun-on" : "") + (canUndo ? "" : " den-uninstall-dis")}
      role="checkbox"
      aria-checked={on}
      aria-disabled={!canUndo}
      tabindex={canUndo ? 0 : -1}
      onClick={canUndo && onToggle ? onToggle : undefined}
    >
      <span class="wun-c">{CHECK}</span>
      <span class="wun-x">
        <b>{name}</b>
        <span>{detail}</span>
      </span>
    </div>
  );
}
