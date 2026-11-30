import { openPath } from "../../../ipc";

/** "User", "Project", "Local" or "Managed"; anything else stays as it is. */
export function scopeTitle(scope: string): string {
  if (scope === "user") return "User";
  if (scope === "project") return "Project";
  if (scope === "local") return "Local";
  if (scope === "managed") return "Managed";
  return scope;
}

/** The quiet scope tag the mockup puts at the label's end. */
export function ScopeChip({ scope }: { scope: string }) {
  return <span class="v17sc-chip">{scopeTitle(scope)}</span>;
}

/** The mockup's Open folder button: click, Space and Enter open the path. */
export function OpenButton({ path, label }: { path: string; label: string }) {
  const open = (): void => void openPath(path).catch(() => undefined);
  return (
    <span
      class="v17d-btn v17st-btn"
      role="button"
      tabindex={0}
      title={path}
      onClick={open}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          open();
        }
      }}
    >
      {label}
    </span>
  );
}

/** A switch that only shows the state; the mockup's own toggle look, not clickable. */
export function ReadOnlyToggle({ on }: { on: boolean }) {
  return (
    <span class={"v17st-tg den-extensions-ro" + (on ? " v17st-on" : "")} role="switch" aria-checked={on ? "true" : "false"} aria-disabled="true" title="Read-only in Den for now">
      <i />
    </span>
  );
}
