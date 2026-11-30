import type { AgentRow, JobInfo } from "../../ipc";
import { stopJob } from "../../ipc";
import { durationText, modelClass, tokenText } from "./time";

export type Open = (target: string, row: HTMLElement) => void;

interface Look {
  cls: string;
  dot: string;
  word: string;
}

function agentLook(state: string): Look {
  if (state === "running") return { cls: "v17s-sr-work", dot: "v17d-st-work", word: "running" };
  if (state === "done") return { cls: "v17s-sr-done", dot: "v17d-st-done", word: "done" };
  return { cls: "v17s-sr-err", dot: "v17d-st-err", word: "error" };
}

function modelChip(model: string) {
  return <span class={"v17i-mod" + modelClass(model)}>{model}</span>;
}

/** One sub-agent or teammate: state dot, name, model chip, now text, running time and tokens. */
export function AgentRowView({
  agent,
  now,
  selected,
  open,
}: {
  agent: AgentRow;
  now: number;
  selected: boolean;
  open: Open;
}) {
  const look = agentLook(agent.state);
  const running = agent.state === "running";
  const time = durationText(agent.started, agent.ended, now);
  const tokens = agent.tokens === null ? null : tokenText(agent.tokens);
  const title = [agent.name, agent.model, look.word + " " + time, tokens === null ? null : tokens + " tokens"]
    .filter((part): part is string => part !== null)
    .join(" - ");
  return (
    <div
      class={"v17s-sr " + look.cls + (selected ? " v17s-on" : "")}
      title={title}
      onClick={(event) => open(agent.id, event.currentTarget)}
    >
      <span class={"v17d-dot " + look.dot} />
      <div class="v17s-sr-m">
        <div class="v17s-l1">
          <span class="v17s-nm">{agent.name}</span>
          {running && agent.model !== null && modelChip(agent.model)}
          <span class="v17s-tm">{running ? time : look.word + " " + time + (tokens === null ? "" : " \u00b7 " + tokens)}</span>
        </div>
        {running && (agent.now !== null || tokens !== null) && (
          <div class="v17s-l2">
            {agent.now !== null && <span class="v17s-st">{"now: " + agent.now}</span>}
            {tokens !== null && <span class="v17s-mb">{tokens}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

/** One shell agent of a session: name, the shell chip, its now text and its running time. */
export function ShellRowView({
  agent,
  now,
  selected,
  open,
}: {
  agent: AgentRow;
  now: number;
  selected: boolean;
  open: Open;
}) {
  const look = agentLook(agent.state);
  const running = agent.state === "running";
  const time = durationText(agent.started, agent.ended, now);
  return (
    <div
      class={"v17s-sr " + look.cls + (selected ? " v17s-on" : "")}
      title={agent.name + " - shell - " + look.word + " " + time}
      onClick={(event) => open(agent.id, event.currentTarget)}
    >
      <span class={"v17d-dot " + look.dot} />
      <div class="v17s-sr-m">
        <div class="v17s-l1">
          <span class="v17s-nm">{agent.name}</span>
          <span class="v17i-mod">shell</span>
          <span class="v17s-tm">{running ? time : look.word + " " + time}</span>
        </div>
        {running && agent.now !== null && (
          <div class="v17s-l2">
            <span class="v17s-st">{agent.now}</span>
          </div>
        )}
      </div>
    </div>
  );
}

/** One job Den runs for the session: its command, running or exit code, running time and a Stop control. */
export function JobRowView({
  job,
  now,
  selected,
  open,
}: {
  job: JobInfo;
  now: number;
  selected: boolean;
  open: Open;
}) {
  const look = job.running ? agentLook("running") : job.exitCode === 0 ? agentLook("done") : agentLook("error");
  const time = durationText(job.started, job.ended, now);
  const exit = job.running || job.exitCode === null ? null : "exit " + job.exitCode;
  const title =
    job.command + " - shell - " + look.word + " " + time + (exit === null ? "" : " - " + exit);
  return (
    <div
      class={"v17s-sr " + look.cls + (selected ? " v17s-on" : "")}
      title={title}
      onClick={(event) => open("job:" + job.id, event.currentTarget)}
    >
      <span class={"v17d-dot " + look.dot} />
      <div class="v17s-sr-m">
        <div class="v17s-l1">
          <span class="v17s-nm">{job.command}</span>
          <span class="v17i-mod">shell</span>
          <span class="v17s-tm">{time}</span>
        </div>
        {exit !== null && (
          <div class="v17s-l2">
            <span class="v17s-st">{exit}</span>
          </div>
        )}
      </div>
      {job.running && (
        <button
          type="button"
          class="v17ap-btn v17ap-stop den-agents-stopper"
          title="Stop task"
          onClick={(event) => {
            event.stopPropagation();
            void stopJob(job.id).catch(() => undefined);
          }}
        >
          Stop task
        </button>
      )}
    </div>
  );
}
