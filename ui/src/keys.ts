import { closeOverlay, openSettings, openStart, selectTab, setLook } from "./state/actions";
import { getState, setState } from "./state/store";

/** The app keys that can be changed, with the combos they start with. */
export const KEY_DEFAULTS = {
  newSession: "Ctrl+Shift+T",
  sessionList: "Ctrl+Shift+K",
  foldLeft: "Ctrl+\\",
};

const plainCtrl = (e: KeyboardEvent) => e.ctrlKey && !e.altKey && !e.metaKey;

const PUNCTUATION: Record<string, string> = {
  Backslash: "\\",
  Slash: "/",
  Comma: ",",
  Period: ".",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
};

/** The key of a press by its place on the keyboard, so a combo works on any layout (Ctrl+Shift+K on a Russian layout gives the key "Л"). */
export function keyName(event: KeyboardEvent): string {
  const code = event.code;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (PUNCTUATION[code] !== undefined) return PUNCTUATION[code];
  return event.key.length === 1 ? event.key.toLowerCase() : event.key;
}

/** True when a press is exactly this combo, written "Ctrl+Shift+K". */
export function matches(event: KeyboardEvent, combo: string): boolean {
  const parts = combo.split("+");
  const key = parts[parts.length - 1] ?? "";
  const pressed = keyName(event);
  return (
    (event.ctrlKey || event.metaKey) === parts.includes("Ctrl") &&
    event.altKey === parts.includes("Alt") &&
    event.shiftKey === parts.includes("Shift") &&
    pressed.toLowerCase() === key.toLowerCase()
  );
}

type KeyCapture = (event: KeyboardEvent) => void;

let keyCapture: KeyCapture | null = null;

const relayCapture = (event: KeyboardEvent): void => keyCapture?.(event);

/** While the Shortcuts pane waits for a key, it takes every press and no Den key fires. */
export function setKeyCapture(handler: KeyCapture | null): void {
  if (keyCapture === null && handler !== null) window.addEventListener("keydown", relayCapture, true);
  if (keyCapture !== null && handler === null) window.removeEventListener("keydown", relayCapture, true);
  keyCapture = handler;
}

function switchBy(step: number): void {
  const { tabs, selected } = getState();
  if (tabs.length === 0) return;
  const at = selected === null ? (step > 0 ? -1 : 0) : tabs.indexOf(selected);
  selectTab(tabs[(at + step + tabs.length) % tabs.length] ?? null);
}

function switchTo(n: number): void {
  const { tabs } = getState();
  const id = n === 9 ? tabs[tabs.length - 1] : tabs[n - 1];
  if (id !== undefined) selectTab(id);
}

/** The Den action a key press stands for, or null when the key belongs to the terminal. */
export function denKeyAction(event: KeyboardEvent): (() => void) | null {
  if (keyCapture !== null) return null;
  if (event.key === "Escape") {
    if (event.target instanceof Element && event.target.closest(".v17sl-form")) return null;
    const plain = !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
    return plain && getState().overlay ? closeOverlay : null;
  }
  const saved = getState().look.keys ?? {};
  if (matches(event, saved["newSession"] ?? KEY_DEFAULTS.newSession)) return openStart;
  if (matches(event, saved["sessionList"] ?? KEY_DEFAULTS.sessionList)) {
    return () => setState((s) => ({ overlay: s.overlay?.kind === "sessionList" ? null : { kind: "sessionList" } }));
  }
  if (matches(event, saved["foldLeft"] ?? KEY_DEFAULTS.foldLeft)) {
    return () => setLook({ leftFolded: !getState().look.leftFolded });
  }
  if (!plainCtrl(event)) return null;
  if (event.key === "Tab") return () => switchBy(event.shiftKey ? -1 : 1);
  if (/^[1-9]$/.test(event.key)) return () => switchTo(Number(event.key));
  if (event.key === ",") return () => openSettings();
  return null;
}

export function installKeys(): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    const action = denKeyAction(event);
    if (!action) return;
    event.stopPropagation();
    event.preventDefault();
    action();
  };
  window.addEventListener("keydown", onKeyDown, true);
  return () => window.removeEventListener("keydown", onKeyDown, true);
}
