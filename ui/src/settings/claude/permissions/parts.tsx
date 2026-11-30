import type { ClaudeConfig } from "../../../ipc";
import { openPath } from "../../../ipc";

/** "User", "Project", "Local" or "Managed"; anything else stays as it is. */
export function scopeTitle(scope: string): string {
  if (scope === "user") return "User";
  if (scope === "project") return "Project";
  if (scope === "local") return "Local";
  if (scope === "managed") return "Managed";
  return scope;
}

const SCOPE_ORDER = ["user", "project", "local", "managed"];

export interface RuleFile {
  scope: string;
  path: string;
}

/** The settings files that hold at least one rule, in the mockup's scope order. */
export function ruleFiles(config: ClaudeConfig): RuleFile[] {
  const rows: RuleFile[] = [];
  for (const scope of SCOPE_ORDER) {
    if (!config.permissions.some((rule) => rule.scope === scope)) continue;
    const file = config.files.find((entry) => entry.scope === scope);
    if (file) rows.push({ scope, path: file.path });
  }
  return rows;
}

/** The mockup's quiet Open button: click, Space and Enter open the path. */
export function OpenButton({ path, label = "Open" }: { path: string; label?: string }) {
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
