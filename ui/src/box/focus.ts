import { useEffect } from "preact/hooks";
import { terminalOf } from "../centre/terminal-view";
import type { EditRequest } from "../ipc";
import { getState, setState, useStore } from "../state/store";
import type { BoxMode } from "./mode";

type AreaRef = { current: HTMLTextAreaElement | null };
type SheetRef = { current: HTMLDivElement | null };

/** The box's keyboard: its terminal comes to the front when it opens and gets the keyboard back
 *  when it closes; the text area takes and holds the keyboard while the box is up. */
export function useBoxFocus(box: EditRequest, area: AreaRef, sheet: SheetRef, mode: BoxMode): void {
  const selected = useStore((s) => s.selected);

  useEffect(() => {
    if (getState().selected !== box.terminal) setState({ selected: box.terminal });
    return () => {
      const id = getState().box === null ? getState().selected : null;
      if (id !== null) terminalOf(id)?.focus();
    };
  }, [box]);

  // The terminal's own showing effect focuses its helper first; the text area takes the keyboard
  // a frame later (after that effect has run).
  useEffect(() => {
    if (selected !== box.terminal) return undefined;
    const take = (): void => {
      const element = area.current;
      if (element === null) return;
      element.focus();
      element.setSelectionRange(element.value.length, element.value.length);
    };
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(take);
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [selected, box]);

  // While the box is up it holds the keyboard: when the terminal's own focus takes it (a session
  // switch, its attach finishing), the text area takes it back. A dialog or menu on top keeps its own.
  useEffect(() => {
    if (mode === "editor") return undefined;
    const onFocus = (): void => {
      const element = area.current;
      if (element === null || sheet.current === null || getState().overlay !== null) return;
      if (sheet.current.contains(document.activeElement)) return;
      element.focus();
      element.setSelectionRange(element.value.length, element.value.length);
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [mode]);
}
