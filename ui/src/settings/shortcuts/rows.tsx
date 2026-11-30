import type { ComponentChild } from "preact";
import { parts } from "./combo";

/** The key caps of a combo, with a plus between them. */
export function comboCaps(combo: string): ComponentChild[] {
  const out: ComponentChild[] = [];
  parts(combo).forEach((cap, at) => {
    if (at > 0) out.push(<span class="v17st-plus">+</span>);
    out.push(<kbd class="v17st-kbd">{cap}</kbd>);
  });
  return out;
}

/** One `.v17st-row.v17st-row-sm`: label on the left, control on the right. */
export function LabelRow({ label, children }: { label: string; children: ComponentChild }) {
  return (
    <div class="v17st-row v17st-row-sm">
      <div class="v17st-rl">
        <div class="v17st-lab">{label}</div>
      </div>
      <div class="v17st-ctl">{children}</div>
    </div>
  );
}

/** A fixed row: its combos read only, with a word or sign between them. */
export function FixedRow({ label, combos, join }: { label: string; combos: string[]; join: string }) {
  const out: ComponentChild[] = [];
  combos.forEach((combo, at) => {
    if (at > 0) out.push(<span class="v17st-plus">{join}</span>);
    out.push(...comboCaps(combo));
  });
  return <LabelRow label={label}>{out}</LabelRow>;
}

/** A changeable row's caps: clicking them starts the wait. */
export function ClickCaps({ combo, onClick }: { combo: string; onClick: () => void }) {
  return (
    <span class="den-shortcuts-cap" title="Click to change this key" onClick={onClick}>
      {comboCaps(combo)}
    </span>
  );
}

/** The mockup's Change key button; while waiting it reads "Press a key...". */
export function KeyButton({ text, onClick }: { text: string; onClick: () => void }) {
  return (
    <span
      class="v17d-btn v17st-btn"
      tabindex={0}
      onClick={onClick}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onClick();
        }
      }}
    >
      {text}
    </span>
  );
}
