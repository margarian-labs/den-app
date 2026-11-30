import { useEffect, useRef, useState } from "preact/hooks";
import type { EditRequest } from "../ipc";
import { answerEdit, editExternally } from "../ipc";
import { useStore } from "../state/store";
import "./box.css";
import { BoxBtns } from "./btns";
import { EditorWait } from "./editor";
import { useBoxFocus } from "./focus";
import { setBoxKeys } from "./keys";
import type { BoxMode } from "./mode";
import { TextArea } from "./textarea";

function Sheet({ box }: { box: EditRequest }) {
  const [mode, setMode] = useState<BoxMode>("edit");
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const editorText = useRef("");

  useBoxFocus(box, area, sheet, mode);

  // Escape and Ctrl+Enter, taken before the app's own keys (see keys.ts).
  useEffect(() => {
    const original = box.text;
    const value = (): string => area.current?.value ?? original;
    const answer = (content: string | null): void => {
      setError(null);
      answerEdit(box.token, content).catch((reason: unknown) => setError(String(reason)));
    };
    setBoxKeys({
      onEscape: () => {
        if (mode === "editor" || mode === "leave") setMode("edit");
        else if (value() === original) answer(null);
        else setMode("leave");
      },
      onCtrlEnter: (target) => {
        if (mode === "editor") return false;
        if (!(target instanceof Element) || target.closest(".v17ft-sheet") === null) return false;
        answer(value());
        return true;
      },
    });
    return () => setBoxKeys(null);
  }, [box, mode]);

  // In the waiting state the mockup keeps "Bring it back here" in reach.
  useEffect(() => {
    if (mode === "editor") sheet.current?.querySelector<HTMLElement>("[data-a=back]")?.focus();
  }, [mode]);

  const answer = (content: string | null): void => {
    setError(null);
    answerEdit(box.token, content).catch((reason: unknown) => setError(String(reason)));
  };

  const value = (): string => area.current?.value ?? box.text;

  const pick = (act: string): void => {
    if (act === "put") answer(value());
    else if (act === "discard") answer(null);
    else if (act === "keep" || act === "back") setMode("edit");
    else if (act === "cancel") {
      if (mode === "leave") setMode("edit");
      else if (value() === box.text) answer(null);
      else setMode("leave");
    } else if (act === "editor") {
      editorText.current = value();
      setError(null);
      setMode("editor");
      editExternally(box.token).catch((reason: unknown) => {
        setMode("edit");
        setError(String(reason));
      });
    }
  };

  return (
    <>
      {mode === "editor" && <EditorWait text={editorText.current} />}
      <div ref={sheet} class={"v17ft-sheet" + (mode === "editor" ? " den-box-sheet-ed" : "")}>
        <div class="v17ft-sheet-h">
          <b>{mode === "editor" ? "Open in your editor" : "Your prompt"}</b>
          <span>{mode === "editor" ? "save and close it there to come back" : "Enter adds a line"}</span>
        </div>
        <TextArea area={area} token={box.token} text={box.text} mode={mode} />
        <BoxBtns mode={mode} onPick={pick} />
        {error !== null && <div class="den-box-error">{error}</div>}
      </div>
    </>
  );
}

/** Den's box for Claude Code's prompt (Ctrl+G): the mockup's sheet, `v17ft-sheet`. */
export function BoxSheet() {
  const box = useStore((s) => s.box);
  if (box === null) return null;
  return <Sheet key={box.token} box={box} />;
}
