import { DenMark } from "../../brand/den";
import { setLook } from "../../state/actions";
import { useStore } from "../../state/store";
import { SubHead } from "../kit";
import { DENS, denById, REC, themeById } from "./data";
import { press } from "./press";

/** The Logo section: the Den colour swatches. */
export function LogoSection() {
  const theme = useStore((s) => s.look.theme) ?? "dark";
  const den = useStore((s) => s.look.den) ?? "sunset";
  const t = themeById(theme);
  const rec = REC[theme] ?? "sunset";
  const cur = denById(den);

  return (
    <>
      <SubHead title="Logo" />
      <div class="v17st-row v17st-row-col">
        <div class="v17st-rl">
          <div class="v17st-lab">Den colour</div>
          <div class="v17st-desc">
            {"The logo and the app's accent. "}
            <span class="v17st-cur">{cur.name}</span>{" "}
            <span class="v17st-recl">
              &#9733; {rec === cur.id ? "recommended for " + t.name : byIdName(rec) + " fits " + t.name + " best"}
            </span>
          </div>
        </div>
        <div class="v17st-swatches">
          {DENS.map((p) => {
            const on = p.id === den;
            const isRec = p.id === rec;
            return (
              <span
                key={p.id}
                class={"v17st-swi" + (on ? " v17st-swon" : "") + (isRec ? " v17st-isrec" : "")}
                data-den-keep=""
                style={{
                  "--accent-a": p.a,
                  "--accent-b": p.b,
                  "--accent": p.accent,
                  "--accent-rgb": p.rgb,
                  "--accent-grad": `linear-gradient(135deg, ${p.a}, ${p.b})`,
                  "--on-accent": p.on,
                }}
                tabindex={0}
                title={p.name + (isRec ? " (recommended for " + t.name + ")" : "")}
                onClick={() => setLook({ den: p.id })}
                onKeyDown={press(() => setLook({ den: p.id }))}
              >
                <span class="v17st-swatch">
                  <DenMark size={20} mood="" />
                  <span class="v17st-star" title={isRec ? "Recommended for " + t.name : undefined}>
                    &#9733;
                  </span>
                </span>
                {p.name}
              </span>
            );
          })}
        </div>
      </div>
    </>
  );
}

const byIdName = (id: string): string => denById(id).name;
