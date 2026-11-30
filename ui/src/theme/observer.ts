/** Follows pages and elements the app adds or changes later, so they get the current theme too. */
import { applySheet, inTerminal, kept, markedOwn, remapInline } from "./engine";

let observer: MutationObserver | null = null;
let current = "neutral";

function onMutations(list: MutationRecord[]): void {
  if (current === "neutral") return;
  for (const m of list) {
    if (m.type === "attributes") {
      if (m.target instanceof Element) remapInline(m.target, current);
      continue;
    }
    for (const raw of Array.from(m.addedNodes)) {
      if (!(raw instanceof Element) || kept(raw) || inTerminal(raw) || markedOwn(raw)) continue;
      if (raw.tagName === "STYLE" && raw.sheet) applySheet(raw.sheet, current);
      if (raw.hasAttribute("style")) remapInline(raw, current);
      raw.querySelectorAll("[style]").forEach((el) => remapInline(el, current));
    }
  }
}

export function watch(theme: string): void {
  current = theme;
  if (theme === "neutral") {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    return;
  }
  if (observer) {
    observer.takeRecords();
    return;
  }
  observer = new MutationObserver(onMutations);
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["style"] });
}
