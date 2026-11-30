/** The `.v17st-tg` switch: click, Space and Enter toggle it. */
export function Toggle({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label?: string }) {
  const flip = (): void => onChange(!on);
  const key = (event: KeyboardEvent): void => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      flip();
    }
  };
  return (
    <span
      class={"v17st-tg" + (on ? " v17st-on" : "")}
      role="switch"
      aria-checked={on ? "true" : "false"}
      aria-label={label}
      tabindex={0}
      onClick={flip}
      onKeyDown={key}
    >
      <i />
    </span>
  );
}
