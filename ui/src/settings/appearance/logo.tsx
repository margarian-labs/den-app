import { DenMark } from "../../brand/den";
import { setLook } from "../../state/actions";
import { useStore } from "../../state/store";
import { PERSONALITIES } from "./data";
import { press } from "./press";

/** The Logo personality row: Playful, Calm or Still, with a live Den preview. */
export function PersonalityRow() {
  const stored = useStore((s) => s.look.personality) ?? "playful";
  const set = (id: string): void => setLook({ personality: id });

  return (
    <>
      <div class="v17st-row">
        <div class="v17st-rl">
          <div class="v17st-lab">Logo personality</div>
          <div class="v17st-desc">Playful adds tricks and little symbols to big Dens. Calm keeps moods only. Still has no motion.</div>
        </div>
        <div class="v17st-ctl">
          <span class="v17lg-prev den-slot">
            <DenMark size={44} mood="" />
          </span>
          <span class="v17st-seg" role="group" aria-label="Logo personality">
            {PERSONALITIES.map((p) => {
              const on = p.id === stored;
              return (
                <span
                  key={p.id}
                  class={"v17st-sgi" + (on ? " v17st-sgon" : "")}
                  tabindex={0}
                  aria-pressed={on ? "true" : "false"}
                  onClick={() => set(p.id)}
                  onKeyDown={press(() => set(p.id))}
                >
                  {p.label}
                </span>
              );
            })}
          </span>
        </div>
      </div>
      <div class="v17st-note">Windows reduce motion forces Still.</div>
    </>
  );
}
