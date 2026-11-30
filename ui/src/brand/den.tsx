import { useEffect, useRef } from "preact/hooks";
import type { SessionState } from "../ipc";
import "./den.css";
import "./den.js";

export type Mood = "" | "working" | "needs" | "done" | "error" | "sleep";

interface DenApi {
  fill(scope?: Element): void;
  mood(target: Element, mood: Mood): void;
}

const den = (): DenApi => (window as unknown as { Den: DenApi }).Den;

export function moodOf(state: SessionState): Mood {
  switch (state) {
    case "working":
      return "working";
    case "needsYou":
      return "needs";
    case "done":
      return "done";
    case "error":
      return "error";
    case "asleep":
    case "ended":
      return "sleep";
    default:
      return "";
  }
}

/** The Den logo. Den.fill draws the svg into the slot once; the mood follows the prop. */
export function DenMark({ size, mood, label }: { size: number; mood: Mood; label?: string }) {
  const slot = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const parent = slot.current?.parentElement;
    if (parent) den().fill(parent);
  }, []);
  useEffect(() => {
    const svg = slot.current?.querySelector("svg");
    if (svg) den().mood(svg, mood);
  }, [mood]);
  return <span ref={slot} data-den={String(size)} data-den-mood={mood} role={label ? "img" : undefined} aria-label={label} />;
}
