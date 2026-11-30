import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { SessionInfo } from "../ipc";
import { closeOverlay, resume, selectTab } from "../state/actions";
import { useStore } from "../state/store";
import { SessionActions } from "./actions";
import { useListKeys, useOutsideClose } from "./keys";
import { Panel } from "./panel";
import { closedRows, openRows, visible } from "./rows";
import "./sessionlist.css";

export function SessionList() {
  const s = useStore((state) => state);
  const open = s.overlay?.kind === "sessionList";
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(-1);
  const [folded, setFolded] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const openList = visible(openRows(s), s.workspaces, query);
  const closedList = visible(closedRows(s), s.workspaces, query);
  const typing = query.trim().length > 0;
  const flat: SessionInfo[] = [...openList, ...(folded && !typing ? [] : closedList)];
  const flatRef = useRef(flat);
  flatRef.current = flat;
  const atRef = useRef(at);
  atRef.current = at;
  const openCountRef = useRef(openList.length);
  openCountRef.current = openList.length;

  useLayoutEffect(() => {
    if (!open) return;
    const button = document.querySelector(".v17t-list");
    const app = root.current?.offsetParent;
    if (!(button instanceof HTMLElement) || !(app instanceof HTMLElement)) return;
    const zoom = Number(getComputedStyle(button.closest(".v17") ?? app).zoom) || 1;
    const place = () => {
      const a = app.getBoundingClientRect();
      const b = button.getBoundingClientRect();
      setPos({ left: (b.left - a.left) / zoom, top: (b.bottom - a.top) / zoom + 6 });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setAt(-1);
  }, [open]);

  useEffect(() => {
    if (open && pos) box.current?.focus();
  }, [open, pos]);

  useEffect(() => {
    if (open) setAt(typing && flatRef.current.length > 0 ? 0 : -1);
  }, [query, open, typing]);

  useEffect(() => {
    if (open) root.current?.querySelector(".v17tl-sel")?.scrollIntoView({ block: "nearest" });
  }, [at, open]);

  const act = (row: SessionInfo | undefined, isOpen: boolean): void => {
    if (!row) return;
    if (isOpen) {
      if (row.terminal !== null) selectTab(row.terminal);
    } else {
      void resume(row.claudeSessionId);
    }
    closeOverlay();
  };

  useListKeys({ open, flat: flatRef, at: atRef, openCount: openCountRef, setAt, onAct: act, onClose: closeOverlay });
  useOutsideClose(open, root, closeOverlay);

  if (!open) return null;

  return (
    <>
      <Panel
        root={root}
        box={box}
        workspaces={s.workspaces}
        openList={openList}
        closedList={closedList}
        at={at}
        current={s.selected}
        total={openList.length + closedList.length}
        folded={folded}
        query={query}
        style={pos ? { left: pos.left + "px", top: pos.top + "px" } : { visibility: "hidden" }}
        onQuery={setQuery}
        onFold={() => {
          setFolded((value) => !value);
          setAt(-1);
          box.current?.focus();
        }}
        onPick={(row, isOpen) => () => act(row, isOpen)}
      />
      <SessionActions query={query} onDone={closeOverlay} />
    </>
  );
}
