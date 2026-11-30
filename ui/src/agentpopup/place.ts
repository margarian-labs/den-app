import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

export interface Pos {
  left: number;
  top: number;
}

/** Mockup agPlace: left of the inspector, top at `y`, between the top bar and the dock; all in app px. */
function fit(node: HTMLElement, y: number): Pos | null {
  const app = node.offsetParent;
  if (!(app instanceof HTMLElement)) return null;
  const scope = node.closest(".v17");
  const zoom = (scope ? Number(getComputedStyle(scope).zoom) : 1) || 1;
  const a = app.getBoundingClientRect();
  const insp = document.querySelector(".v17-insp");
  const r = insp instanceof HTMLElement ? insp.getBoundingClientRect() : null;
  const left = r && r.width > 0 ? r.left : a.right;
  const topBar = document.querySelector(".v17-top");
  const dock = document.querySelector(".v17c-dock");
  const minTop = (topBar instanceof HTMLElement ? topBar.getBoundingClientRect().bottom - a.top : 50) / zoom + 6;
  const maxTop =
    (dock instanceof HTMLElement ? dock.getBoundingClientRect().top - a.top : a.height) / zoom - 6 - node.offsetHeight;
  return {
    left: Math.max(8, (left - a.left) / zoom - 8 - node.offsetWidth),
    top: Math.max(minTop, Math.min((y - a.top) / zoom, Math.max(minTop, maxTop))),
  };
}

/** Places a pop-up after every render (content changes its size) and on resize; equal values keep the old state. */
export function usePlacement(root: RefObject<HTMLElement | null>, open: boolean, y: number): Pos | null {
  const [pos, setPos] = useState<Pos | null>(null);
  const latest = useRef<() => void>(() => {});
  latest.current = () => {
    const node = root.current;
    if (!node || !open) return;
    const next = fit(node, y);
    if (next) setPos((old) => (old && old.left === next.left && old.top === next.top ? old : next));
  };
  useLayoutEffect(() => {
    latest.current();
  });
  useEffect(() => {
    const onResize = (): void => latest.current();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return pos;
}
