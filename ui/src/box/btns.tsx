import type { BoxMode } from "./mode";

function Btn({
  act,
  label,
  kbd,
  primary,
  onPick,
}: {
  act: string;
  label: string;
  kbd?: string;
  primary?: boolean;
  onPick: (act: string) => void;
}) {
  return (
    <span
      class={"v17ft-b" + (primary ? " v17ft-b-p" : "")}
      data-a={act}
      role="button"
      tabindex={0}
      onClick={() => onPick(act)}
      onKeyDown={(event: KeyboardEvent) => {
        if ((event.key === "Enter" || event.key === " ") && !event.ctrlKey && !event.metaKey) {
          event.preventDefault();
          onPick(act);
        }
      }}
    >
      {label}
      {kbd !== undefined && <span class="v17ft-kbd">{kbd}</span>}
    </span>
  );
}

/** The mockup's button rows: a - editing, b - keep your text, e - back from the user's editor. */
export function BoxBtns({ mode, onPick }: { mode: BoxMode; onPick: (act: string) => void }) {
  const hide = (name: BoxMode): string => (mode === name ? "" : " ix-hide");
  return (
    <>
      <div class={"v17ft-bt" + hide("edit")} data-r="a">
        <Btn act="editor" label="Open in my editor" onPick={onPick} />
        <span class="v17ft-sp" />
        <Btn act="cancel" label="Cancel" kbd="Esc" onPick={onPick} />
        <Btn act="put" label="Put in the prompt" kbd="Ctrl+Enter" primary onPick={onPick} />
      </div>
      <div class={"v17ft-bt" + hide("leave")} data-r="b">
        <span>Keep your text?</span>
        <span class="v17ft-sp" />
        <Btn act="discard" label="Discard" onPick={onPick} />
        <Btn act="keep" label="Keep writing" onPick={onPick} />
        <Btn act="put" label="Put in the prompt" primary onPick={onPick} />
      </div>
      <div class={"v17ft-bt" + hide("editor")} data-r="e">
        <Btn act="back" label="Bring it back here" primary onPick={onPick} />
      </div>
    </>
  );
}
