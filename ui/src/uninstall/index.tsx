import { useEffect, useState } from "preact/hooks";
import type { UninstallInfo } from "../ipc";
import { uninstallApply, uninstallExit, uninstallInfo } from "../ipc";
import { DoneView, failedView } from "./done";
import type { DoneState } from "./done";
import { pickedIds } from "./format";
import { PickView } from "./pick";
import "./uninstall.css";

const text = (value: unknown): string => (value instanceof Error ? value.message : String(value));

const nameOf = (info: UninstallInfo, id: string): string =>
  info.rows.find((row) => row.id === id)?.name ?? id;

export function Uninstall() {
  const [info, setInfo] = useState<UninstallInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [ticks, setTicks] = useState<boolean[]>([]);
  const [denTicked, setDenTicked] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<DoneState | null>(null);

  useEffect(() => {
    let live = true;
    uninstallInfo().then(
      (result) => {
        if (!live) return;
        setInfo(result);
        setTicks(result.rows.map((row) => row.canUndo));
      },
      (error: unknown) => {
        if (live) setInfoError(text(error));
      },
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    document.title = "Remove Den";
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || (busy && !done)) return;
      event.preventDefault();
      void uninstallExit(done ? false : true);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [busy, done]);

  const toggle = (index: number) => setTicks((current) => current.map((on, i) => (i === index ? !on : on)));

  const keep = () => {
    setTicks((current) => current.map(() => false));
    setDenTicked(true);
  };

  const remove = () => {
    if (!info || busy) return;
    setBusy(true);
    const undo = pickedIds(info.rows, ticks);
    uninstallApply(undo, denTicked).then(
      (result) =>
        setDone({
          message: null,
          undone: result.undone.length,
          kept: result.kept.map((id) => nameOf(info, id)),
          failed: result.failed.map((item) => ({ name: nameOf(info, item.id), reason: item.reason })),
          denStays: denTicked && !result.denFilesRemoved,
        }),
      (error: unknown) => setDone(failedView(text(error))),
    );
  };

  return (
    <section class="v17 den-uninstall">
      <div class="wun-win den-uninstall-win" role="dialog" aria-label="Remove Den">
        {done ? (
          <DoneView state={done} onClose={() => void uninstallExit(false)} />
        ) : info ? (
          <PickView
            info={info}
            ticks={ticks}
            denTicked={denTicked}
            busy={busy}
            onToggle={toggle}
            onToggleDen={() => setDenTicked((on) => !on)}
            onKeep={keep}
            onCancel={() => void uninstallExit(true)}
            onRemove={remove}
          />
        ) : infoError ? (
          <>
            <div class="wun-t">Remove Den</div>
            <div class="wun-p">{infoError}</div>
            <div class="wun-b wun-end">
              <span
                class="v17d-btn v17st-btn"
                role="button"
                tabindex={0}
                onClick={() => void uninstallExit(true)}
              >
                Cancel
              </span>
            </div>
          </>
        ) : (
          <div class="wun-t">Remove Den</div>
        )}
      </div>
    </section>
  );
}
