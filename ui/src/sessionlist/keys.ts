import { useEffect, type RefObject } from "preact/hooks";
import type { SessionInfo } from "../ipc";

type SetNumber = (updater: (current: number) => number) => void;

/** Arrow keys move the highlight across both groups, Enter acts on it, Escape closes; all reads go through refs, so the listener stays current. */
export function useListKeys(args: {
  open: boolean;
  flat: RefObject<SessionInfo[]>;
  at: RefObject<number>;
  openCount: RefObject<number>;
  setAt: SetNumber;
  onAct: (row: SessionInfo | undefined, isOpen: boolean) => void;
  onClose: () => void;
}): void {
  useEffect(() => {
    if (!args.open) return;
    const onKey = (event: KeyboardEvent) => {
      const list = args.flat.current;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        if (list.length === 0) return;
        const step = event.key === "ArrowDown" ? 1 : -1;
        args.setAt((i) => {
          const from = i < 0 ? (step > 0 ? -1 : 0) : i;
          return Math.min(list.length - 1, Math.max(0, from + step));
        });
      } else if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        const i = args.at.current < 0 ? 0 : args.at.current;
        args.onAct(list[i], i < args.openCount.current);
      } else if (event.key === "Escape") {
        args.onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [args.open]);
}

/** A pointer press outside the panel (and outside the list button) closes it. */
export function useOutsideClose(open: boolean, panel: RefObject<HTMLElement | null>, onClose: () => void): void {
  useEffect(() => {
    if (!open) return;
    const onDown = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (panel.current?.contains(target)) return;
      if (target.closest(".v17t-list")) return;
      onClose();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
}
