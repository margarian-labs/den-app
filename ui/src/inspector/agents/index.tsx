import { useEffect, useState } from "preact/hooks";
import type { AgentRow, JobInfo } from "../../ipc";
import { rowOfTerminal, setState, useStore } from "../../state/store";
import { AgentsEmpty, SubAgentsBlock, TasksBlock, TeammatesBlock } from "./sections";
import "./agents.css";

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

interface Split {
  subagents: AgentRow[];
  teammates: AgentRow[];
  shells: AgentRow[];
  jobs: JobInfo[];
}

function split(inspector: { agents: AgentRow[]; jobs: JobInfo[] }): Split {
  return {
    subagents: inspector.agents.filter((agent) => agent.kind === "subagent"),
    teammates: inspector.agents.filter((agent) => agent.kind === "teammate"),
    shells: inspector.agents.filter((agent) => agent.kind === "shell"),
    jobs: inspector.jobs,
  };
}

function anyRunning(parts: Split): boolean {
  return [...parts.subagents, ...parts.teammates, ...parts.shells].some((agent) => agent.state === "running") || parts.jobs.some((job) => job.running);
}

/** The Agents tab: sub-agents, teammates and the session's background tasks. */
export function AgentsTab() {
  const s = useStore((state) => state);
  const row = s.selected === null ? undefined : rowOfTerminal(s.selected, s);
  const id = row?.claudeSessionId ?? null;
  const inspector = id === null ? undefined : s.inspectors[id];
  const parts = inspector ? split(inspector) : null;
  const now = useNow(parts !== null && anyRunning(parts));

  if (id === null || !inspector || parts === null) return null;

  const open = (target: string, element: HTMLElement): void => {
    setState({ overlay: { kind: "agent", claudeSessionId: id, agentId: target, y: element.getBoundingClientRect().top } });
  };
  const picked = s.overlay?.kind === "agent" && s.overlay.claudeSessionId === id ? s.overlay.agentId : null;
  const noAgents = parts.subagents.length === 0 && parts.teammates.length === 0;

  return (
    <>
      {parts.subagents.length > 0 && <SubAgentsBlock agents={parts.subagents} now={now} selected={picked} open={open} />}
      {parts.teammates.length > 0 && <TeammatesBlock agents={parts.teammates} now={now} selected={picked} open={open} />}
      {noAgents && <AgentsEmpty />}
      {(parts.shells.length > 0 || parts.jobs.length > 0) && (
        <TasksBlock shells={parts.shells} jobs={parts.jobs} now={now} selected={picked} open={open} />
      )}
    </>
  );
}
