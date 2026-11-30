import type { Addon } from "./addons";
import { failed, guarded } from "./addons";
import { getState, setState } from "../state/store";

const NAME = "zoom";
const STEP = 10;
const MIN = 80;
const MAX = 200;
const DEFAULT_FONT_SIZE = 13;
const BADGE_MS = 1500;

/** The mockup's toast ("Text 125%"), one per page; `owner` keeps track of the terminal that showed it. */
let badge: HTMLElement | null = null;
let owner: number | null = null;
let timer = 0;

function showBadge(percent: number, id: number): void {
  const app = document.querySelector<HTMLElement>(".v17-app");
  if (!app) return;
  if (!badge || !badge.isConnected) {
    badge = document.createElement("div");
    badge.className = "ix-toast den-zoom-toast";
    app.append(badge);
  }
  badge.textContent = `Text ${percent}%`;
  badge.classList.add("ix-show");
  owner = id;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => badge?.classList.remove("ix-show"), BADGE_MS);
}

function hideBadge(id: number): void {
  if (owner !== null && owner !== id) return;
  window.clearTimeout(timer);
  badge?.remove();
  badge = null;
  owner = null;
}

/** Ctrl and the wheel: this terminal's text size, per session, 10% steps between 80 and 200. */
export const zoom: Addon = {
  name: NAME,

  install({ terminal, id, host, fit }) {
    const base = (): number => getState().look.termFontSize ?? DEFAULT_FONT_SIZE;

    const apply = (percent: number): void => {
      const next = Math.max(MIN, Math.min(MAX, percent));
      setState((s) => ({ zoom: { ...s.zoom, [id]: next } }));
      terminal.options.fontSize = Math.round((base() * next) / 100);
      fit();
      showBadge(next, id);
    };

    const onWheel = guarded(NAME, (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      apply((getState().zoom[id] ?? 100) + (event.deltaY < 0 ? STEP : -STEP));
    });

    terminal.attachCustomWheelEventHandler((event) => {
      if (!event.ctrlKey || failed(NAME)) return true;
      onWheel(event);
      return false;
    });

    const onKeyDown = guarded(NAME, (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
      if (event.code !== "Digit0" && event.code !== "Numpad0") return;
      if (!terminal.element?.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopPropagation();
      apply(100);
    });
    host.addEventListener("keydown", onKeyDown, true);

    return () => {
      host.removeEventListener("keydown", onKeyDown, true);
      terminal.attachCustomWheelEventHandler(() => true);
      hideBadge(id);
    };
  },
};
