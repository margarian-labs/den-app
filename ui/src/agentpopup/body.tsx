import type { AgentRow, JobInfo } from "../ipc";
import { agentLine, tokenText } from "./target";

/** The `.v17ap-term` content: one line for an agent; a job's command and its output. */
export function Body(props: { agent: AgentRow | null; job: JobInfo | null; output: string | null }) {
  if (props.agent) {
    const line = agentLine(props.agent);
    return (
      <>
        {line !== null && (
          <div class={"v17ap-l" + line.cls}>
            {"\u25cf "}
            {line.text}
          </div>
        )}
        {props.agent.tokens !== null && (
          <div class="v17ap-r">
            {"\u23bf "}
            {`${tokenText(props.agent.tokens)} tokens`}
          </div>
        )}
      </>
    );
  }
  return (
    <>
      {props.job && (
        <span class="v17ap-p">
          {"> "}
          {props.job.command}
        </span>
      )}
      {props.output !== null && <pre class="den-agentpopup-out">{props.output}</pre>}
    </>
  );
}
