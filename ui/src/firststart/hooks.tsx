import { createPortal } from "preact";
import { useState } from "preact/hooks";
import { saveSettings } from "../state/actions";
import { useHost } from "./host";
import { pressKey } from "./press";

const LINE =
  "Den still sees when a session works, waits or is done, from Claude Code's own status. Activity, Files touched and the text of a question stay empty.";

/** The bar when the session in front runs without Den's hooks (the mockup's `?ix=fshooks`). */
export function HooksBar() {
  const center = useHost(".v17-center");
  const [details, setDetails] = useState(false);
  if (center === null) return null;
  const toggle = (): void => setDetails((was) => !was);
  return createPortal(
    <div class="wfs-bar" role="status">
      <span class="wfs-dot" />
      <span class="wfs-txt">
        Den's hooks do not reach this session, so alerts in Den can be slower.
        {details && <span class="den-firststart-detail">{LINE}</span>}
      </span>
      <span class="v17d-btn v17st-btn" role="button" tabindex={0} onClick={toggle} onKeyDown={(event) => pressKey(event, toggle)}>
        Details
      </span>
      <span class="v17d-btn v17st-btn v17d-primary" role="button" tabindex={0} onClick={() => void saveSettings({ seen: { hooksNotice: true } })}>
        OK
      </span>
    </div>,
    center,
  );
}
