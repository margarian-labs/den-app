import type { TargetedPointerEvent } from "preact";
import { useState } from "preact/hooks";
import { setLook } from "../state/actions";
import { useStore } from "../state/store";

const ZOOM = 1.15;
const MIN = 220;
const MAX = 480;
const SNAP = 60;

const clamp = (width: number): number => Math.min(MAX, Math.max(MIN, Math.round(width)));

/** Drag on the sidebar's right edge: live width while moving, one save on release, fold when pulled far left. */
export function useResize() {
  const stored = useStore((s) => s.look.leftWidth);
  const [live, setLive] = useState<number | null>(null);

  const begin = (event: TargetedPointerEvent<HTMLElement>): void => {
    if (event.button !== 0) return;
    if ((event.target as Element | null)?.closest(".v17rz-chev")) return;
    const aside = event.currentTarget.parentElement;
    if (!aside) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = clamp(stored ?? aside.offsetWidth);
    const id = event.pointerId;
    try {
      event.currentTarget.setPointerCapture(id);
    } catch {
      // no active pointer to capture; the document listeners below still work
    }
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== id) return;
      setLive(clamp(startWidth + (ev.clientX - startX) / ZOOM));
    };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== id) return;
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
      const width = startWidth + (ev.clientX - startX) / ZOOM;
      setLive(null);
      if (width <= MIN - SNAP) setLook({ leftFolded: true });
      else setLook({ leftWidth: clamp(width) });
    };
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
  };

  return { width: live, begin };
}
