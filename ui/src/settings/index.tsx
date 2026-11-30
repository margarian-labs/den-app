import { closeOverlay } from "../state/actions";
import { useStore } from "../state/store";
import { takeDimClose } from "./dim";
import { useEscape } from "./escape";
import { Nav } from "./nav";
import { PANES } from "./panes";
import "./settings.css";

/** The Settings dialog: nav on the left, one pane on the right. */
export function Settings() {
  const overlay = useStore((s) => s.overlay);
  useEscape(overlay?.kind === "settings", () => closeOverlay());
  if (overlay?.kind !== "settings") return null;
  return <Dialog pane={overlay.pane} />;
}

function Dialog({ pane }: { pane: string }) {
  const Pane = PANES[pane] ?? PANES.general;
  return (
    <div
      class="v17st-ov"
      onMouseDown={(event: MouseEvent) => {
        if (event.target === event.currentTarget && !takeDimClose()) closeOverlay();
      }}
    >
      <div class="v17st" role="dialog" aria-label="Settings">
        <Nav pane={pane} />
        <div class="v17st-main">
          <span class="v17st-x" title="Close (Esc)" onClick={() => closeOverlay()}>
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" width="14" height="14">
              <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
            </svg>
          </span>
          <div class="v17st-scroll">
            <section class="v17st-pane" data-g={pane}>
              <Pane />
            </section>
          </div>
          <div class="v17st-foot">Changes are saved as you make them. Claude Code files are backed up before each save.</div>
        </div>
      </div>
    </div>
  );
}
