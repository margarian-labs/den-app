import { saveSettings } from "../../state/actions";
import { useStore } from "../../state/store";
import { PaneHead, Row, Select, Toggle } from "../kit";
import { MODEL_OPTIONS, PERMISSION_OPTIONS, picked, shown } from "./options";
import "./newsess.css";

type Patch = Parameters<typeof saveSettings>[0];

/** Settings > New sessions: what a new session starts with. */
export function NewSessionsPane() {
  const s = useStore((state) => state.settings);
  if (s === null) return null;
  const save = (patch: Patch): void => void saveSettings(patch);
  const ns = s.newSessions;
  return (
    <>
      <PaneHead title="New sessions" desc="What a new session starts with. Running sessions keep theirs." />
      <Row label="Model" desc="What a new session starts with; switch any time from the status bar.">
        <Select options={MODEL_OPTIONS} value={shown(ns.model)} onChange={(id) => save({ newSessions: { model: picked(id) } })} />
      </Row>
      <Row label="Permission mode" desc="What a new session starts with. Default leaves Claude Code's own mode.">
        <Select
          options={PERMISSION_OPTIONS}
          value={shown(ns.permissionMode)}
          onChange={(id) => save({ newSessions: { permissionMode: picked(id) } })}
        />
      </Row>
      <Row
        label="Show worktree options"
        desc="Shows the worktree chip on the start page and in the status bar, and the worktree action in the session list. Off by default."
      >
        <Toggle on={ns.worktreeOptions} onChange={(on) => save({ newSessions: { worktreeOptions: on } })} label="Show worktree options" />
      </Row>
      <Row
        label="Task list tools"
        desc="The task tools change how Claude plans, and the Plan block needs them. Den turns them on in its own sessions only."
      >
        <Toggle on={ns.taskTools} onChange={(on) => save({ newSessions: { taskTools: on } })} label="Task list tools" />
      </Row>
    </>
  );
}
