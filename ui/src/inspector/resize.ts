import type { TargetedPointerEvent } from "preact";
import { useState } from "preact/hooks";
import { setLook } from "../state/actions";
import { getState, useStore } from "../state/store";

const ZOOM = 1.15;
/** The mockup's smallest open right width (RMIN, the click-through script's rz block). */
const MIN = 350;
const LEFT_MIN = 290;
const RAIL = 52;
/** The terminal keeps this many css px, so a wider inspector gives its extra back first. */
const TERMINAL_MIN = 640;

/** The mockup's widest open width for the right sidebar: 40% of the window, and the terminal keeps TMIN. */
function maxWidth(): number {
  const app = document.querySelector(".v17-app");
  if (!app) return MIN;
  const windowWidth = app.getBoundingClientRect().width / ZOOM;
  const cap = Math.floor(0.4 * windowWidth);
  const look = getState().look;
  const left = look.leftFolded === true ? RAIL : Math.max(LEFT_MIN, Math.min(look.leftWidth ?? LEFT_MIN, cap));
  return Math.max(MIN, Math.min(cap, Math.floor(windowWidth - left - TERMINAL_MIN)));
}

const clamp = (width: number): number => Math.min(maxWidth(), Math.max(MIN, Math.round(width)));

/** Drag on the inspector's left edge: live width while moving, one save on release. */
export function useInspectorResize() {
  const stored = useStore((s) => s.look.rightWidth);
  const [live, setLive] = useState<number | null>(null);

  const begin = (event: TargetedPointerEvent<HTMLElement>): void => {
    if (event.button !== 0) return;
    if ((event.target as Element | null)?.closest(".v17rz-chev")) return;
    const aside = event.currentTarget.parentElement;
    if (!aside) return;
    event.preventDefault();
    const startX = event.clientX;
    // offsetWidth is in css px here, the same unit the saved width uses (zoom multiplies only getBoundingClientRect)
    const startWidth = clamp(stored ?? aside.offsetWidth);
    const id = event.pointerId;
    try {
      event.currentTarget.setPointerCapture(id);
    } catch {
      // no active pointer to capture; the document listeners below still work
    }
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== id) return;
      setLive(clamp(startWidth + (startX - ev.clientX) / ZOOM));
    };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== id) return;
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
      setLive(null);
      setLook({ rightWidth: clamp(startWidth + (startX - ev.clientX) / ZOOM) });
    };
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
  };

  return { width: live, begin };
}
