import { useState } from "preact/hooks";
import type { ComponentChild } from "preact";
import type { CcFile, ClaudeConfig } from "../../../ipc";
import { openPath } from "../../../ipc";
import { PaneHead, SubHead, Toggle } from "../../kit";
import { chipsFor, displayPath, memoryScope, overrideNote, useClaudeConfig, winnerOf } from "../config";
import { CcRow, ErrNote } from "./bits";
import "./memory.css";

/** Settings > Memory: what Claude reads before it starts, and what it learns. */
export function MemoryPane() {
  const data = useClaudeConfig();
  const config = data.config;
  const files = config === null ? [] : config.files.filter((file) => file.scope === "memory");
  return (
    <>
      <PaneHead title="Memory" desc="What Claude reads before it starts, and what it learns." />
      <SubHead title="Instruction files" />
      {config !== null && files.map((file) => <FileRow key={file.path} file={file} chips={memoryScope(config, file.path)} config={config} />)}
      {config !== null && files.length === 0 && <div class="v17st-note">Den found no memory files for this session's folder.</div>}
      <AutoMemory data={data} />
      {data.error !== null && <ErrNote>{data.error}</ErrNote>}
    </>
  );
}

const folder = (path: string): string => path.slice(0, Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")));

/** AGENTS.md loads only when the folder has no CLAUDE.md; say so when that holds. */
function loadsInstead(config: ClaudeConfig, file: CcFile): boolean {
  if (!file.exists || !/AGENTS\.md$/i.test(file.path)) return false;
  const dir = folder(file.path).toLowerCase();
  return !config.files.some((other) => other.scope === "memory" && other.exists && other.path !== file.path && /CLAUDE\.md$/i.test(other.path) && folder(other.path).toLowerCase() === dir);
}

function FileRow({ file, chips, config }: { file: CcFile; chips: string; config: ClaudeConfig }) {
  const [error, setError] = useState<string | null>(null);
  const desc: ComponentChild | undefined =
    error !== null ? (
      <span class="den-memory-err">{error}</span>
    ) : file.error !== null ? (
      <span class="den-memory-err">{file.error}</span>
    ) : loadsInstead(config, file) ? (
      "Loads because the folder has no CLAUDE.md."
    ) : undefined;
  return (
    <CcRow text={<span class="v17sc-key" title={file.path}>{displayPath(config, file.path)}</span>} chips={chips} desc={desc}>
      {file.exists ? (
        <span class="v17d-btn v17st-btn" tabindex={0} onClick={() => void openPath(file.path).catch((failure: unknown) => setError(String(failure)))}>
          Open
        </span>
      ) : (
        <span class="v17st-unset">not found</span>
      )}
    </CcRow>
  );
}

function AutoMemory({ data }: { data: ReturnType<typeof useClaudeConfig> }) {
  const [backup, setBackup] = useState<string | null | undefined>(undefined);
  const config = data.config;
  if (config === null) return null;
  const winner = winnerOf(config, "autoMemoryEnabled");
  if (typeof winner?.value !== "boolean") return null;
  return (
    <CcRow
      text="Auto memory"
      chips={chipsFor("autoMemoryEnabled")}
      desc="Claude keeps notes about your projects and reads them next time. Sets autoMemoryEnabled."
      note={overrideNote(config, "autoMemoryEnabled")}
      backup={typeof backup === "string" ? backup : undefined}
    >
      <Toggle on={winner.value} onChange={(on) => void data.write("autoMemoryEnabled", on).then(setBackup)} label="Auto memory" />
    </CcRow>
  );
}
