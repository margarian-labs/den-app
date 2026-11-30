import type { AgentRow, Inspector, JobInfo } from "../ipc";

export type Target = { kind: "agent"; agent: AgentRow } | { kind: "job"; job: JobInfo };

/** The agent or job the overlay names, from the session's inspector; null when it is not there. */
export function findTarget(inspector: Inspector | undefined, agentId: string): Target | null {
  if (!inspector) return null;
  if (agentId.startsWith("job:")) {
    const id = Number(agentId.slice(4));
    const job = inspector.jobs.find((item) => item.id === id);
    return job ? { kind: "job", job } : null;
  }
  const agent = inspector.agents.find((item) => item.id === agentId);
  return agent ? { kind: "agent", agent } : null;
}

export function agentDot(state: string): string {
  if (state === "running") return "v17d-st-work";
  if (state === "done") return "v17d-st-done";
  return "v17d-st-err";
}

export function jobDot(job: JobInfo): string {
  if (job.running) return "v17d-st-work";
  return job.exitCode === 0 ? "v17d-st-done" : "v17d-st-err";
}

export function jobWord(job: JobInfo): string {
  if (job.running) return "running";
  return job.exitCode === 0 ? "done" : "stopped";
}

export function agentWord(state: string): string {
  if (state === "running") return "running";
  if (state === "done") return "done";
  return "stopped";
}

/** The one transcript line of an agent: its now text, or how it ended; null when the data has none. */
export function agentLine(agent: AgentRow): { text: string; cls: string } | null {
  if (agent.state === "running") return agent.now === null ? null : { text: agent.now, cls: "" };
  if (agent.state === "done") return { text: "Finished", cls: "" };
  return { text: "Stopped with an error", cls: " v17ap-err" };
}

export function kindLabel(kind: string): string {
  if (kind === "subagent") return "Sub-agent";
  if (kind === "teammate") return "Teammate";
  if (kind === "shell") return "Background shell";
  return kind;
}

export function tokenText(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(value);
}
