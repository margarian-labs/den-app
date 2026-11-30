import { keyName } from "../../keys";
import { CC_KEYS, DEFAULTS, fixedTaken, labelOf } from "./defs";

/** A press reduced to the combo's parts. */
export interface Combo {
  key: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

/** Reads a "Ctrl+Shift+K" style combo into its parts. */
export function parse(combo: string): Combo {
  const parts = combo.split("+");
  const key = parts[parts.length - 1] ?? "";
  return { key, ctrl: parts.includes("Ctrl"), alt: parts.includes("Alt"), shift: parts.includes("Shift") };
}

/** The combo a press stands for; null for a modifier-only press. */
export function comboOf(event: KeyboardEvent): Combo | null {
  if (["Control", "Shift", "Alt", "Meta", "Dead"].includes(event.key)) return null;
  if (event.key.length === 0) return null;
  return {
    key: keyName(event),
    ctrl: !!(event.ctrlKey || event.metaKey),
    alt: !!event.altKey,
    shift: !!event.shiftKey,
  };
}

/** The same combo as text: "Ctrl+Shift+K". */
export function text(c: Combo): string {
  return (
    (c.ctrl ? "Ctrl+" : "") + (c.alt ? "Alt+" : "") + (c.shift ? "Shift+" : "") +
    (c.key.length === 1 ? c.key.toUpperCase() : c.key)
  );
}

/** The key caps to draw for a combo, in reading order. */
export function parts(combo: string): string[] {
  const c = parse(combo);
  const head: string[] = [];
  if (c.ctrl) head.push("Ctrl");
  if (c.alt) head.push("Alt");
  if (c.shift) head.push("Shift");
  return [...head, c.key.length === 1 ? c.key.toUpperCase() : c.key];
}

const same = (a: Combo, b: Combo): boolean =>
  a.key.toLowerCase() === b.key.toLowerCase() && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift;

/** Den's answer to a press while a changeable key waits for it. */
export function verdict(event: KeyboardEvent, id: string, saved: Record<string, string>): { combo: string } | { refuse: string } {
  const c = comboOf(event);
  if (c === null) return { refuse: "" };
  const isF = /^F\d{1,2}$/.test(c.key);
  if (!isF && !c.ctrl && !c.alt) return { refuse: "Use Ctrl or Alt with a key" };
  if (c.ctrl && !c.alt && !c.shift && c.key.length === 1 && CC_KEYS.includes(c.key)) {
    return { refuse: "Claude Code uses Ctrl+" + c.key.toUpperCase() + " in the terminal" };
  }
  const fixed = fixedTaken().find((entry) => same(parse(entry.combo), c));
  if (fixed) return { refuse: text(c) + " is already used by " + fixed.label };
  for (const other of Object.keys(DEFAULTS)) {
    if (other === id) continue;
    if (same(parse(currentOf(other, saved)), c)) return { refuse: text(c) + " is already used by " + labelOf(other) };
  }
  return { combo: text(c) };
}

/** The combo a changeable action has now: the saved one, else its default. */
export function currentOf(id: string, saved: Record<string, string>): string {
  return saved[id] ?? DEFAULTS[id] ?? "";
}

/** The keys to save after picking a combo: the default entry is dropped again. */
export function withKey(saved: Record<string, string>, id: string, combo: string): Record<string, string> {
  const next = { ...saved };
  if (combo === DEFAULTS[id]) delete next[id];
  else next[id] = combo;
  return next;
}
