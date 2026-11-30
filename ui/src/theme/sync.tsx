/** Keeps the page's theme, Den colour and scale in step with the saved look. Draws nothing. */
import { useEffect, useRef } from "preact/hooks";
import { useStore } from "../state/store";
import { applyLook, mergedLook } from "./apply";
import { writeLook } from "./storage";

export function ThemeSync() {
  const look = useStore((s) => s.look);
  const last = useRef("");
  useEffect(() => {
    const key = JSON.stringify([look.theme, look.den, look.matchDen, look.scale]);
    if (last.current === key) return;
    last.current = key;
    if (look.theme === undefined && look.den === undefined && look.matchDen === undefined && look.scale === undefined) return;
    applyLook(look);
    if (look.theme !== undefined || look.den !== undefined || look.matchDen !== undefined) {
      const merged = mergedLook(look);
      writeLook({ theme: merged.theme, den: merged.den, matchDen: merged.matchDen });
    }
  });
  return null;
}
