import type { ComponentChild } from "preact";
import { useState } from "preact/hooks";

/** Remembers the last write's backup path; nothing is shown for a new file. */
export function useSave(write: (key: string, value: unknown) => Promise<string | null>): {
  backup: string | undefined;
  save: (key: string, value: unknown) => void;
} {
  const [path, setPath] = useState<string | null | undefined>(undefined);
  return {
    backup: typeof path === "string" ? path : undefined,
    save: (key, value) => void write(key, value).then(setPath),
  };
}

/** The scope tag by a row's label. */
export function Chips({ text }: { text: string }) {
  return (
    <span class="v17sc-chips">
      <span class="v17sc-chip">{text}</span>
    </span>
  );
}

/** The label block of a Claude Code row: label, chips, description, the amber "which wins" line and the quiet backup line. */
export function Label({ text, chips, desc, note, backup }: { text: ComponentChild; chips?: string; desc?: ComponentChild; note?: string | null; backup?: string }) {
  return (
    <div class="v17st-rl">
      <div class="v17st-lab">
        {text}
        {chips !== undefined && <Chips text={chips} />}
      </div>
      {desc !== undefined && <div class="v17st-desc">{desc}</div>}
      {note !== null && note !== undefined && <div class="v17sc-ovr">{note}</div>}
      {backup !== undefined && <div class="v17st-desc">Backup: {backup}</div>}
    </div>
  );
}

/** One Claude Code row: the Label block on the left, the control on the right. */
export function CcRow({ text, chips, desc, note, backup, children }: { text: ComponentChild; chips?: string; desc?: ComponentChild; note?: string | null; backup?: string; children: ComponentChild }) {
  return (
    <div class="v17st-row">
      <Label text={text} chips={chips} desc={desc} note={note} backup={backup} />
      <div class="v17st-ctl">{children}</div>
    </div>
  );
}

/** A red note, for a failed read or write. */
export function ErrNote({ children }: { children: ComponentChild }) {
  return <div class="v17st-note den-context-err">{children}</div>;
}
