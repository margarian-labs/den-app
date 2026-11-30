/** The theme engine: recolours every neutral grey of the page at run time, before the first paint. */
import "./light.css";
import { applyLook, setBaseline } from "./apply";
import { hookOf, readLook } from "./storage";
import type { SavedLook } from "./storage";
import { isDen, isTheme } from "./themes";

export { applyLook } from "./apply";
export type { LookPatch } from "./apply";
export { THEMES, DEN_COLOURS } from "./themes";
export type { ThemeInfo, DenColour } from "./themes";
export { terminalTheme } from "./terminal";
export type { TerminalTheme } from "./terminal";
export { readLook, writeLook, LOOK_KEY } from "./storage";
export type { SavedLook } from "./storage";

/** Reads the cached look (and the `?theme=` / `?den=` hooks) and applies it before the first paint. */
export function bootTheme(): void {
  const cached = readLook();
  const hookTheme = hookOf(location.search, "theme");
  const hookDen = hookOf(location.search, "den");
  const look: SavedLook = { ...cached };
  if (hookTheme && isTheme(hookTheme)) look.theme = hookTheme;
  if (hookDen && isDen(hookDen)) look.den = hookDen;
  setBaseline(look, cached.matchDen === true);
  applyLook(look);
}
