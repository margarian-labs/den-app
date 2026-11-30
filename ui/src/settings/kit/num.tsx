import { createPortal } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { useEscape } from "../escape";

interface NumProps {
  value: number;
  min: number;
  max: number;
  unit: string;
  onChange: (value: number) => void;
}

const fmt = (n: number): string => (n >= 1000 ? n.toLocaleString("en-US") : String(n));

/** The `.v17st-num` cell: a click swaps the value for an input; Enter saves, Escape cancels, a value out of range is refused. */
export function NumberField({ value, min, max, unit, onChange }: NumProps) {
  const [editing, setEditing] = useState(false);
  const [width, setWidth] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const cell = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (editing) {
      input.current?.focus();
      input.current?.select();
    }
  }, [editing]);

  useEscape(editing, () => setEditing(false));

  const notice = (text: string): void => {
    setToast(text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), 2600);
  };

  const start = (): void => {
    if (editing) return;
    setWidth(cell.current?.offsetWidth ?? 0);
    setEditing(true);
  };

  const commit = (save: boolean): void => {
    const raw = (input.current?.value ?? "").trim().replace(/[,\s]/g, "");
    setEditing(false);
    if (!save) return;
    if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max) {
      notice("Enter a whole number from " + fmt(min) + " to " + fmt(max));
      return;
    }
    if (Number(raw) !== value) onChange(Number(raw));
  };

  return (
    <>
      <span class="v17st-num">
        <span
          class={"v17st-numv" + (editing ? " ix-editing" : "")}
          style={editing && width > 0 ? { width: width + "px" } : undefined}
          tabindex={0}
          ref={cell}
          onClick={start}
          onKeyDown={(event: KeyboardEvent) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              start();
            }
          }}
        >
          {editing ? (
            <input
              class="ix-edit"
              ref={input}
              type="text"
              inputMode="numeric"
              defaultValue={String(value)}
              aria-label={unit}
              onKeyDown={(event: KeyboardEvent) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commit(true);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  commit(false);
                }
              }}
              onBlur={() => commit(true)}
            />
          ) : (
            fmt(value)
          )}
        </span>
        <span class="v17st-unit">{unit}</span>
      </span>
      {toast !== null && makeToast(toast, cell.current)}
    </>
  );
}

/** The mockup's #ix-toast sits at the top of .v17-app; the cell is inside the dialog, so the toast is placed there too. */
function makeToast(text: string, near: HTMLElement | null): ReturnType<typeof createPortal> | null {
  const app = near?.closest(".v17-app");
  if (!(app instanceof HTMLElement)) return null;
  return createPortal(<div class="ix-toast ix-show den-settings-toast">{text}</div>, app);
}
