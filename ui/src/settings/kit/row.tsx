import type { ComponentChild } from "preact";

/** One settings row: the label block on the left, the control on the right. */
export function Row({ label, desc, children }: { label: ComponentChild; desc?: ComponentChild; children: ComponentChild }) {
  return (
    <div class="v17st-row">
      <div class="v17st-rl">
        <div class="v17st-lab">{label}</div>
        {desc !== undefined && <div class="v17st-desc">{desc}</div>}
      </div>
      <div class="v17st-ctl">{children}</div>
    </div>
  );
}
