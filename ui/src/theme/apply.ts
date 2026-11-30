/** Renders a look onto the page: theme, Den colour and UI scale. */
import { applyDen } from "./den";
import { applyEngine, markOwn } from "./engine";
import { FLOOR } from "./map";
import { byId, isDen, isTheme, THEMES } from "./themes";
import type { ThemeInfo } from "./themes";
import type { SavedLook } from "./storage";

/** The UI scale is the page zoom in percent; the design is drawn at 115%. */
const DEFAULT_SCALE = 115;
const DEFAULT_THEME = "dark";
const DEFAULT_DEN = "sunset";

export interface LookPatch extends SavedLook {}

let baseline: Required<Pick<SavedLook, "theme" | "den" | "scale">> & { matchDen: boolean } = {
  theme: DEFAULT_THEME,
  den: DEFAULT_DEN,
  scale: DEFAULT_SCALE,
  matchDen: false,
};

/** Fields a partial look leaves out keep the boot values. */
export function mergedLook(look: LookPatch): { theme: string; den: string; matchDen: boolean; scale: number } {
  return {
    theme: look.theme ?? baseline.theme,
    den: look.den ?? baseline.den,
    matchDen: look.matchDen ?? baseline.matchDen,
    scale: look.scale ?? baseline.scale,
  };
}

export function setBaseline(look: SavedLook, matchDen: boolean): void {
  baseline = {
    theme: isTheme(look.theme) ? look.theme! : DEFAULT_THEME,
    den: isDen(look.den) ? look.den! : DEFAULT_DEN,
    scale: typeof look.scale === "number" && look.scale > 0 ? look.scale : DEFAULT_SCALE,
    matchDen,
  };
}

/** The theme's entry, or Dark for an unknown name. */
const infoOf = (id: string | undefined): ThemeInfo => byId(THEMES, id) ?? THEMES[0];

const lightBackground: Record<string, string> = { black: "#000", light: "#f3f3f3", paper: "#fbf2e3", frost: "#ebf4fe" };

/** The body background of a theme, through `element.style` (the page never creates a style element of its own). */
function setBodyBackground(theme: ThemeInfo): void {
  const body = document.body;
  if (!body) return;
  markOwn(body);
  const bg = lightBackground[theme.std];
  if (bg) body.style.setProperty("background", bg);
  else body.style.removeProperty("background");
}

function applyScale(scale: number | undefined): void {
  const percent = typeof scale === "number" && scale > 0 ? scale : DEFAULT_SCALE;
  const zoom = percent / 100;
  const root = document.querySelector<HTMLElement>(".v17");
  if (root) root.style.zoom = String(zoom);
  document.documentElement.style.setProperty("--ix-z", String(zoom));
}

/** Applies a look (missing fields keep the boot values). Draws nothing. */
export function applyLook(look: LookPatch): void {
  const theme = infoOf(look.theme ?? baseline.theme);
  applyEngine(theme.std);
  if (theme.light) document.documentElement.setAttribute("data-den-lt", theme.id);
  else document.documentElement.removeAttribute("data-den-lt");
  if (theme.id !== "dark") document.documentElement.setAttribute("data-den-theme", theme.id);
  else document.documentElement.removeAttribute("data-den-theme");
  applyDen(look.den ?? baseline.den, theme, FLOOR);
  applyScale(look.scale ?? baseline.scale);
  setBodyBackground(theme);
}
