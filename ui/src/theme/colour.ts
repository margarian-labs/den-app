/** Colour maths of the theme engine: OKLab tinting, the Light flip and contrast deepening. */

export function lin(v: number): number {
  const x = v / 255;
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

export function delin(v: number): number {
  const x = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(0, v), 1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, x)) * 255);
}

/** Coloured themes: hue, chroma on surfaces, factor on mid greys, factor on bright text. */
export const TINT: Record<string, [number, number, number, number]> = {
  midnight: [262, 0.04, 0.4, 0.25],
  forest: [158, 0.034, 0.4, 0.25],
  plum: [322, 0.04, 0.4, 0.25],
};

/** Keeps the grey's lightness and adds chroma at the hue, lowered until the colour fits sRGB. */
export function tint(v: number, hue: number, chroma: number): [number, number, number] {
  const l0 = Math.cbrt(lin(v));
  const h = (hue * Math.PI) / 180;
  for (let c = chroma; c >= 0; c -= 0.002) {
    const a = c * Math.cos(h);
    const b = c * Math.sin(h);
    const l = Math.pow(l0 + 0.3963377774 * a + 0.2158037573 * b, 3);
    const m = Math.pow(l0 - 0.1055613458 * a - 0.0638541728 * b, 3);
    const s = Math.pow(l0 - 0.0894841775 * a - 1.291485548 * b, 3);
    const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
    if (r >= -1e-4 && r <= 1.0001 && g >= -1e-4 && g <= 1.0001 && bl >= -1e-4 && bl <= 1.0001) {
      return [delin(r), delin(g), delin(bl)];
    }
  }
  return [v, v, v];
}

export function tintOf(v: number, theme: string): [number, number, number] {
  const k = TINT[theme];
  if (!k) return [v, v, v];
  return tint(v, k[0], v > 235 ? k[1] * k[3] : v > 128 ? k[1] * k[2] : k[1]);
}

/** The Light flip: the darkest greys become near-white, mid greys land at text-safe levels. */
const LIGHT: Record<number, number> = {
  15: 243, 17: 241, 20: 238, 22: 236, 24: 240, 26: 238, 27: 238, 28: 236, 30: 250, 31: 255,
  32: 252, 34: 248, 35: 246, 37: 250, 38: 244, 40: 232, 42: 229, 43: 221, 44: 220, 46: 226,
  48: 224, 51: 226, 55: 232, 58: 214, 60: 210,
};

export function light(v: number): number {
  const known = LIGHT[v];
  if (known !== undefined) return known;
  if (v < 60) return Math.round(255 - (v - 15) * 0.8);
  if (v < 128) return Math.round(v < 80 ? 173 - (v - 60) * 0.65 : 160 - 0.667 * (v - 80));
  const at153 = 107 - 0.853 * (v - 153);
  return Math.round(at153 < 0 ? 15 : v < 153 ? 128 - (v - 128) * 0.84 : at153);
}

export function lum(r: number, g: number, b: number): number {
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function clamp8(x: number): number {
  return Math.max(0, Math.min(255, Math.round(x)));
}

/** Deepens a colour (same hue) until it reads `target`:1 on the surface whose lightness is `l0`. */
export function deepen(r: number, g: number, b: number, l0: number, target: number): number[] {
  let f = 1;
  for (let i = 0; i < 80; i++) {
    const l = lum(r * f, g * f, b * f);
    if ((l0 + 0.05) / (l + 0.05) >= target) break;
    f -= 0.0125;
  }
  return [Math.round(r * f), Math.round(g * f), Math.round(b * f)];
}

export function hexOf(c: number[]): string {
  return "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
}
