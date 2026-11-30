import { createPortal } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { setKeyCapture } from "../../keys";
import { setLook } from "../../state/actions";
import { useStore } from "../../state/store";
import { useEscape } from "../escape";
import { Note, PaneHead } from "../kit";
import { currentOf, verdict, withKey } from "./combo";
import { CHANGEABLE, FIXED_ROWS, labelOf } from "./defs";
import { comboCaps, ClickCaps, FixedRow, KeyButton, LabelRow } from "./rows";
import "./shortcuts.css";

/** Settings > Shortcuts: Den's own keys; a click swaps a key for the next press. */
export function ShortcutsPane() {
  const keys = useStore((s) => s.look.keys);
  const saved = keys ?? {};
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const [waiting, setWaiting] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEscape(waiting !== null, () => setWaiting(null));

  const notice = (text: string): void => {
    setToast(text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), 2600);
  };

  const start = (id: string): void => setWaiting(waiting === id ? null : id);

  useEffect(() => {
    if (waiting === null) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (["Control", "Shift", "Alt", "Meta", "Dead"].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setWaiting(null);
        return;
      }
      const answer = verdict(event, waiting, savedRef.current);
      if ("refuse" in answer) {
        if (answer.refuse !== "") notice(answer.refuse);
        return;
      }
      setWaiting(null);
      setLook({ keys: withKey(savedRef.current, waiting, answer.combo) });
      notice(labelOf(waiting) + ": " + answer.combo);
    };
    setKeyCapture(onKey);
    return () => setKeyCapture(null);
  }, [waiting]);

  return (
    <>
      <PaneHead title="Shortcuts" desc="App keys. Keys Claude Code uses in the terminal stay free." />
      {CHANGEABLE.map((key) => (
        <LabelRow key={key.id} label={key.label}>
          {key.button ? (
            <>
              {comboCaps(currentOf(key.id, saved))}
              <KeyButton text={waiting === key.id ? "Press a key..." : "Change key"} onClick={() => start(key.id)} />
            </>
          ) : (
            <ClickCaps combo={currentOf(key.id, saved)} onClick={() => start(key.id)} />
          )}
        </LabelRow>
      ))}
      {FIXED_ROWS.map((row) => (
        <FixedRow key={row.label} label={row.label} combos={row.combos} join={row.join} />
      ))}
      <Note>Click a key to change it. Keys Claude Code uses in the terminal are not offered as app keys. Claude Code's own keys live in keybindings.json.</Note>
      {toast !== null && makeToast(toast)}
    </>
  );
}

/** The mockup's #ix-toast sits at the top of .v17-app; the dialog is placed there too. */
function makeToast(text: string): ReturnType<typeof createPortal> | null {
  const app = document.querySelector(".v17-app");
  if (!(app instanceof HTMLElement)) return null;
  return createPortal(<div class="ix-toast ix-show den-shortcuts-toast">{text}</div>, app);
}
