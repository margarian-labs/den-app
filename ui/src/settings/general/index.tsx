import { saveSettings } from "../../state/actions";
import { useStore } from "../../state/store";
import { NumberField, PaneHead, Row, Seg, SubHead, Toggle } from "../kit";

type Patch = Parameters<typeof saveSettings>[0];

/** Settings > General: how the app starts, closes and updates. */
export function GeneralPane() {
  const s = useStore((state) => state.settings);
  if (s === null) return null;
  const save = (patch: Patch): void => void saveSettings(patch);
  return (
    <>
      <PaneHead title="General" desc="How the app starts, closes and updates." />
      <Row label="Start with Windows" desc="Open the app when you sign in to Windows.">
        <Toggle on={s.startWithWindows} onChange={(on) => save({ startWithWindows: on })} label="Start with Windows" />
      </Row>
      <Row
        label="Put idle sessions to sleep"
        desc="After this long with nothing happening. Never while a session waits for a usage limit, runs /loop or /goal, has background tasks or an unsent prompt, or has remote control turned on by hand."
      >
        <NumberField value={s.sleepMinutes} min={5} max={1440} unit="min" onChange={(v) => save({ sleepMinutes: v })} />
      </Row>
      <Row
        label="Den may type into sessions"
        desc="A click such as Compact or Attach file types its text into that session. Den never types on a timer. Off: the click copies the text for you to paste."
      >
        <Toggle on={s.typing} onChange={(on) => save({ typing: on })} label="Den may type into sessions" />
      </Row>
      <Row label="The window close button" desc="Keep the app in the tray so running sessions go on, or quit and end them.">
        <Seg
          options={[
            { id: "tray", label: "Keep in tray" },
            { id: "quit", label: "Quit" },
          ]}
          value={s.closeToTray ? "tray" : "quit"}
          onChange={(id) => save({ closeToTray: id === "tray" })}
        />
      </Row>
      <SubHead title="Updates" />
      <Row label="Check for updates automatically">
        <Toggle on={s.updateCheck} onChange={(on) => save({ updateCheck: on })} label="Check for updates automatically" />
      </Row>
    </>
  );
}
