import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { TerminalId } from "../ipc";

const TIGHT = 140;
const FOLDED = "ix-tover";

const same = (a: TerminalId[], b: TerminalId[]): boolean => a.length === b.length && a.every((id, i) => id === b[i]);

/** The largest count of leading tabs that still render at TIGHT or wider when the rest fold. */
function fitCount(tabs: HTMLElement[]): number {
  for (let count = tabs.length; count > 1; count--) {
    tabs.forEach((tab, i) => tab.classList.toggle(FOLDED, i >= count));
    if (tabs.slice(0, count).every((tab) => tab.offsetWidth >= TIGHT)) return count;
  }
  return 1;
}

/** Folds the tabs that do not fit; a selected tab behind the fold takes the last shown place. */
function refit(
  strip: RefObject<HTMLDivElement>,
  ids: TerminalId[],
  selected: TerminalId | null,
  setHidden: (update: (was: TerminalId[]) => TerminalId[]) => void,
): void {
  const el = strip.current;
  if (!el) return;
  const tabs = [...el.querySelectorAll<HTMLElement>(".v17t-tab")];
  if (tabs.length !== ids.length) return;
  if (tabs.length === 0) {
    setHidden((was) => (was.length === 0 ? was : []));
    return;
  }
  const fit = fitCount(tabs);
  const shown = ids.slice(0, fit);
  if (selected !== null && ids.includes(selected) && !shown.includes(selected)) {
    shown[shown.length - 1] = selected;
  }
  const kept = new Set(shown);
  tabs.forEach((tab, i) => tab.classList.toggle(FOLDED, !kept.has(ids[i] as TerminalId)));
  const hidden = ids.filter((id) => !kept.has(id));
  setHidden((was) => (same(was, hidden) ? was : hidden));
}

/** The ids of the tabs that do not fit; recomputed on mount, on resize and on every render. */
export function useTabOverflow(strip: RefObject<HTMLDivElement>, ids: TerminalId[], selected: TerminalId | null): TerminalId[] {
  const [hidden, setHidden] = useState<TerminalId[]>([]);
  const latest = useRef({ ids, selected });
  latest.current = { ids, selected };
  const run = (): void => refit(strip, latest.current.ids, latest.current.selected, setHidden);
  useLayoutEffect(run);
  useEffect(() => {
    const el = strip.current;
    if (!el) return undefined;
    const observer = new ResizeObserver(run);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return hidden;
}
