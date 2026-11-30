import { getState } from "../state/store";

export interface BoxKeyActions {
  /** Escape pressed. */
  onEscape: () => void;
  /** Ctrl+Enter while the press started inside the sheet; false lets it through. */
  onCtrlEnter: (target: EventTarget | null) => boolean;
}

let current: BoxKeyActions | null = null;

/** Escape and Ctrl+Enter, taken on the window in the capture phase. The listener is registered
 *  while this module loads, before the app installs its own key handler, so the box sees a press
 *  first and can stop it there. A dialog or menu on top takes the keys instead (the mockup's
 *  overlay check). */
window.addEventListener(
  "keydown",
  (event) => {
    if (current === null || getState().overlay !== null) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      current.onEscape();
      return;
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.isComposing) {
      if (!current.onCtrlEnter(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },
  true,
);

/** The box's key handling while it is open; null hands the keys back to the app. */
export function setBoxKeys(actions: BoxKeyActions | null): void {
  current = actions;
}
