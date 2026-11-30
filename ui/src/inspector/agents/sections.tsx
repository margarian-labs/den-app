import type { ComponentChildren, JSX } from "preact";
import type { AgentRow, JobInfo } from "../../ipc";
import { AgentRowView, JobRowView, ShellRowView, type Open } from "./rows";

const CHEV = (
  <svg
    class="v17s-chev"
    viewBox="0 0 14 14"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M3.5 5.2 7 8.8l3.5-3.6" />
  </svg>
);

interface SectionProps {
  colour: string;
  title: string;
  name: string;
  right: JSX.Element | null;
  sub?: string | null;
  children: ComponentChildren;
}

function Section({ colour, title, name, right, sub, children }: SectionProps) {
  return (
    <section class="v17s-ws" style={{ "--wc": colour }}>
      <div class="v17s-whd" title={title}>
        {CHEV}
        <span class="v17s-wn">{name}</span>
        {right}
      </div>
      {sub !== null && sub !== undefined && <div class="v17i-sub">{sub}</div>}
      <div class="v17s-rows">{children}</div>
    </section>
  );
}

/** The mockup's empty Agents block: no agents and no jobs in this session. */
export function AgentsEmpty() {
  return (
    <section class="v17s-ws" style={{ "--wc": "#4EBA65" }}>
      <div class="v17s-whd" title="Agents - none running">
        {CHEV}
        <span class="v17s-wn">Agents</span>
        <span class="v17s-cnt">0</span>
      </div>
      <div class="v17i-sub">No agents running in this session</div>
    </section>
  );
}

export function SubAgentsBlock({
  agents,
  now,
  selected,
  open,
}: {
  agents: AgentRow[];
  now: number;
  selected: string | null;
  open: Open;
}) {
  const running = agents.filter((agent) => agent.state === "running").length;
  const title = "Sub-agents - " + agents.length + (running > 0 ? ", " + running + " running" : "");
  return (
    <Section
      colour="#4EBA65"
      title={title}
      name="Sub-agents"
      right={
        running > 0 ? (
          <span class="v17s-act" title={running + " running"}>
            <i />
            {running}
          </span>
        ) : null
      }
    >
      {agents.map((agent) => (
        <AgentRowView key={agent.id} agent={agent} now={now} selected={selected === agent.id} open={open} />
      ))}
    </Section>
  );
}

export function TeammatesBlock({
  agents,
  now,
  selected,
  open,
}: {
  agents: AgentRow[];
  now: number;
  selected: string | null;
  open: Open;
}) {
  return (
    <Section colour="#B1B9F9" title={"Teammates - " + agents.length} name="Teammates" right={<span class="v17s-cnt">{agents.length}</span>}>
      {agents.map((agent) => (
        <AgentRowView key={agent.id} agent={agent} now={now} selected={selected === agent.id} open={open} />
      ))}
    </Section>
  );
}

export function TasksBlock({
  shells,
  jobs,
  now,
  selected,
  open,
}: {
  shells: AgentRow[];
  jobs: JobInfo[];
  now: number;
  selected: string | null;
  open: Open;
}) {
  const runningRows = shells.filter((agent) => agent.state === "running").length + jobs.filter((job) => job.running).length;
  const title =
    "Background tasks - " + (runningRows > 0 ? runningRows + " running" : "none running") + " (shell and MCP tasks are not counted as agents)";
  return (
    <Section colour="#8a8a8a" title={title} name="Background tasks" right={<span class="v17s-cnt">{runningRows}</span>}>
      {shells.map((agent) => (
        <ShellRowView key={agent.id} agent={agent} now={now} selected={selected === agent.id} open={open} />
      ))}
      {jobs.map((job) => (
        <JobRowView key={job.id} job={job} now={now} selected={selected === "job:" + job.id} open={open} />
      ))}
    </Section>
  );
}
