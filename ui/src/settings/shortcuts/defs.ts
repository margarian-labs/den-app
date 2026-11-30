import { KEY_DEFAULTS } from "../../keys";

/** The app's own keys: defaults, labels and the fixed keys Den shows but cannot change. */

/** Default combos by action id; a saved combo replaces one. */
export const DEFAULTS: Record<string, string> = KEY_DEFAULTS;

/** The changeable keys, in the pane's order; `button` marks the row the mockup draws with a Change key button. */
export const CHANGEABLE: { id: string; label: string; button: boolean }[] = [
  { id: "newSession", label: "New session", button: false },
  { id: "sessionList", label: "Session list", button: false },
  { id: "foldLeft", label: "Fold the left sidebar", button: true },
];

/** The label of a changeable action id. */
export function labelOf(id: string): string {
  return CHANGEABLE.find((key) => key.id === id)?.label ?? id;
}

/** Fixed rows Den shows without a Change button. */
export const FIXED_ROWS: { label: string; combos: string[]; join: string }[] = [
  { label: "Next and previous tab", combos: ["Ctrl+Tab", "Ctrl+Shift+Tab"], join: "/" },
  { label: "Go to tab", combos: ["Ctrl+1", "Ctrl+9"], join: "to" },
  { label: "Settings", combos: ["Ctrl+,"], join: "," },
];

/** Every fixed combo, for the refusal check. */
export function fixedTaken(): { combo: string; label: string }[] {
  const list: { combo: string; label: string }[] = [
    { combo: "Ctrl+Tab", label: "Next and previous tab" },
    { combo: "Ctrl+Shift+Tab", label: "Next and previous tab" },
    { combo: "Ctrl+,", label: "Settings" },
  ];
  for (let n = 1; n <= 9; n++) list.push({ combo: "Ctrl+" + n, label: "Go to tab" });
  return list;
}

/** Keys Claude Code uses in the terminal, taken from the mockup's script. */
export const CC_KEYS = ["b", "r", "o", "c", "d", "l", "t", "g", "z"];
