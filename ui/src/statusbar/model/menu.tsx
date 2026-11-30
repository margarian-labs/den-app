import { useEffect, useRef, useState } from "preact/hooks";
import type { SessionInfo, TypedAction } from "../../ipc";
import { actSession } from "../../ipc";
import { closeOverlay } from "../../state/actions";
import { Toast, useToast } from "../ctx/toast";
import { ALL_TITLE, EFFORTS, FAST_MODELS, MODELS } from "./data";

const ZOOM = 1.15;
const CHECK = "\u2713";

/** One menu pop-up, fixed above the dock so its overflow cannot clip it. x, y are the trigger's top-left, in viewport pixels. */
export function StatusMenu({ menu, row, x, y }: { menu: "model" | "effort"; row: SessionInfo; x: number; y: number }) {
  const box = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const [note, setNote] = useState<string | null>(null);
  const model = row.status?.model ?? null;
  const fastOn = row.status?.fast === true;
  const fastModel = model !== null && FAST_MODELS.includes(model);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") closeOverlay();
    };
    const onDown = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Element && target.closest(".v17c-dock .v17-stk")) return;
      if (!box.current?.contains(target as Node)) closeOverlay();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, []);

  const pick = (action: TypedAction): void => {
    const terminal = row.terminal;
    if (terminal === null) return;
    void actSession(terminal, action).then(
      (result) => {
        if (result.kind === "copied") {
          void navigator.clipboard.writeText(result.text).catch(() => undefined);
          toast.show(`Copied "${result.text}". Paste it with Ctrl+V.`, 5000);
          return;
        }
        if (action.kind !== "fast") closeOverlay();
      },
      (error: unknown) => {
        const text = error instanceof Error ? error.message : String(error);
        setNote(text);
        toast.show(text, 5000);
      },
    );
  };

  return (
    <>
      <div
        ref={box}
        id={menu === "model" ? "ix-model" : "ix-effort"}
        class="den-model-pop"
        style={{ left: x / ZOOM + "px", bottom: (window.innerHeight - y) / ZOOM + 6 + "px" }}
      >
        <div class="v17-upmenu">
          {menu === "model"
            ? MODELS.map((model) => {
                const on = row.status?.model === model.name;
                return (
                  <div key={model.name} class="v17-upmi" onClick={() => pick({ kind: "model", name: model.name })}>
                    <span class="v17-mdot" style={{ background: model.color }} />
                    {model.name}
                    {on && <span class="v17-upmi-chk">{CHECK}</span>}
                    <span class="v17-upmi-all" title={ALL_TITLE} onClick={(event) => event.stopPropagation()}>
                      All
                    </span>
                  </div>
                );
              })
            : EFFORTS.map((level) => {
                const on = row.status?.effort === level;
                return (
                  <div
                    key={level}
                    class={"v17-upmi" + (on ? " v17-upmi-on" : "")}
                    title={level === "max" ? "max is for this session only, so it has no All" : undefined}
                    onClick={() => pick({ kind: "effort", level })}
                  >
                    {level}
                    {on && <span class="v17-upmi-chk">{CHECK}</span>}
                    {level !== "max" && (
                      <span class="v17-upmi-all" title={ALL_TITLE} onClick={(event) => event.stopPropagation()}>
                        All
                      </span>
                    )}
                  </div>
                );
              })}
          {menu === "model" && fastModel && (
            <>
              <div class="v17m-sep" />
              <div class="v17-upmi v17sb-fast ix-fast" onClick={() => pick({ kind: "fast", on: !fastOn })}>
                <span class="v17sb-fast-t">
                  <span class="v17sb-fast-l">Fast mode</span>
                  <span class="v17ch-sub">Up to 2.5x faster, costs more</span>
                </span>
                <span class={"v17st-tg v17sb-sw" + (fastOn ? " v17st-on" : "")}>
                  <i />
                </span>
              </div>
            </>
          )}
          {note !== null && <div class="v17-upmi-foot">{note}</div>}
        </div>
      </div>
      <Toast text={toast.text} />
    </>
  );
}
