import { setLook } from "../../state/actions";
import { Row, SubHead } from "../kit";
import { press } from "./press";

/** The Sidebars section: the widths the pane can reset. "Remember folded sidebars" is left out. */
export function SidebarsSection() {
  return (
    <>
      <SubHead title="Sidebars" />
      <Row
        label="Widths"
        desc="Left 290 px, right 350 px (today's widths are the smallest). Drag a sidebar edge to change them."
      >
        <span
          class="v17d-btn v17st-btn"
          tabindex={0}
          onClick={() => setLook({ leftWidth: undefined, rightWidth: undefined })}
          onKeyDown={press(() => setLook({ leftWidth: undefined, rightWidth: undefined }))}
        >
          Reset widths
        </span>
      </Row>
    </>
  );
}
