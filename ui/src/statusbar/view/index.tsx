import { useEffect, useState } from "preact/hooks";
import type { TargetedMouseEvent } from "preact";
import type { SessionInfo, TypedAction } from "../../ipc";
import { actSession } from "../../ipc";
import { useStore } from "../../state/store";
import { Toast, useToast } from "../ctx/toast";
import { FindBox } from "./find";
import { ViewMenu } from "./menu";
import { setLooked, useLooking } from "./state";
import "./view.css";

const ZOOM = 1.15;

const Eye = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8Z" />
    <circle cx="8" cy="8" r="2" />
  </svg>
);

/** The view chip: Full is Claude Code's transcript view (Ctrl+O); Find opens Den's small box for its transcript search. */
export function ViewChip({ row }: { row: SessionInfo }) {
  const findOn = useStore((s) => s.look.terminalView?.find !== false && s.settings?.terminal.fullscreen === true);
  const looking = useLooking(row.terminal);
  const toast = useToast();
  const [menu, setMenu] = useState<{ right: number; bottom: number } | null>(null);
  const [find, setFind] = useState<{ left: number; top: number; width: number } | null>(null);
  const terminal = row.terminal;

  useEffect(() => {
    setMenu(null);
    setFind(null);
  }, [terminal]);

  const closeFind = (): void => {
    setFind(null);
    const area = document.querySelector<HTMLElement>(".den-term-host:not(.den-term-hidden) .xterm-helper-textarea");
    area?.focus();
  };

  if (!findOn && !looking) return null;

  const act = (action: TypedAction, message: string, onDone?: () => void): void => {
    if (terminal === null) return;
    void actSession(terminal, action)
      .then((result) => {
        if (result.kind === "copied") {
          void navigator.clipboard.writeText(result.text).catch(() => undefined);
          toast.show(`Copied "${result.text}". Paste it with Ctrl+V.`, 5000);
          return;
        }
        onDone?.();
        toast.show(message, 2600);
      })
      .catch((error: unknown) => toast.show(error instanceof Error ? error.message : String(error), 5000));
  };

  const toggleFull = (): void => {
    if (terminal === null) return;
    const back = looking;
    setMenu(null);
    setFind(null);
    act({ kind: "transcript" }, back ? "Nothing was saved." : "Looking at every step. Esc goes back.", () =>
      setLooked(terminal, !back),
    );
  };

  const openFind = (): void => {
    if (terminal === null) return;
    setMenu(null);
    if (looking) {
      setLooked(terminal, false);
      act({ kind: "transcript" }, "Nothing was saved.");
    }
    const host = document.querySelector<HTMLElement>(".den-term-host:not(.den-term-hidden)");
    if (!host) return;
    const r = host.getBoundingClientRect();
    setFind({ left: r.left / ZOOM, top: r.top / ZOOM, width: r.width / ZOOM });
    toast.show("Opened in Claude Code's transcript search. Type what to find. Esc returns.", 2600);
  };

  const openMenu = (event: TargetedMouseEvent<HTMLElement>): void => {
    if (menu !== null) {
      setMenu(null);
      return;
    }
    setFind(null);
    const r = event.currentTarget.getBoundingClientRect();
    setMenu({ right: (window.innerWidth - r.right) / ZOOM, bottom: (window.innerHeight - r.top) / ZOOM + 6 });
  };

  return (
    <>
      <span class="v17c-sep" />
      <span
        class={"v17c-dk v17ft-view den-view-chip" + (looking ? " v17c-dk-on" : "")}
        title="View: Claude Code's full transcript or a search in it. Click to choose."
        onClick={openMenu}
      >
        <Eye />
        <span class="v17ft-view-l">{looking ? "looking" : "view"}</span>
      </span>
      {menu !== null && (
        <ViewMenu
          row={row}
          findOn={findOn}
          right={menu.right}
          bottom={menu.bottom}
          looking={looking}
          onFull={toggleFull}
          onFind={openFind}
          onClose={() => setMenu(null)}
        />
      )}
      {find !== null && (
        <FindBox
          left={find.left}
          top={find.top}
          width={find.width}
          onSend={(text) => {
            closeFind();
            act({ kind: "find", text }, "Opened in Claude Code's transcript search. Esc returns.");
          }}
          onClose={closeFind}
        />
      )}
      <Toast text={toast.text} />
    </>
  );
}
