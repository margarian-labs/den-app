import { NumberField, PaneHead, Select, Toggle } from "../../kit";
import { chipsFor, overrideNote, useClaudeConfig, winnerOf } from "../config";
import type { ClaudeConfigData } from "../config";
import { CcRow, ErrNote, useSave } from "./bits";
import "./context.css";

const AUTO_MIN = 100_000;
const AUTO_MAX = 1_000_000;
const DAYS_MIN = 1;
const DAYS_MAX = 365;

/** Settings > Context: how Claude Code keeps long conversations going. */
export function ContextPane() {
  const data = useClaudeConfig();
  const config = data.config;
  if (config === null) {
    return (
      <>
        <PaneHead title="Context" desc="How Claude Code keeps long conversations going." />
        {data.error !== null && <ErrNote>{data.error}</ErrNote>}
      </>
    );
  }
  return (
    <>
      <PaneHead title="Context" desc="How Claude Code keeps long conversations going." />
      <NumberRow
        data={data}
        keyName="autoCompactWindow"
        text="Auto-compact window"
        desc="100,000 to 1,000,000. Sets autoCompactWindow in Claude Code's settings."
        min={AUTO_MIN}
        max={AUTO_MAX}
        unit="tokens"
      />
      <BoolRow
        data={data}
        keyName="idleCompaction"
        text="Idle compaction"
        desc="Compacts a long conversation you stepped away from. Sets idleCompaction in Claude Code's settings."
      />
      <BoolRow
        data={data}
        keyName="autoContinueAtUsageLimit"
        text="Auto-continue after a usage limit"
        desc="Waits for the reset, then continues. Sets autoContinueAtUsageLimit."
      />
      <OutputStyle data={data} />
      <SubagentModel data={data} />
      <NumberRow
        data={data}
        keyName="cleanupPeriodDays"
        text="Transcript retention"
        desc="Older transcripts are deleted. Sets cleanupPeriodDays in Claude Code's settings."
        min={DAYS_MIN}
        max={DAYS_MAX}
        unit="days"
      />
      {data.error !== null && <ErrNote>{data.error}</ErrNote>}
    </>
  );
}

/** A row whose value is a whole number; a missing entry is left out. */
function NumberRow({
  data,
  keyName,
  text,
  desc,
  min,
  max,
  unit,
}: {
  data: ClaudeConfigData;
  keyName: string;
  text: string;
  desc: string;
  min: number;
  max: number;
  unit: string;
}) {
  const save = useSave(data.write);
  const config = data.config;
  if (config === null) return null;
  const winner = winnerOf(config, keyName);
  if (typeof winner?.value !== "number") return null;
  return (
    <CcRow text={text} chips={chipsFor(keyName)} desc={desc} note={overrideNote(config, keyName)} backup={save.backup}>
      <NumberField value={winner.value} min={min} max={max} unit={unit} onChange={(next) => save.save(keyName, next)} />
    </CcRow>
  );
}

/** A row whose value is on or off; a missing entry is left out. */
function BoolRow({ data, keyName, text, desc }: { data: ClaudeConfigData; keyName: string; text: string; desc?: string }) {
  const save = useSave(data.write);
  const config = data.config;
  if (config === null) return null;
  const winner = winnerOf(config, keyName);
  if (typeof winner?.value !== "boolean") return null;
  return (
    <CcRow text={text} chips={chipsFor(keyName)} desc={desc} note={overrideNote(config, keyName)} backup={save.backup}>
      <Toggle on={winner.value} onChange={(on) => save.save(keyName, on)} label={text} />
    </CcRow>
  );
}

/** How Claude writes its answers: the built-in styles plus the folders' own. */
function OutputStyle({ data }: { data: ClaudeConfigData }) {
  const save = useSave(data.write);
  const config = data.config;
  if (config === null) return null;
  const winner = winnerOf(config, "outputStyle");
  const value = typeof winner?.value === "string" ? winner.value : "";
  const names: string[] = [];
  for (const folder of config.folders) {
    if (folder.kind !== "outputStyles") continue;
    for (const name of folder.names) if (!names.includes(name)) names.push(name);
  }
  const options = [
    { id: "", label: "Default" },
    { id: "Explanatory", label: "Explanatory" },
    { id: "Learning", label: "Learning" },
    ...names.map((name) => ({ id: name, label: name })),
  ];
  return (
    <CcRow text="Output style" chips={chipsFor("outputStyle")} desc="How Claude writes its answers. Sets outputStyle in Claude Code's settings." note={overrideNote(config, "outputStyle")} backup={save.backup}>
      <Select options={options} value={value} onChange={(id) => save.save("outputStyle", id === "" ? null : id)} />
    </CcRow>
  );
}

const SUBAGENT_KEY = "env.CLAUDE_CODE_SUBAGENT_MODEL";

/** The model Claude's helpers use (`env.CLAUDE_CODE_SUBAGENT_MODEL`). */
function SubagentModel({ data }: { data: ClaudeConfigData }) {
  const save = useSave(data.write);
  const config = data.config;
  if (config === null) return null;
  const winner = winnerOf(config, SUBAGENT_KEY);
  const value = typeof winner?.value === "string" ? winner.value : "";
  const options = [
    { id: "", label: "Default" },
    { id: "opus", label: "opus" },
    { id: "sonnet", label: "sonnet" },
    { id: "haiku", label: "haiku" },
  ];
  return (
    <CcRow
      text="Sub-agent model"
      chips={chipsFor(SUBAGENT_KEY)}
      desc="The model Claude's helpers use. Sets env.CLAUDE_CODE_SUBAGENT_MODEL."
      note={overrideNote(config, SUBAGENT_KEY)}
      backup={save.backup}
    >
      <Select options={options} value={value} onChange={(id) => save.save(SUBAGENT_KEY, id === "" ? null : id)} />
    </CcRow>
  );
}
