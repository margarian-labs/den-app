import { setLook } from "../../state/actions";
import { useStore } from "../../state/store";
import { Row, Select } from "../kit";
import { FONT_SIZES } from "./data";

const FONTS: { id: string; label: string }[] = [
  { id: "Cascadia Code", label: "Cascadia Code" },
  { id: "Consolas", label: "Consolas" },
  { id: "JetBrains Mono", label: "JetBrains Mono" },
];

const DEFAULT_FONT = FONTS[0].id;

/** Terminal font and Terminal font size. */
export function FontRows() {
  const storedFont = useStore((s) => s.look.termFont);
  const size = useStore((s) => s.look.termFontSize) ?? 13;
  const font = storedFont ?? DEFAULT_FONT;

  return (
    <>
      <Row label="Terminal font">
        <span class="den-appearance-fontsel">
          <Select
            options={FONTS}
            value={font}
            onChange={(id) => setLook({ termFont: id === DEFAULT_FONT ? null : id })}
          />
        </span>
      </Row>
      <Row label="Terminal font size">
        <span class="den-appearance-sizesel">
          <Select options={FONT_SIZES.map((s) => ({ id: s, label: s }))} value={String(size)} onChange={(id) => setLook({ termFontSize: Number(id) })} />
        </span>
      </Row>
    </>
  );
}
