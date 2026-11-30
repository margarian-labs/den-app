import { createPortal } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { suppressDimClose } from "../dim";
import { useEscape } from "../escape";

interface Option {
  id: string;
  label: string;
}

interface Spot {
  host: HTMLElement;
  left: number;
  top: number;
  minWidth: number;
}

function pageZoom(el: Element | null): number {
  const host = el?.closest(".v17") ?? document.querySelector(".v17");
  return host ? Number(getComputedStyle(host).zoom) || 1 : 1;
}

/** The `.v17st-sel`: the value and a chevron. A click opens the `.ix-stm` list; Escape or a click outside closes it. */
export function Select({ options, value, onChange }: { options: Option[]; value: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [spot, setSpot] = useState<Spot | null>(null);
  const trig = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const current = options.find((option) => option.id === value);

  useEscape(open, () => setOpen(false));

  useLayoutEffect(() => {
    if (!open) return;
    const button = trig.current;
    const overlay = button?.closest(".v17st-ov");
    if (!(button instanceof HTMLElement) || !(overlay instanceof HTMLElement)) return;
    const zoom = pageZoom(button);
    const a = overlay.getBoundingClientRect();
    const b = button.getBoundingClientRect();
    const h = menu.current?.offsetHeight ?? 0;
    let top = (b.bottom - a.top) / zoom + 4;
    if (top + h / zoom > a.height / zoom) top = (b.top - a.top) / zoom - 4 - h / zoom;
    setSpot({ host: overlay, left: (b.left - a.left) / zoom, top, minWidth: Math.max(110, Math.round(b.width / zoom)) });
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const onDown = (event: Event): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (trig.current?.contains(target) || menu.current?.contains(target)) return;
      setOpen(false);
      if (target instanceof Element && target.classList.contains("v17st-ov")) suppressDimClose();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const pick = (id: string): void => {
    setOpen(false);
    if (id !== value) onChange(id);
  };

  return (
    <>
      <span class="v17st-sel" role="button" tabindex={0} ref={trig} onClick={() => setOpen((was) => !was)}>
        {current?.label ?? value}
        <svg viewBox="0 0 14 14" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3.5 5.2 7 8.8l3.5-3.6" />
        </svg>
      </span>
      {open &&
        spot &&
        createPortal(
          <div class="ix-stm" ref={menu} style={{ left: spot.left + "px", top: spot.top + "px" }}>
            <div class="v17n-menu" style={{ minWidth: spot.minWidth + "px" }}>
              {options.map((option) => (
                <div key={option.id} class={"v17n-mrow" + (option.id === value ? " v17n-mrow-on" : "")} onClick={() => pick(option.id)}>
                  <span class={"v17n-ck" + (option.id === value ? " v17n-ck-on" : "")}>
                    <svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M3 7.4 5.8 10 11 4.2" />
                    </svg>
                  </span>
                  <span>{option.label}</span>
                </div>
              ))}
            </div>
          </div>,
          spot.host,
        )}
    </>
  );
}
