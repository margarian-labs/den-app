import { useEffect, useRef } from "preact/hooks";
import { closeOverlay, resume } from "../state/actions";
import { useStore } from "../state/store";
import "./sidebar.css";

const ZOOM = 1.15;

function Play() {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M5 3.5v9l7-4.5z" />
    </svg>
  );
}

/** The session menu, opened by a right click on a row. */
export function SessionMenu() {
  const overlay = useStore((s) => s.overlay);
  const row = useStore((s) => (s.overlay?.kind === "menu" ? s.sessions[s.overlay.claudeSessionId] : undefined));
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (overlay?.kind !== "menu") return;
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
  }, [overlay?.kind]);

  if (overlay?.kind !== "menu" || !row) return null;
  const stored = row.terminal === null;
  const run = (): void => {
    if (!stored) return;
    void resume(row.claudeSessionId);
    closeOverlay();
  };
  return (
    <div
      ref={box}
      class="v17m den-sidebar-menu"
      style={{ position: "fixed", left: overlay.x / ZOOM + "px", top: overlay.y / ZOOM + "px" }}
    >
      <div class="v17m-hd">
        <div class="v17m-l1">
          <b>{row.name ?? "Untitled session"}</b>
        </div>
      </div>
      <div class={"v17m-it" + (stored ? "" : " den-sidebar-off")} onClick={run}>
        <span class="v17m-tile v17m-g">
          <Play />
        </span>
        <span class="v17m-lab">Resume</span>
        <span class="v17m-k">Enter</span>
        <span class="v17m-sub">Pick up where it stopped</span>
      </div>
    </div>
  );
}
