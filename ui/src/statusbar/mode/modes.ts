/** The permission modes Claude Code reports, in menu order. */
export interface ModeRow {
  /** The value Claude Code uses (row.status.permissionMode). */
  value: string;
  /** The words the menu and the chip show. */
  name: string;
  note: string;
  /** The chip colour class; bypass keeps the base .v17-bypass colour. */
  cls: string;
  /** True when the row switches the session; bypass and auto need a restart. */
  acts: boolean;
}

export const MODE_ROWS: ModeRow[] = [
  { value: "default", name: "default", note: "asks before edits and commands", cls: "v17sb-m-default", acts: true },
  { value: "acceptEdits", name: "accept edits", note: "edits files without asking", cls: "v17sb-m-accept", acts: true },
  { value: "plan", name: "plan", note: "plans only, makes no changes", cls: "v17sb-m-plan", acts: true },
  { value: "bypassPermissions", name: "bypass", note: "never asks", cls: "", acts: false },
  { value: "auto", name: "auto", note: "a classifier decides what to ask", cls: "v17sb-m-auto", acts: false },
];

/** The chip for a mode; null (no chip) for null and unknown values. */
export function chipOf(mode: string | null): ModeRow | null {
  return MODE_ROWS.find((row) => row.value === mode) ?? null;
}
