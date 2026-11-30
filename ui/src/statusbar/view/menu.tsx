import { useEffect, useRef } from "preact/hooks";
import type { SessionInfo } from "../../ipc";

const CHECK = "\u2713";

/** The view menu, right-aligned over the chip like the mockup's `#ix-ftview`. Full and Find wait while Claude works or asks. */
export function ViewMenu({
  row,
  findOn,
  right,
  bottom,
  looking,
  onFull,
  onFind,
  onClose,
}: {
  row: SessionInfo;
  findOn: boolean;
  /** Pre-zoom pixels from the window's right and bottom edges, as the mockup places its pop-ups. */
  right: number;
  bottom: number;
  looking: boolean;
  onFull: () => void;
  onFind: () => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    const onDown = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Element && target.closest(".v17c-dock .v17ft-view")) return;
      if (!box.current?.contains(target as Node)) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [onClose]);

  const off = row.state === "working" || row.state === "needsYou";
  const note = (own: string): string =>
    off ? (row.state === "needsYou" ? "answer Claude first" : "Claude is working") : own;

  return (
    <div id="ix-ftview" ref={box} class="ix-pop den-view-menu" style={{ right: right + "px", bottom: bottom + "px" }}>
      <div class="v17-upmenu v17sb-modes">
        <div
          class={"v17-upmi" + (looking ? " v17-upmi-on" : "") + (off ? " v17ft-off" : "")}
          data-v="full"
          onClick={() => {
            if (!off) onFull();
          }}
        >
          full
          <span class="v17-upmi-note">{note("every step")}</span>
          <span class="v17-upmi-chk">{CHECK}</span>
        </div>
        {findOn && (
          <>
            <div class="v17ft-vsep" />
            <div
              class={"v17-upmi" + (off ? " v17ft-off" : "")}
              data-v="find"
              onClick={() => {
                if (!off) onFind();
              }}
            >
              find in this conversation
              <span class="v17-upmi-note">{note("ctrl+o, then /")}</span>
              <span class="v17-upmi-chk">{CHECK}</span>
            </div>
          </>
        )}
        <div class="v17-upmi-foot">{"Full is Claude Code's transcript view. Esc returns, nothing is saved. New sessions: Settings > Terminal."}</div>
      </div>
    </div>
  );
}
