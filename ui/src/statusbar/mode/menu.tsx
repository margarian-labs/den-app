import { useEffect, useRef } from "preact/hooks";
import type { SessionInfo } from "../../ipc";
import { actSession } from "../../ipc";
import { closeOverlay } from "../../state/actions";
import { useStore } from "../../state/store";
import { Toast, useToast } from "../ctx/toast";
import { MODE_ROWS, type ModeRow } from "./modes";

const ZOOM = 1.15;

function copy(text: string): void {
  try {
    void navigator.clipboard.writeText(text).catch(() => undefined);
  } catch {
    // the clipboard is not reachable here
  }
}

/** The mode menu: it opens upward from the chip; only default, accept edits and plan switch the session. */
export function ModeMenu({ row, onError }: { row: SessionInfo; onError: (text: string | null) => void }) {
  const overlay = useStore((s) => s.overlay);
  const toast = useToast();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (overlay?.kind !== "statusMenu" || overlay.menu !== "mode") return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") closeOverlay();
    };
    const onDown = (event: PointerEvent): void => {
      if (!box.current?.contains(event.target as Node)) closeOverlay();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [overlay]);

  const menu = overlay?.kind === "statusMenu" && overlay.menu === "mode" ? overlay : null;
  const current = row.status?.permissionMode ?? null;
  const pick = (mode: ModeRow): void => {
    closeOverlay();
    if (!mode.acts || row.terminal === null) return;
    const terminal = row.terminal;
    onError(null);
    void actSession(terminal, { kind: "mode", mode: mode.value })
      .then((result) => {
        if (result.kind !== "copied") return;
        copy(result.text);
        toast.show(`Copied "${result.text}". Paste it with Ctrl+V.`, 5000);
      })
      .catch((error: unknown) => {
        const text = error instanceof Error ? error.message : String(error);
        onError(text);
        toast.show(text, 5000);
      });
  };

  return (
    <>
      {menu !== null && (
        <div
          id="ix-mode"
          class="ix-pop den-mode-menu"
          style={{ position: "fixed", left: menu.x + "px", bottom: window.innerHeight / ZOOM - menu.y + 6 + "px" }}
        >
          <div class="v17-upmenu v17sb-modes">
            {MODE_ROWS.map((mode) => (
              <div
                key={mode.value}
                class={
                  "v17-upmi" +
                  (mode.value === current ? " v17-upmi-on" : "") +
                  (mode.value === "bypassPermissions" && current !== "bypassPermissions" ? " den-mode-hidden" : "")
                }
                data-mode={mode.name}
                onClick={() => pick(mode)}
              >
                {mode.name}
                <span class="v17-upmi-note">{mode.note}</span>
                <span class="v17-upmi-chk">&#10003;</span>
              </div>
            ))}
            {current !== "bypassPermissions" && <div class="v17-upmi-foot">Bypass needs a restart in bypass mode.</div>}
          </div>
        </div>
      )}
      <Toast text={toast.text} />
    </>
  );
}
