import { useState } from "preact/hooks";
import { useStore } from "../state/store";
import "./firststart.css";
import { HooksBar } from "./hooks";
import { InstallLayer } from "./install";
import { Welcome } from "./welcome";

/** First start: Claude Code not found, and the welcome. Built in slice 9. */
export function FirstStart() {
  const claude = useStore((s) => s.claude);
  const settings = useStore((s) => s.settings);
  const [dismissed, setDismissed] = useState(false);
  if (claude === null) return dismissed ? null : <InstallLayer onDismiss={() => setDismissed(true)} />;
  if (settings !== null && !settings.seen.welcome) return <Welcome claude={claude} />;
  return null;
}

/** The notice when a session runs without Den's hooks. Built in slice 9. */
export function HooksNotice() {
  const blocked = useStore((s) => (s.selected === null ? false : s.hooksBlocked[s.selected] === true));
  const settings = useStore((s) => s.settings);
  if (!blocked || settings === null || settings.seen.hooksNotice) return null;
  return <HooksBar />;
}
