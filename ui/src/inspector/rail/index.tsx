import { useEffect, useState } from "preact/hooks";
import { Inspector, agentsRunning, tabOf } from "..";
import { setLook } from "../../state/actions";
import { rowOfTerminal, useStore } from "../../state/store";
import "./rail.css";
import { AgentsIconBlock, BtwIconBlock, ProgressIconBlock, RailTab, agentsTitle, progressTitle } from "./tabs";

/** The folded inspector: a rail with its flyout. A click on a tab floats the full inspector next to the rail. */
export function InspectorRail() {
  const s = useStore((state) => state);
  const [open, setOpen] = useState(false);
  const row = s.selected === null ? undefined : rowOfTerminal(s.selected, s);
  const inspector = row === undefined ? undefined : s.inspectors[row.claudeSessionId];
  const tab = tabOf(s.look.rightTab);
  const running = agentsRunning(inspector);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };
    const onDown = (event: PointerEvent): void => {
      const target = event.target as Element | null;
      if (target?.closest(".den-inspector-rail, .den-inspector-flyout")) return;
      setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  const pick = (name: string): void => {
    if (open && tab === name) {
      setOpen(false);
      return;
    }
    setLook({ rightTab: name });
    setOpen(true);
  };

  const selected = (name: string): boolean => open && tab === name;

  return (
    <>
      <nav class="v17rz-rail v17rz-r den-inspector-rail" aria-label="Inspector (folded)">
        <RailTab name="progress" label="Progress" title={progressTitle(inspector?.plan ?? null)} selected={selected("progress")} onPick={pick}>
          <ProgressIconBlock plan={inspector?.plan ?? null} />
          {row?.state === "needsYou" ? <span class="v17rz-wdot" /> : null}
        </RailTab>
        <RailTab name="agents" label="Agents" title={agentsTitle(running)} selected={selected("agents")} onPick={pick}>
          <AgentsIconBlock running={running} />
        </RailTab>
        <RailTab name="btw" label="BTW" title="BTW - side questions" selected={selected("btw")} onPick={pick}>
          <BtwIconBlock />
        </RailTab>
        <span class="v17rz-flex" />
        <div
          class="v17rz-edge"
          role="separator"
          aria-orientation="vertical"
          aria-label="Right sidebar: drag or press Enter to open"
          tabindex={0}
          title="Drag to open - click the arrow to open"
          onClick={() => setLook({ rightFolded: false })}
        >
          <span class="v17rz-chev" title="Open the sidebar">
            <svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M8.6 3.5 5 7l3.6 3.5" />
            </svg>
          </span>
        </div>
      </nav>
      {open ? <Inspector flyout /> : null}
    </>
  );
}
