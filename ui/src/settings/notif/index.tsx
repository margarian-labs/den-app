import { saveSettings } from "../../state/actions";
import { useStore } from "../../state/store";
import { PaneHead, Row, Toggle } from "../kit";

/** Settings > Notifications: Windows notifications while the app is in the background. */
export function NotificationsPane() {
  const notify = useStore((state) => state.settings?.notify);
  if (!notify) return null;
  const save = (patch: { needsYou?: boolean; done?: boolean; error?: boolean }): void => void saveSettings({ notify: patch });
  return (
    <>
      <PaneHead title="Notifications" desc="Windows notifications when the app is in the background." />
      <Row label="A session needs you" desc="A permission request or a question.">
        <Toggle on={notify.needsYou} onChange={(on) => save({ needsYou: on })} label="A session needs you" />
      </Row>
      <Row label="A session finished">
        <Toggle on={notify.done} onChange={(on) => save({ done: on })} label="A session finished" />
      </Row>
      <Row label="A session stopped with an error">
        <Toggle on={notify.error} onChange={(on) => save({ error: on })} label="A session stopped with an error" />
      </Row>
    </>
  );
}
