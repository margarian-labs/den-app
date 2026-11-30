import { useEffect, useRef, useState } from "preact/hooks";
import { closeOverlay } from "../state/actions";
import { useStore } from "../state/store";
import "./agentpopup.css";
import { Body } from "./body";
import { Foot } from "./foot";
import { Head } from "./head";
import { useAgentPopupQuery, useJobOutput } from "./log";
import { usePlacement } from "./place";
import { agentDot, agentWord, findTarget, jobDot, jobWord, kindLabel } from "./target";

const QUERY = new URLSearchParams(location.search).get("agentpopup");

/** The header's time text: `running 1m`, or `done 4m` / `stopped 2m`. */
function timeText(word: string, started: number, ended: number): string {
  const seconds = Math.max(0, Math.round((ended - started) / 1000));
  if (seconds < 60) return `${word} ${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${word} ${minutes}m`;
  return `${word} ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** One agent's read-only pop-up next to the inspector, and a job's log. */
export function AgentPopup() {
  useAgentPopupQuery(QUERY);
  const overlay = useStore((s) => s.overlay);
  const inspector = useStore((s) => (s.overlay?.kind === "agent" ? s.inspectors[s.overlay.claudeSessionId] : undefined));
  const root = useRef<HTMLDivElement>(null);
  const term = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => Date.now());

  const target = overlay?.kind === "agent" ? findTarget(inspector, overlay.agentId) : null;
  const agent = target?.kind === "agent" ? target.agent : null;
  const job = target?.kind === "job" ? target.job : null;
  const running = agent !== null ? agent.state === "running" : job !== null && job.running;
  const output = useJobOutput(job?.id ?? null, running);
  const pos = usePlacement(root, target !== null, overlay?.kind === "agent" ? overlay.y : 0);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  useEffect(() => {
    if (term.current) term.current.scrollTop = term.current.scrollHeight;
  }, [output, target, pos]);

  useEffect(() => {
    if (!target) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") closeOverlay();
    };
    const onDown = (event: Event): void => {
      const node = event.target;
      if (!(node instanceof Element)) return;
      if (root.current?.contains(node)) return;
      if (node.closest('.v17-insp [data-pane="agents"] .v17s-sr')) return;
      closeOverlay();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [target]);

  const view =
    agent !== null
      ? {
          dot: agentDot(agent.state),
          name: agent.name,
          chip: agent.model,
          started: agent.started,
          ended: running ? now : (agent.ended ?? now),
          word: agentWord(agent.state),
          sub: agent.now ?? kindLabel(agent.kind),
        }
      : job !== null
        ? {
            dot: jobDot(job),
            name: job.command,
            chip: "shell",
            started: job.started,
            ended: running ? now : (job.ended ?? now),
            word: jobWord(job),
            sub: kindLabel("shell"),
          }
        : null;
  if (!view) return null;

  return (
    <div
      id="ix-agent"
      class="ix-pop den-agentpopup-pop"
      ref={root}
      style={pos ? { left: pos.left + "px", top: pos.top + "px" } : { visibility: "hidden" }}
    >
      <div class="v17ap" role="dialog" aria-label="Agent transcript">
        <Head
          dot={view.dot}
          name={view.name}
          chip={view.chip}
          elapsed={timeText(view.word, view.started, view.ended)}
          running={running}
          onClose={closeOverlay}
        />
        <div class="v17ap-sub">{view.sub}</div>
        <div class="v17ap-term" ref={term}>
          <Body agent={agent} job={job} output={output} />
        </div>
        <Foot running={running} stop={job?.running ? job.id : null} copy={job !== null ? (output ?? "") : (agent?.now ?? "")} />
      </div>
    </div>
  );
}
