/** The saved look in localStorage, wrapped so a blocked store never breaks boot. */

export interface SavedLook {
  theme?: string;
  den?: string;
  matchDen?: boolean;
  scale?: number;
}

export const LOOK_KEY = "den-look";

const isString = (v: unknown): v is string => typeof v === "string";
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function readLook(): SavedLook {
  try {
    const raw = localStorage.getItem(LOOK_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const rec = parsed as Record<string, unknown>;
    const look: SavedLook = {};
    if (isString(rec.theme)) look.theme = rec.theme;
    if (isString(rec.den)) look.den = rec.den;
    if (isBool(rec.matchDen)) look.matchDen = rec.matchDen;
    if (isNumber(rec.scale)) look.scale = rec.scale;
    return look;
  } catch {
    return {};
  }
}

export function writeLook(look: SavedLook): void {
  try {
    const out: Record<string, unknown> = {};
    if (look.theme !== undefined) out.theme = look.theme;
    if (look.den !== undefined) out.den = look.den;
    out.matchDen = look.matchDen === true;
    localStorage.setItem(LOOK_KEY, JSON.stringify(out));
  } catch {
    /* a blocked store is not fatal */
  }
}

/** `?theme=` and `?den=` win over the cached look, for that load only. */
export function hookOf(search: string, name: string): string | undefined {
  try {
    const value = new URLSearchParams(search).get(name);
    return value ?? undefined;
  } catch {
    return undefined;
  }
}
