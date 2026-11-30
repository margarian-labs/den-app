import { saveSettings, setLook } from "../../state/actions";
import { useStore } from "../../state/store";
import { PaneHead, Row, SubHead, Toggle } from "../kit";
import { ADD_ONS } from "./addons";

/** Settings > Terminal: how Claude Code looks inside Den. */
export function TerminalPane() {
  const s = useStore((state) => state.settings);
  const view = useStore((state) => state.look.terminalView) ?? {};
  if (s === null) return null;
  const setView = (id: string, on: boolean): void => setLook({ terminalView: { ...view, [id]: on } });
  return (
    <>
      <PaneHead title="Terminal" desc="How Claude Code looks inside Den. For Den sessions only, from the next session." />
      <Row label="Fullscreen renderer" desc="Applies to new sessions.">
        <Toggle
          on={s.terminal.fullscreen}
          onChange={(on) => void saveSettings({ terminal: { fullscreen: on } })}
          label="Fullscreen renderer"
        />
      </Row>
      <SubHead title="Add-ons" />
      <Row label="Ctrl+G opens Den's box" desc="Applies to new sessions. Off: Ctrl+G opens Claude Code's own editor.">
        <Toggle
          on={s.terminal.ctrlGBox}
          onChange={(on) => void saveSettings({ terminal: { ctrlGBox: on } })}
          label="Ctrl+G opens Den's box"
        />
      </Row>
      {ADD_ONS.map((addOn) => (
        <Row key={addOn.id} label={addOn.label} desc={addOn.desc}>
          <Toggle on={view[addOn.id] !== false} onChange={(on) => setView(addOn.id, on)} label={addOn.label} />
        </Row>
      ))}
    </>
  );
}
