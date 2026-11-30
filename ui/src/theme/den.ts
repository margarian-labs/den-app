/** The Den colour: accent tokens on the root, exactly as the mockup sets them. */
import { deepen, hexOf, lum } from "./colour";
import { byId, DEN_COLOURS, shade0 } from "./themes";
import type { DenColour, ThemeInfo } from "./themes";

export const LIGHT_BG: Record<string, string> = { light: "#f3f3f3", paper: "#fbf2e3", frost: "#ebf4fe" };

const TOKENS = [
  "--accent-a", "--accent-b", "--accent", "--accent-rgb", "--accent-tint", "--accent-shimmer",
  "--accent-grad", "--accent-btn-a", "--accent-btn-b", "--accent-ink",
];

const rgb = (h: string): string => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(", ");

const luminance = (h: string): number =>
  [1, 3, 5]
    .map((i) => {
      const v = parseInt(h.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    })
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);

export const onText = (a: string, b: string): string => {
  const l = Math.min(luminance(a), luminance(b));
  return (l + 0.05) / 0.0569 >= 4.5 ? "#141414" : "#FFFFFF";
};

const contrast = (a: string, b: string): number => {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** A gradient end under 3:1 on a light background gets darker, same hue. */
export function ltEnd(h: string, t: ThemeInfo): string {
  if (!t.light) return h;
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const bg = LIGHT_BG[t.id];
  let f = 1;
  while (contrast(hexOf(c.map((v) => v * f)), bg) < 3.1 && f > 0.2) f -= 0.01;
  return f === 1 ? h : hexOf(c.map((v) => v * f));
}

const ends = (p: DenColour, t: ThemeInfo): [string, string] => [ltEnd(p.a, t), ltEnd(p.b, t)];

const onBoth = (a: string, b: string): string => {
  const w = Math.min(contrast(a, "#FFFFFF"), contrast(b, "#FFFFFF"));
  const d = Math.min(contrast(a, "#141414"), contrast(b, "#141414"));
  return w >= d ? "#FFFFFF" : "#141414";
};

/** The mockup's ink: on light themes the text shade is deepened until it reads 4.5:1 on the darkest text surface. */
export const ink = (p: DenColour, t: ThemeInfo, floor: (id: string) => number): string => {
  const h = shade0(p, t);
  if (!t.light) return h;
  const c = deepen(
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
    floor(t.id),
    4.5,
  );
  return hexOf(c);
};

/** Applies the Den colour to `document.documentElement.style`. `floor` gives the engine's FLOOR per light theme. */
export function applyDen(id: string, theme: ThemeInfo, floor: Record<string, number>): void {
  const p = byId(DEN_COLOURS, id);
  const st = document.documentElement.style;
  if (p && theme.id === "dark" && p.id === "sunset") {
    TOKENS.forEach((k) => st.removeProperty(k));
    if (!document.documentElement.getAttribute("style")) document.documentElement.removeAttribute("style");
    return;
  }
  if (!p) return;
  const s = shade0(p, theme);
  const e = ends(p, theme);
  st.setProperty("--accent-a", e[0]);
  st.setProperty("--accent-b", e[1]);
  st.setProperty("--accent", s);
  st.setProperty("--accent-rgb", rgb(s));
  st.setProperty("--accent-tint", theme.light ? ink(p, theme, (id2) => floor[id2] ?? 0.62) : p.tint);
  st.setProperty("--accent-shimmer", theme.light ? ink(p, theme, (id2) => floor[id2] ?? 0.62) : p.shim);
  if (theme.light) st.setProperty("--accent-ink", ink(p, theme, (id2) => floor[id2] ?? 0.62));
  else st.removeProperty("--accent-ink");
  st.setProperty("--accent-grad", "linear-gradient(135deg, var(--accent-a), var(--accent-b))");
  if (theme.light) {
    [p.a, p.b].forEach((h, i) => {
      const c = deepen(parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), 1, 4.6);
      st.setProperty(i ? "--accent-btn-b" : "--accent-btn-a", hexOf(c));
    });
  } else {
    st.removeProperty("--accent-btn-a");
    st.removeProperty("--accent-btn-b");
  }
}
