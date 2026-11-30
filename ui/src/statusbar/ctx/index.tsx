import { useEffect, useRef } from "preact/hooks";
import type { SessionInfo, TypedAction } from "../../ipc";
import { actSession } from "../../ipc";
import { closeOverlay } from "../../state/actions";
import { setState, useStore } from "../../state/store";
import { ContextPop } from "./menu";
import { useChipHighlight, useSpot } from "./place";
import { Toast, useToast } from "./toast";
import "./ctx.css";

/** The context pop-up. A transparent cover over the status bar's context group opens it; Escape or an outside click closes it. */
export function ContextMenu({ row }: { row?: SessionInfo }) {
  const overlay = useStore((s) => s.overlay);
  const open = overlay?.kind === "statusMenu" && overlay.menu === "context";
  const spot = useSpot((row?.terminal ?? "none") + (open ? "-open" : ""));
  const toast = useToast();
  const box = useRef<HTMLDivElement>(null);
  const hit = useRef<HTMLSpanElement>(null);

  useChipHighlight(open);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent): void => {
      const target = event.target instanceof Node ? event.target : null;
      if (target && (box.current?.contains(target) || hit.current?.contains(target))) return;
      closeOverlay();
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);

  if (!row) return null;
  const session = row;

  const act = (action: TypedAction, message: string, ms: number): void => {
    const terminal = session.terminal;
    if (terminal === null) return;
    closeOverlay();
    void actSession(terminal, action)
      .then((result) => {
        if (result.kind === "copied") {
          void navigator.clipboard.writeText(result.text).catch(() => undefined);
          toast.show(`Copied "${result.text}". Paste it with Ctrl+V.`, 5000);
          return;
        }
        toast.show(message, ms);
      })
      .catch((error: unknown) => toast.show(error instanceof Error ? error.message : String(error), 5000));
  };

  const openAt = (x: number, y: number): void => {
    setState({ overlay: { kind: "statusMenu", menu: "context", x, y } });
  };

  return (
    <>
      {spot && (
        <span
          ref={hit}
          class="den-ctx-hit"
          role="button"
          tabindex="0"
          aria-label="Context and session size"
          title="Context and session size - click for Continue fresh"
          style={{ left: spot.left + "px", top: spot.top + "px", width: spot.width + "px", height: spot.height + "px" }}
          onClick={(event) => {
            if (open) closeOverlay();
            else openAt(event.clientX, event.clientY);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            const rect = hit.current?.getBoundingClientRect();
            openAt(rect?.left ?? 0, rect?.top ?? 0);
          }}
        />
      )}
      {open && spot && (
        <div id="ix-ctx" ref={box} class="ix-pop den-ctx-pop" style={{ left: spot.left + "px", bottom: spot.bottom + "px" }}>
          <ContextPop
            row={session}
            onCompact={(focus) => act({ kind: "compact", focus }, "Compacting: Claude is summarizing this conversation", 1500)}
            onNew={() => act({ kind: "clear" }, `New conversation in ${session.name ?? session.claudeSessionId} (sent /clear)`, 2400)}
            onContinue={() => {
              closeOverlay();
              setState({ continueFrom: session.claudeSessionId, selected: null });
            }}
            onClose={closeOverlay}
          />
        </div>
      )}
      <Toast text={toast.text} />
    </>
  );
}
