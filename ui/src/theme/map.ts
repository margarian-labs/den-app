/** Maps one grey (or tinted grey) value to its colour under a theme. Chromatic colours pass through. */
import { clamp8, deepen, light, lum, TINT, tint, tintOf } from "./colour";

export interface Ctx {
  mark?: boolean;
}

export type Rgba = [number, number, number, number];

const LIGHT_THEMES: Record<string, number> = { light: 1, paper: 1, frost: 1 };
const LIGHT_HUE: Record<string, number> = { paper: 82, frost: 250 };
const SEL: Record<string, number[]> = {
  light: [222, 234, 248],
  paper: [222, 234, 248],
  frost: [189, 199, 211],
};
const FLOOR: Record<string, number> = { light: 0.62, paper: 0.6, frost: 0.62 };
export { FLOOR };
const TXTMAX: Record<string, number> = { light: 90, paper: 86, frost: 86 };
const BGMIN: Record<string, number> = { light: 214, paper: 212, frost: 212 };
const BG_PROP = /^background(-color)?$/;
const MARK_MAX = 110;
const DARK_CHROMA = 0.07;
const TEXT_PROP = /^(color|-webkit-text-fill-color|fill|stroke|text-decoration-color|caret-color)$/;
const TEXT_VAR = /^--(t[1-4]|tx|tr|tp|claude|shim|perm|teal|ok|err|warn|merged|blue|ide|nwd|nwd-tint|work|work-tint|add|del|wc)$/;

export function isText(prop: string): boolean {
  return TEXT_PROP.test(prop) || TEXT_VAR.test(prop);
}

export function fmt(c: Rgba): string {
  return c[3] < 1 ? `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${c[3]})` : `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

/** `null` means "keep the value as it is": status, accent and terminal colours stay. */
export function mapRGB(r: number, g: number, b: number, a: number, theme: string, prop: string, ctx: Ctx | null): Rgba | null {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const lt = !!LIGHT_THEMES[theme];
  if (lt && r === 38 && g === 79 && b === 120) {
    const sl = SEL[theme];
    return [sl[0], sl[1], sl[2], a];
  }
  const v = Math.round((r + g + b) / 3);
  const tinted = mx - mn > 8 && mx - mn <= 18 && mx < 90;
  if (mx - mn > 8 && !tinted) {
    if (lt) {
      const tx = isText(prop);
      if (a === 1 && tx) {
        const d = deepen(r, g, b, FLOOR[theme], 4.5);
        return [d[0], d[1], d[2], a];
      }
      if (a === 1 && !tx && ctx && ctx.mark) {
        const m = deepen(r, g, b, FLOOR[theme], 3);
        return [m[0], m[1], m[2], a];
      }
      if (!tx && lum(r, g, b) < DARK_CHROMA) {
        const gm = mapRGB(v, v, v, a, theme, prop, ctx) || [v, v, v, a];
        return [clamp8(gm[0] + (r - v)), clamp8(gm[1] + (g - v)), clamp8(gm[2] + (b - v)), a];
      }
    }
    return null;
  }
  if (tinted) {
    const base = mapRGB(v, v, v, a, theme, prop, ctx) || [v, v, v, a];
    return [
      Math.max(0, Math.min(255, base[0] + Math.round((r - v) * 0.5))),
      Math.max(0, Math.min(255, base[1] + Math.round((g - v) * 0.5))),
      Math.max(0, Math.min(255, base[2] + Math.round((b - v) * 0.5))),
      a,
    ];
  }
  if (TINT[theme]) {
    const w = tintOf(v, theme);
    return [w[0], w[1], w[2], a];
  }
  if (theme === "black") {
    const k = v < 100 ? Math.round((v * v) / 100) : v;
    return [k, k, k, a];
  }
  if (lt) {
    if (a < 1 && v > 200) {
      let aa = +(a * 0.75).toFixed(3);
      if (isText(prop)) aa = Math.max(aa, 0.64);
      return [0, 0, 0, aa];
    }
    if (a < 1 && v < 40) return [0, 0, 0, +(a * 0.35).toFixed(3)];
    let l = light(v);
    if (isText(prop) && v >= 60) l = Math.min(l, TXTMAX[theme]);
    else if (ctx && ctx.mark && v >= 100 && !isText(prop)) l = Math.min(l, MARK_MAX);
    else if (a === 1 && BG_PROP.test(prop) && v >= 40 && v < 110) l = Math.max(l, BGMIN[theme]);
    const hue = LIGHT_HUE[theme];
    if (hue) {
      const p = tint(l, hue, l > 200 ? 0.022 : 0.011);
      return [p[0], p[1], p[2], a];
    }
    return [l, l, l, a];
  }
  return null;
}

const RGB_RE = /rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)/g;
const HEX_RE = /#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g;

export function mapValue(val: string, theme: string, prop: string, ctx: Ctx | null): string {
  const out = val.replace(RGB_RE, (m, r: string, g: string, b: string, a?: string) => {
    const c = mapRGB(+r, +g, +b, a === undefined ? 1 : +a, theme, prop, ctx);
    return c ? fmt(c) : m;
  });
  return out.replace(HEX_RE, (m, h: string) => {
    const full = h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h;
    const c = mapRGB(
      parseInt(full.slice(0, 2), 16),
      parseInt(full.slice(2, 4), 16),
      parseInt(full.slice(4, 6), 16),
      1,
      theme,
      prop,
      ctx,
    );
    return c ? fmt(c) : m;
  });
}
