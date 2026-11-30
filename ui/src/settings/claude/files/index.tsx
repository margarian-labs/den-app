import { useState } from "preact/hooks";
import type { CcFile, ClaudeConfig } from "../../../ipc";
import { openPath } from "../../../ipc";
import { PaneHead, SubHead } from "../../kit";
import { displayPath, useClaudeConfig } from "../config";
import { ErrNote, FileRow } from "./bits";
import "./files.css";

/** Settings > Files: where Claude Code keeps its settings, and their health. */
export function FilesPane() {
  const data = useClaudeConfig();
  const config = data.config;
  const files = config === null ? [] : config.files.filter((file) => file.scope !== "memory");
  return (
    <>
      <PaneHead title="Files" desc="Where Claude Code keeps its settings, and its health." />
      <SubHead title="Settings files" />
      {config !== null &&
        files.map((file) => <Row key={file.scope + ":" + file.path} file={file} config={config} />)}
      {config !== null && files.length === 0 && <div class="v17st-note">Den found no Claude Code files for this account.</div>}
      <div class="v17st-note">Den's sessions get the app's status line and hooks through --settings; your own hooks keep working.</div>
      {data.error !== null && <ErrNote>{data.error}</ErrNote>}
    </>
  );
}

const NAMES: Record<string, string> = {
  managed: "Managed settings",
  user: "User settings",
  project: "Project settings",
  local: "Local settings",
  state: "State file",
  keybindings: "Keybindings",
};

function Row({ file, config }: { file: CcFile; config: ClaudeConfig }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <FileRow
        name={NAMES[file.scope] ?? file.scope}
        chips={scopeChip(file.scope)}
        path={displayPath(config, file.path)}
        error={file.error}
        exists={file.exists}
        onOpen={() => void openPath(file.path).catch((failure: unknown) => setError(String(failure)))}
      />
      {error !== null && <ErrNote>{error}</ErrNote>}
    </>
  );
}

function scopeChip(scope: string): string {
  if (scope === "user") return "User";
  if (scope === "project") return "Project";
  if (scope === "local") return "Local";
  if (scope === "managed") return "Managed";
  if (scope === "state") return "State";
  if (scope === "keybindings") return "User";
  return scope;
}
