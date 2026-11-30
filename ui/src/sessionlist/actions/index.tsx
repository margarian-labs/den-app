import { createPortal } from "preact";
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import type { TypedAction } from "../../ipc";
import { actSession, startJob } from "../../ipc";
import { rowOfTerminal, useStore } from "../../state/store";
import { Toast, useToast } from "../../statusbar/ctx/toast";
import { CommandForm } from "./commandform";
import { GoalForm, LoopForm } from "./form";
import { matching, type ActionRow } from "./model";
import { ActionItem } from "./row";
import "./actions.css";

const lastPart = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

interface SessionActionsProps {
  query: string;
  onDone: () => void;
}

/** The Actions group of the session list: rows while typing, a small form under the picked one. Portalled into the panel's body. */
export function SessionActions({ query, onDone }: SessionActionsProps) {
  const session = useStore((s) => (s.selected === null ? undefined : rowOfTerminal(s.selected, s)));
  const workspaces = useStore((s) => s.workspaces);
  const [body, setBody] = useState<HTMLElement | null>(null);
  const [openName, setOpenName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  useLayoutEffect(() => {
    setBody(document.querySelector<HTMLElement>(".den-sessionlist-pop .v17tl-body"));
  }, []);

  useEffect(() => {
    setOpenName(null);
    setError(null);
  }, [query]);

  const rows = matching(query);
  if (body === null || session === undefined || session.terminal === null || rows.length === 0) return null;

  const folder = `${workspaces.find((w) => w.id === session.workspace)?.name ?? session.workspace}\\${lastPart(session.cwd)}`;

  const submit = (action: TypedAction): void => {
    if (session.terminal === null) return;
    void actSession(session.terminal, action)
      .then((result) => {
        if (result.kind === "copied") {
          void navigator.clipboard.writeText(result.text).catch(() => undefined);
          toast.show(`Copied "${result.text}". Paste it with Ctrl+V.`, 5000);
          return;
        }
        onDone();
      })
      .catch((rejection: unknown) => {
        const text = rejection instanceof Error ? rejection.message : String(rejection);
        setError(text);
        toast.show(text, 5000);
      });
  };

  const runCommand = (command: string): void => {
    void startJob(session.claudeSessionId, command)
      .then(() => onDone())
      .catch((rejection: unknown) => setError(String(rejection)));
  };

  const closeForm = (): void => {
    setOpenName(null);
    setError(null);
    document.querySelector<HTMLInputElement>(".den-sessionlist-pop .v17tl-in")?.focus();
  };

  const open = (row: ActionRow): void => {
    if (row.form === null) return;
    setOpenName(row.name);
    setError(null);
  };

  const formOf = (row: ActionRow) => {
    if (row.form === "goal") {
      return <GoalForm error={error} onEscape={closeForm} onSubmit={(condition) => submit({ kind: "goal", condition })} />;
    }
    if (row.form === "loop") {
      return (
        <LoopForm error={error} onEscape={closeForm} onSubmit={(every, prompt) => submit({ kind: "loop", every, prompt })} />
      );
    }
    if (row.form === "command") {
      return <CommandForm error={error} onEscape={closeForm} onSubmit={runCommand} folder={folder} title={session.cwd} />;
    }
    return null;
  };

  return (
    <>
      {createPortal(
        <div class="v17tl-sec v17tl-acts">
          <div class="v17tl-h">
            <span>Actions</span>
          </div>
          {rows.map((row) =>
            row.name === openName ? (
              <div class="v17sl-exp" key={row.name}>
                <ActionItem row={row} query={query} selected />
                {formOf(row)}
              </div>
            ) : (
              <ActionItem
                key={row.name}
                row={row}
                query={query}
                selected={false}
                onClick={row.form !== null ? () => open(row) : undefined}
              />
            ),
          )}
        </div>,
        body,
      )}
      <ToastLayer text={toast.text} />
    </>
  );
}

/** The mockup's toast sits at the top of .v17-body; the session list is too narrow for its own. */
function ToastLayer({ text }: { text: string | null }) {
  const layer = document.querySelector(".v17-body");
  if (text === null || !(layer instanceof HTMLElement)) return null;
  return createPortal(<Toast text={text} />, layer);
}
