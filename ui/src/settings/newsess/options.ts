/** The Model select: Den's value for a new session, or none at all. */
export const NONE = "none";

export const MODEL_OPTIONS = [
  { id: NONE, label: "Default" },
  { id: "opus", label: "Opus" },
  { id: "sonnet", label: "Sonnet" },
  { id: "haiku", label: "Haiku" },
];

/** The Permission mode select, in the mockup's words; none leaves Claude Code's own mode. */
export const PERMISSION_OPTIONS = [
  { id: NONE, label: "Default" },
  { id: "default", label: "default" },
  { id: "acceptEdits", label: "accept edits" },
  { id: "plan", label: "plan" },
  { id: "auto", label: "auto" },
];

/** The value a select shows for `null`: the "Default" row. */
export const shown = (value: string | null): string => value ?? NONE;

/** The setting for a picked row: `null` for the "Default" row, else the id itself. */
export const picked = (id: string): string | null => (id === NONE ? null : id);
