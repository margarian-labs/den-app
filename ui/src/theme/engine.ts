/** Walks every stylesheet rule and inline style, recolours greys, and hands later changes to the observer.
 *  The terminal is left alone: xterm's own sheets and inline styles are skipped. */
import { mapValue } from "./map";
import type { Ctx } from "./map";
import { watch } from "./observer";

interface Mem {
  [prop: string]: { orig: string; mapped: string };
}

const MEM = new WeakMap<CSSStyleDeclaration, Mem>();
const MARK_SEL = /dot|\.v17d-st-|tick|\.v17st-tg|v17-agc|\.v17i-d-/;
const MARK_EL = /dot|v17d-st-|tick|v17st-tg|v17-agc|v17i-d-/;
const MARK_CTX: Ctx = { mark: true };
const warned = new Set<string>();
/** The page's own inline styles (the theme background): never remapped, like the mockup's own sheet. */
const OWN = new WeakSet<Element>();

export function markOwn(el: Element | null): void {
  if (el) OWN.add(el);
}

export const markedOwn = (el: Element): boolean => OWN.has(el);

let current = "neutral";
/** The Windows view follows Windows; the named light/black overrides carry their own colours. */
let keepSelectors: string[] = [".v17lg-win", ".v17lg-tb", ".v17lg-toast", ".v17lg-tray", ".v17lg-tt", "[data-den-lt", "[data-den-theme"];

export const setKeepSelectors = (list: string[]): void => {
  keepSelectors = list;
};

export const kept = (el: Element | null): boolean => !!(el && el.closest && el.closest("[data-den-keep]"));

export const inTerminal = (el: Element | null): boolean => !!(el && el.closest && el.closest(".xterm"));

const keptRule = (rule: CSSRule): boolean => {
  const text = (rule as CSSStyleRule).selectorText || "";
  return keepSelectors.some((k) => text.includes(k));
};

const elCtx = (el: Element): Ctx | null => (MARK_EL.test(el.getAttribute("class") || "") ? MARK_CTX : null);

function applyStyle(st: CSSStyleDeclaration, theme: string, ctx: Ctx | null): void {
  let rec = MEM.get(st);
  const props: string[] = [];
  for (let i = 0; i < st.length; i++) props.push(st[i]);
  for (const p of props) {
    const cur = st.getPropertyValue(p);
    const r = rec && rec[p];
    const orig = r && r.mapped === cur ? r.orig : cur;
    if (!orig || (orig.indexOf("rgb") < 0 && orig.indexOf("#") < 0)) {
      if (rec) delete rec[p];
      continue;
    }
    const nv = theme === "neutral" ? orig : mapValue(orig, theme, p, ctx);
    if (nv !== cur) st.setProperty(p, nv, st.getPropertyPriority(p));
    if (nv !== orig) {
      if (!rec) {
        rec = {};
        MEM.set(st, rec);
      }
      rec[p] = { orig, mapped: st.getPropertyValue(p) };
    } else if (r) {
      delete rec[p];
    }
  }
}

function walk(rules: CSSRuleList, theme: string): void {
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    const style = (r as CSSStyleRule).style;
    if (style && !keptRule(r)) {
      applyStyle(style, theme, MARK_SEL.test((r as CSSStyleRule).selectorText || "") ? MARK_CTX : null);
    }
    const nested = (r as CSSGroupingRule).cssRules;
    if (nested) walk(nested, theme);
  }
}

const sheetOwner = (sheet: CSSStyleSheet): Element | null => (sheet.ownerNode as Element | null) ?? null;

export function applySheet(sheet: CSSStyleSheet, theme: string): boolean {
  const owner = sheetOwner(sheet);
  if (owner && (inTerminal(owner) || (owner.textContent || "").includes(".xterm"))) return false;
  if ((sheet.href || "").includes("xterm")) return false;
  try {
    walk(sheet.cssRules, theme);
    return true;
  } catch {
    const key = sheet.href || "(inline " + document.styleSheets.length + ")";
    if (!warned.has(key)) {
      warned.add(key);
      console.warn("Den theme: cannot walk stylesheet " + key);
    }
    return false;
  }
}

export function remapInline(el: Element, theme: string): void {
  if (kept(el) || inTerminal(el) || OWN.has(el)) return;
  applyStyle(el.style, theme, elCtx(el));
}

/** Applies a theme to every walkable sheet and inline style. Returns the number of sheets walked.
 *  Theme names are the mockup's stand-ins: neutral, black, midnight, forest, plum, light, paper, frost. */
export function applyEngine(theme: string): number {
  current = theme;
  let n = 0;
  for (let i = 0; i < document.styleSheets.length; i++) {
    if (applySheet(document.styleSheets[i], theme)) n++;
  }
  document.querySelectorAll("[style]").forEach((el) => remapInline(el, theme));
  watch(theme);
  if (location.pathname.includes("/dev/")) {
    (window as unknown as { denThemeWalked?: number }).denThemeWalked = n;
  }
  return n;
}

export const currentTheme = (): string => current;
