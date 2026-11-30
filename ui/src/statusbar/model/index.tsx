import type { SessionInfo } from "../../ipc";
import { closeOverlay } from "../../state/actions";
import { getState, setState, useStore } from "../../state/store";
import { StatusMenu } from "./menu";
import "./model.css";

function Bolt() {
  return (
    <svg class="v17sb-bolt ix-bolt" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M9.3 1.4 3.4 9.1h3.5l-.9 5.5 6.1-7.9H8.5z" />
    </svg>
  );
}

/** The model and effort chips in the dock, and the upward menus they open. */
export function ModelMenus({ row }: { row: SessionInfo }) {
  const overlay = useStore((s) => s.overlay);
  const model = row.status?.model ?? null;
  const effort = row.status?.effort ?? null;
  const fast = row.status?.fast === true;

  const open = (menu: "model" | "effort") => (event: MouseEvent) => {
    const current = getState().overlay;
    if (current?.kind === "statusMenu" && current.menu === menu) {
      closeOverlay();
      return;
    }
    const box = (event.currentTarget as unknown as Element).getBoundingClientRect();
    setState({ overlay: { kind: "statusMenu", menu, x: box.left, y: box.top } });
  };

  return (
    <>
      {model !== null && (
        <span class="v17-stk den-model-chip" title="Model (menu opens upward)" onClick={open("model")}>
          <span class="v17-stk-model">{model}</span>
          {fast && <Bolt />}
          <span class="v17-stk-caret">&#9652;</span>
        </span>
      )}
      {effort !== null && (
        <span class="v17-stk den-model-chip" title="Effort (menu opens upward)" onClick={open("effort")}>
          <span class="v17-stk-eff">{effort}</span>
          <span class="v17-stk-caret">&#9652;</span>
        </span>
      )}
      {overlay?.kind === "statusMenu" && (overlay.menu === "model" || overlay.menu === "effort") && (
        <StatusMenu key={overlay.menu} menu={overlay.menu} row={row} x={overlay.x} y={overlay.y} />
      )}
    </>
  );
}
