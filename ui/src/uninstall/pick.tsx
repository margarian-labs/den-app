import type { UninstallInfo } from "../ipc";
import { sizeText } from "./format";
import { UndoRow } from "./rows";

const P1 =
  "Pick what to undo. Den changed nothing in Claude Code without you. Your conversations are Claude Code's own files and stay.";

export function PickView({
  info,
  ticks,
  denTicked,
  busy,
  onToggle,
  onToggleDen,
  onKeep,
  onCancel,
  onRemove,
}: {
  info: UninstallInfo;
  ticks: boolean[];
  denTicked: boolean;
  busy: boolean;
  onToggle: (index: number) => void;
  onToggleDen: () => void;
  onKeep: () => void;
  onCancel: () => void;
  onRemove: () => void;
}) {
  const tickedCount = info.rows.filter((row, index) => row.canUndo && ticks[index] === true).length + (denTicked ? 1 : 0);
  const tickableCount = info.rows.filter((row) => row.canUndo).length + 1;
  return (
    <>
      <div class="wun-t">Remove Den</div>
      <div class="wun-p">{P1}</div>
      <div class="wun-h">In your Claude Code setup</div>
      {info.rows.length === 0 ? (
        <div class="den-uninstall-none">Den changed nothing in your Claude Code setup.</div>
      ) : (
        info.rows.map((row, index) => (
          <UndoRow
            key={row.id}
            name={row.name}
            detail={row.detail}
            ticked={ticks[index] === true}
            canUndo={row.canUndo}
            onToggle={() => onToggle(index)}
          />
        ))
      )}
      <div class="wun-h">{"Den's own files"}</div>
      <UndoRow
        name="Den's settings and session list"
        detail={`${sizeText(info.denBytes)} in ${info.denDir}`}
        ticked={denTicked}
        canUndo
        onToggle={onToggleDen}
      />
      <div class="wun-b">
        <span
          class={"wun-link" + (busy ? " den-uninstall-dis" : "")}
          role="button"
          tabindex={busy ? -1 : 0}
          onClick={busy ? undefined : onKeep}
        >
          Keep everything, remove only the app
        </span>
        <span class="wun-acts">
          <span
            class={"v17d-btn v17st-btn wun-cancel" + (busy ? " den-uninstall-dis" : "")}
            role="button"
            tabindex={busy ? -1 : 0}
            onClick={busy ? undefined : onCancel}
          >
            Cancel
          </span>
          <span
            class={"v17d-btn v17st-btn wun-del" + (busy ? " den-uninstall-dis" : "")}
            role="button"
            tabindex={busy ? -1 : 0}
            onClick={busy ? undefined : onRemove}
          >
            Remove Den
          </span>
        </span>
      </div>
      <div class="wun-sum">
        Undo {tickedCount} of {tickableCount}
      </div>
    </>
  );
}
