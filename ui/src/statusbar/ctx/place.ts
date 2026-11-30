import { useLayoutEffect, useState } from "preact/hooks";

export interface Spot {
  left: number;
  bottom: number;
  width: number;
  height: number;
}

const chip = (): HTMLElement | null => document.querySelector<HTMLElement>(".v17c-dock .v17ch-ctxg");

/** The chip's place inside its positioned ancestor, in the ancestor's own (pre-zoom) pixels. */
export function measureSpot(): Spot | null {
  const el = chip();
  const parent = el?.offsetParent;
  if (!el || !(parent instanceof HTMLElement)) return null;
  const zoom = Number(getComputedStyle(el.closest(".v17") ?? el).zoom) || 1;
  const r = el.getBoundingClientRect();
  const p = parent.getBoundingClientRect();
  return {
    left: (r.left - p.left) / zoom,
    bottom: (p.bottom - r.top) / zoom + 6,
    width: r.width / zoom,
    height: r.height / zoom,
  };
}

const sameSpot = (a: Spot | null, b: Spot | null): boolean =>
  a === b || (a !== null && b !== null && a.left === b.left && a.bottom === b.bottom && a.width === b.width && a.height === b.height);

/** Re-measures the chip's place after every render (the chip comes late, with the status line) and on resize. */
export function useSpot(key: string): Spot | null {
  const [spot, setSpot] = useState<Spot | null>(null);
  useLayoutEffect(() => {
    const next = measureSpot();
    if (!sameSpot(next, spot)) setSpot(next);
  });
  useLayoutEffect(() => {
    const place = (): void => setSpot(measureSpot());
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [key]);
  return spot;
}

/** The status bar's chip, highlighted while a menu it owns is open. */
export function useChipHighlight(open: boolean): void {
  useLayoutEffect(() => {
    const el = chip();
    if (!open || !el) return;
    el.classList.add("v17c-dk-on");
    return () => el.classList.remove("v17c-dk-on");
  }, [open]);
}
