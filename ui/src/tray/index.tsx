import { createPortal } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { TerminalId } from "../ipc";
import { actSession } from "../ipc";
import type { TrayFile } from "../state/store";
import { getState, rowOfTerminal, setState, useStore } from "../state/store";
import { Toast, useToast } from "../statusbar/ctx/toast";
import { Chip, imageOf } from "./chips";
import { TrayPicker } from "./picker";
import "./tray.css";

/** The dock's toast spot; the tray sits too low to hold one itself. */
function ToastLayer({ text }: { text: string | null }) {
  const body = document.querySelector(".v17-body");
  if (text === null || !(body instanceof HTMLElement)) return null;
  return createPortal(<Toast text={text} />, body);
}

/** The tray of files for the next prompt, above the terminal (slice 8). */
export function Tray() {
  const s = useStore((state) => state);
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const handledDrop = useRef(s.dropped);
  const dropped = useStore((state) => state.dropped);

  const row = s.selected === null ? undefined : rowOfTerminal(s.selected, s);
  const session = row?.claudeSessionId;
  const files = session === undefined ? [] : (s.tray[session] ?? []);
  const terminal = row?.terminal ?? null;
  const shelfOn = s.look.terminalView?.tray !== false;
  const visible = shelfOn && row !== undefined && terminal !== null && (files.length > 0 || s.dragOver);

  useEffect(() => {
    setAdding(false);
  }, [session]);

  const typeMention = (target: TerminalId, paths: string[]): void => {
    void actSession(target, { kind: "mention", paths })
      .then((result) => {
        if (result.kind !== "copied") return;
        void navigator.clipboard.writeText(result.text).catch(() => undefined);
        toast.show(`Copied "${result.text}". Paste it with Ctrl+V.`, 5000);
      })
      .catch((error: unknown) => toast.show(error instanceof Error ? error.message : String(error), 5000));
  };

  const addPaths = (paths: string[]): void => {
    const current = getState();
    const target = current.selected === null ? undefined : rowOfTerminal(current.selected, current);
    if (!target || target.terminal === null || paths.length === 0) return;
    const add: TrayFile[] = [];
    for (const path of paths) {
      const have = (current.tray[target.claudeSessionId] ?? []).some((file) => file.path === path);
      if (!have && !add.some((file) => file.path === path)) add.push({ path, image: imageOf(path) });
    }
    if (add.length > 0) {
      setState((state) => ({
        tray: { ...state.tray, [target.claudeSessionId]: [...(state.tray[target.claudeSessionId] ?? []), ...add] },
      }));
    }
    typeMention(target.terminal, paths);
  };

  useEffect(() => {
    if (dropped === null || dropped === handledDrop.current) return;
    handledDrop.current = dropped;
    addPaths(dropped.paths);
  }, [dropped]);

  if (row === undefined || terminal === null) return <ToastLayer text={toast.text} />;

  const remove = (path: string): void => {
    setState((state) => ({
      tray: { ...state.tray, [row.claudeSessionId]: (state.tray[row.claudeSessionId] ?? []).filter((file) => file.path !== path) },
    }));
  };

  const need = row.state === "needsYou";

  return (
    <>
      {visible && (
        <div class={"v17ft-tray" + (need && files.length > 0 ? " v17ft-tray-off" : "")}>
          {files.length === 0 && <span class="ix-ft-tray-hint">Files you drop stay here. A click types the path again.</span>}
          {files.map((file) => (
            <Chip
              key={file.path}
              file={file}
              onType={() => typeMention(terminal, [file.path])}
              onRemove={() => remove(file.path)}
            />
          ))}
          {need && files.length > 0 ? (
            <span class="v17ft-tray-msg">Answer Claude first</span>
          ) : (
            <span class="v17ft-add v17ft-tray-r den-tray-add" onClick={() => setAdding((was) => !was)}>
              + Add
            </span>
          )}
        </div>
      )}
      {visible && adding && (
        <TrayPicker cwd={row.cwd} onPick={(path) => addPaths([path])} onClose={() => setAdding(false)} />
      )}
      <ToastLayer text={toast.text} />
    </>
  );
}

/** The outline shown while files are dragged over the window. */
export function DropVeil() {
  const over = useStore((s) => s.dragOver);
  const shelf = useStore((s) => {
    if (s.look.terminalView?.tray === false || s.selected === null) return false;
    const row = rowOfTerminal(s.selected, s);
    return row !== undefined && row.terminal !== null;
  });
  if (!over) return null;
  /* The mockup lifts the outline above the shelf it slides in (the tray's 40px plus its 8px gap). */
  return (
    <div class="v17ft-drop" style={{ bottom: shelf ? "48px" : "8px" }}>
      Drop to mention
    </div>
  );
}
