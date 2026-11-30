import { useRef, useState } from "preact/hooks";
import { setLook } from "../../state/actions";
import { useStore } from "../../state/store";
import { Row } from "../kit";

const MIN = 100;
const MAX = 150;
const STEP = 5;

const clamp = (value: number): number => Math.max(MIN, Math.min(MAX, Math.round(value / STEP) * STEP));

/** The mockup's `.v17st-tr` slider: 100-150% in 5% steps, a drag on the track or the arrow keys. */
export function ScaleRow() {
  const stored = useStore((s) => s.look.scale);
  const [live, setLive] = useState<number | null>(null);
  const track = useRef<HTMLSpanElement>(null);
  const value = live ?? clamp(stored ?? 115);
  const percent = ((value - MIN) / (MAX - MIN)) * 100 + "%";

  const commit = (next: number): void => {
    setLive(null);
    if (next !== stored) setLook({ scale: next });
  };

  const fromX = (clientX: number): number => {
    const box = track.current?.getBoundingClientRect();
    if (!box || box.width === 0) return value;
    return clamp(MIN + ((clientX - box.left) / box.width) * (MAX - MIN));
  };

  const down = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    const id = event.pointerId;
    setLive(fromX(event.clientX));
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId === id) setLive(fromX(ev.clientX));
    };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== id) return;
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
      commit(fromX(ev.clientX));
    };
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
  };

  const key = (event: KeyboardEvent): void => {
    let next = value;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") next -= STEP;
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") next += STEP;
    else if (event.key === "Home") next = MIN;
    else if (event.key === "End") next = MAX;
    else return;
    event.preventDefault();
    commit(clamp(next));
  };

  return (
    <Row label="UI scale" desc={`Text, icons and buttons. Today ${value}%.`}>
      <span class="v17st-slider">
        <span class="v17st-tr" ref={track} onPointerDown={down}>
          <i style={{ width: percent }} />
          <b
            style={{ left: percent }}
            role="slider"
            tabindex={0}
            aria-label="UI scale"
            aria-valuemin={String(MIN)}
            aria-valuemax={String(MAX)}
            aria-valuenow={String(value)}
            aria-valuetext={value + "%"}
            onKeyDown={key}
            onDblClick={() => commit(MIN)}
          />
        </span>
        <span class="v17st-sv">{value}%</span>
      </span>
    </Row>
  );
}
