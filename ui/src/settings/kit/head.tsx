import type { ComponentChild } from "preact";

/** The pane head: `.v17st-ph` with the title and its line. */
export function PaneHead({ title, desc }: { title: string; desc?: string }) {
  return (
    <div class="v17st-ph">
      <h2>{title}</h2>
      {desc !== undefined && <div class="v17st-pd">{desc}</div>}
    </div>
  );
}

/** The small uppercase heading that groups rows. */
export function SubHead({ title }: { title: string }) {
  return <div class="v17st-sub">{title}</div>;
}

/** The grey note box. */
export function Note({ children }: { children: ComponentChild }) {
  return <div class="v17st-note">{children}</div>;
}
