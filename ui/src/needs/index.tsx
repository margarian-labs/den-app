import type { TargetedMouseEvent } from "preact";
import { useRef, useState } from "preact/hooks";
import type { Answer, NeedsRequest, SessionInfo, WorkspaceInfo } from "../ipc";
import { answer, selectTab } from "../state/actions";
import { getState, needsRows, useStore } from "../state/store";
import "./needs.css";

type Click = TargetedMouseEvent<HTMLElement>;
type PermissionRequest = Extract<NeedsRequest, { kind: "permission" }>;

const TAG_CLASS: Record<string, string> = {
  gen: "v17d-gen",
  nwd: "v17d-nwd",
  hlx: "v17d-hlx",
  ldg: "v17d-ldg",
};

/** Runs one answer call at a time and reports when the store's error came from it. */
function useAnswer() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const start = (call: () => Promise<void>): void => {
    if (running.current) return;
    running.current = true;
    const before = getState().error;
    setBusy(true);
    setFailed(false);
    void call().then(() => {
      running.current = false;
      setBusy(false);
      const after = getState().error;
      setFailed(after !== null && after !== before);
    });
  };
  return { busy, failed, start };
}

function WorkspaceTag({ workspace }: { workspace: WorkspaceInfo | undefined }) {
  if (!workspace) return null;
  const tag = TAG_CLASS[workspace.short.toLowerCase()] ?? "";
  const own = tag || !workspace.color ? undefined : { color: workspace.color, borderColor: workspace.color };
  return (
    <span class={`v17d-tag ${tag}`} style={own} title={workspace.name}>
      {workspace.short}
    </span>
  );
}

function PermissionBox({ request }: { request: PermissionRequest }) {
  return (
    <div class="v17s-nu-box den-needs-box" title="The permission request, as in the terminal">
      <span class="v17s-nu-tool">{request.tool}</span>
      {request.command && (
        <>
          {" "}
          <span class="v17s-nu-cmd" title={request.command}>
            {request.command}
          </span>
        </>
      )}
      {request.reason && (
        <>
          <br />
          <span class="v17s-nu-why">{request.reason}</span>
        </>
      )}
    </div>
  );
}

interface NeedCardProps {
  row: SessionInfo;
  workspaces: WorkspaceInfo[];
}

function NeedCard({ row, workspaces }: NeedCardProps) {
  const error = useStore((s) => s.error);
  const [picked, setPicked] = useState<number[]>([]);
  const { busy, failed, start } = useAnswer();
  const terminal = row.terminal;
  if (terminal === null) return null;
  const workspace = workspaces.find((item) => item.id === row.workspace);
  const request = row.request;
  const dis = busy ? " den-needs-dis" : "";

  const openSession = (event: Click): void => {
    event.stopPropagation();
    if (!busy) selectTab(terminal);
  };

  const reply = (event: Click, value: Answer): void => {
    event.stopPropagation();
    start(() => answer(terminal, value));
  };

  const toggle = (event: Click, index: number): void => {
    event.stopPropagation();
    if (busy) return;
    setPicked((current) =>
      current.includes(index) ? current.filter((i) => i !== index) : [...current, index].sort((a, b) => a - b),
    );
  };

  const question = request?.kind === "question" ? request : null;
  const permission = request?.kind === "permission" ? request : null;
  const title = [row.name, workspace?.name, question ? "asks a question" : null, "click to open"]
    .filter((part) => part != null)
    .join(" - ");

  return (
    <div class="v17s-nu-item" title={title} onClick={() => selectTab(terminal)}>
      <div class="v17s-nu-l1">
        <span class="v17d-dot v17d-st-need" />
        {row.name && <span class="v17s-nm">{row.name}</span>}
        <WorkspaceTag workspace={workspace} />
      </div>
      {permission && (
        <>
          <PermissionBox request={permission} />
          <div class="v17s-nu-act">
            <span class={"v17d-btn v17d-primary" + dis} title="Allow this command" onClick={(event) => reply(event, { kind: "allow" })}>
              Allow
            </span>
            <span class={"v17d-btn" + dis} title="Open this session" onClick={openSession}>
              Open
            </span>
          </div>
        </>
      )}
      {question && (
        <>
          <div class="v17s-nu-box" title="The question Claude asks, as in the terminal">
            <span class="v17s-nu-tool">Question</span>{" "}
            <span class="v17s-nu-cmd">{question.question}</span>
            <br />
            <span class="v17s-nu-why">Pick {question.multi ? "any" : "one"}</span>
          </div>
          <div class="v17s-nu-act v17ny-one">
            {question.options.map((option, index) =>
              question.multi ? (
                <span key={index} class={"v17d-btn v17ny-opt-cb" + dis} onClick={(event) => toggle(event, index)}>
                  <i class={picked.includes(index) ? "v17ny-cb v17ny-on" : "v17ny-cb"} />
                  {option}
                </span>
              ) : (
                <span
                  key={index}
                  class={"v17d-btn" + dis}
                  title={`Type ${option} into the session`}
                  onClick={(event) => reply(event, { kind: "options", picked: [index] })}
                >
                  {option}
                </span>
              ),
            )}
            {question.multi && (
              <span
                class={"v17d-btn v17d-primary v17ny-send" + (busy || picked.length === 0 ? " den-needs-dis" : "")}
                title="Type the ticked answers into the session"
                onClick={(event) => {
                  if (picked.length === 0) event.stopPropagation();
                  else reply(event, { kind: "options", picked });
                }}
              >
                Send
              </span>
            )}
          </div>
          <div class="v17ny-lkrow">
            <button type="button" class={"v17s-lk" + dis} title="Open this session" onClick={openSession}>
              Open
            </button>
          </div>
        </>
      )}
      {request === null && (
        <div class="v17s-nu-act v17ny-one">
          <span class={"v17d-btn" + dis} title="Open this session" onClick={openSession}>
            Open
          </span>
        </div>
      )}
      {failed && error && <div class="den-needs-error">{error}</div>}
    </div>
  );
}

export function NeedsCards() {
  const rows = useStore((s) => needsRows(s));
  const workspaces = useStore((s) => s.workspaces);
  if (rows.length === 0) return null;
  const oldestFirst = [...rows].sort((a, b) => a.lastActive - b.lastActive);
  return (
    <section class="v17s-nu" aria-label="Needs you">
      <div class="v17s-hd">
        <span class="v17s-lab">NEEDS YOU</span>
        <span class="v17s-cnt">{rows.length}</span>
      </div>
      {oldestFirst.map((row) => (
        <NeedCard key={row.claudeSessionId} row={row} workspaces={workspaces} />
      ))}
    </section>
  );
}
