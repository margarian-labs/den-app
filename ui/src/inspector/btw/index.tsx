import { createPortal } from "preact";
import { useState } from "preact/hooks";
import { actSession, removeBtw } from "../../ipc";
import type { ActResult } from "../../ipc";
import { rowOfTerminal, useStore } from "../../state/store";
import { Toast, useToast } from "../../statusbar/ctx/toast";
import { AskBox } from "./ask";
import { ChevronIcon } from "./icons";
import { Row } from "./row";
import "./btw.css";

const copyText = (text: string): void => void navigator.clipboard.writeText(text).catch(() => undefined);
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const ASKED = "Asked in the session. The answer shows in the terminal.";
const QUEUED = "Asks when the session is idle. The answer shows in the terminal.";

/** The dock's toast spot; the inspector is too narrow to hold one itself. */
function ToastLayer({ text }: { text: string | null }) {
  const body = document.querySelector(".v17-body");
  if (text === null || !(body instanceof HTMLElement)) return null;
  return createPortal(<Toast text={text} />, body);
}

/** The BTW tab: the ask box and the session's side questions, newest first. */
export function BtwTab() {
  const s = useStore((state) => state);
  const row = s.selected === null ? undefined : rowOfTerminal(s.selected, s);
  const [folded, setFolded] = useState(false);
  const [selected, setSelected] = useState<{ session: string; id: number } | null>(null);
  const [note, setNote] = useState<{ session: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  if (row === undefined) return null;

  const session = row.claudeSessionId;
  const terminal = row.terminal;
  const rows = [...(s.inspectors[session]?.btw ?? [])].sort((a, b) => b.at - a.at);
  const answered = rows.filter((r) => r.answer !== null);
  const picked = (id: number): boolean => selected !== null && selected.session === session && selected.id === id;

  const after = (result: ActResult): void => {
    if (result.kind === "copied") {
      copyText(result.text);
      toast.show(`Copied "${result.text}". Paste it with Ctrl+V.`, 5000);
      return;
    }
    setNote({ session, text: result.kind === "queued" ? QUEUED : ASKED });
  };

  const ask = (question: string): void => {
    if (terminal === null) return;
    setError(null);
    setNote(null);
    void actSession(terminal, { kind: "btw", question })
      .then(after)
      .catch((err: unknown) => {
        const text = message(err);
        setError(text);
        toast.show(text, 5000);
      });
  };

  const send = (question: string, answer: string): void => {
    if (terminal === null) return;
    void actSession(terminal, { kind: "draft", text: `About "${question}": ${answer}` })
      .then((result) => {
        if (result.kind !== "copied") return;
        copyText(result.text);
        toast.show(`Copied "${result.text}". Paste it with Ctrl+V.`, 5000);
      })
      .catch((err: unknown) => {
        const text = message(err);
        setError(text);
        toast.show(text, 5000);
      });
  };

  const drop = (ids: number[]): void => {
    setSelected(null);
    void removeBtw(session, ids).catch((err: unknown) => setError(message(err)));
  };

  return (
    <>
      <AskBox disabled={terminal === null} onAsk={ask} />
      {error !== null && <div class="den-btw-error">{error}</div>}
      {note !== null && note.session === session && <div class="den-btw-note">{note.text}</div>}
      <section class={"v17s-ws v17i-nopad den-btw-block" + (folded ? " v17s-folded" : "")}>
        <div class="v17s-whd" onClick={() => setFolded((value) => !value)}>
          <ChevronIcon />
          <span class="v17s-wn">Side questions</span>
          <span class="v17s-cnt">{rows.length}</span>
        </div>
        <div class="v17s-rows">
          {rows.map((r) => (
            <Row
              key={r.id}
              row={r}
              selected={picked(r.id)}
              onSelect={() => setSelected(picked(r.id) ? null : { session, id: r.id })}
              onSend={() => r.answer !== null && send(r.question, r.answer)}
              onCopy={() => r.answer !== null && copyText(r.answer)}
              onDelete={() => drop([r.id])}
            />
          ))}
          {rows.length === 0 && (
            <div class="v17i-sub v17i-empty">No side questions yet. Type one above.</div>
          )}
        </div>
        {answered.length > 0 && (
          <div class="v17i-one">
            <button type="button" class="v17s-lk" onClick={() => drop(answered.map((r) => r.id))}>
              Clear all
            </button>
          </div>
        )}
      </section>
      <ToastLayer text={toast.text} />
    </>
  );
}
