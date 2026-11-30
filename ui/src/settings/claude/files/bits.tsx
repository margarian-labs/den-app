import type { ComponentChild } from "preact";

/** The scope tag by a file's row. */
export function Chips({ text }: { text: string }) {
  return (
    <span class="v17sc-chips">
      <span class="v17sc-chip">{text}</span>
    </span>
  );
}

/** One settings file row: the name, the scope tag, the path, its parse error and Open. */
export function FileRow({
  name,
  chips,
  path,
  error,
  exists,
  onOpen,
}: {
  name: ComponentChild;
  chips: string;
  path: string;
  error: string | null;
  exists: boolean;
  onOpen: () => void;
}) {
  return (
    <div class="v17st-row">
      <div class="v17st-rl">
        <div class="v17st-lab">
          {name}
          <Chips text={chips} />
        </div>
        <div class="v17st-desc" title={path}>
          {path}
        </div>
        {error !== null && <div class="v17st-desc den-files-err">{error}</div>}
      </div>
      <div class="v17st-ctl">
        {exists ? (
          <span class="v17d-btn v17st-btn" tabindex={0} onClick={onOpen}>
            Open
          </span>
        ) : (
          <span class="v17st-unset">not found</span>
        )}
      </div>
    </div>
  );
}

/** A red note, for a failed read. */
export function ErrNote({ children }: { children: ComponentChild }) {
  return <div class="v17st-note den-files-err">{children}</div>;
}
