import type { TargetedMouseEvent } from "preact";
import { useRef } from "preact/hooks";
import { DenMark, moodOf } from "../brand/den";
import type { Mood } from "../brand/den";
import type { SessionState, TerminalId } from "../ipc";
import { closeTab, selectTab } from "../state/actions";
import { rowOfTerminal, useStore } from "../state/store";
import { MoreChip } from "./menu";
import { useTabOverflow } from "./overflow";

const STATE_WORDS: Record<SessionState, string> = {
  starting: "starting",
  idle: "idle",
  working: "working",
  needsYou: "needs you",
  done: "done",
  error: "error",
  ended: "ended",
  asleep: "asleep",
};

const MOOD_WORDS: Record<Mood, string> = {
  "": "Idle",
  working: "Working",
  needs: "Needs you",
  done: "Done",
  error: "Error",
  sleep: "Asleep",
};

function tabTitle(name: string, workspace: string | undefined, state: string): string {
  return [name, workspace, state].filter((part) => part !== undefined && part !== "").join(" - ");
}

function CloseX({ id }: { id: TerminalId }) {
  return (
    <span
      class="v17t-x"
      title="End session (it stays in the sidebar; double click resumes it)"
      onClick={(event) => {
        event.stopPropagation();
        void closeTab(id);
      }}
    >
      <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
        <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
      </svg>
    </span>
  );
}

/** The strip of session tabs and the "N more" chip; `tabs` holds terminal ids in store order. */
export function SessionTabs() {
  const s = useStore((state) => state);
  const strip = useRef<HTMLDivElement>(null);
  const hidden = useTabOverflow(strip, s.tabs, s.selected);
  return (
    <>
      <div class="v17t-tabs" ref={strip}>
        {s.tabs.map((id) => {
          const row = rowOfTerminal(id, s);
          const name = row?.name ?? "New session";
          const mood: Mood = row ? moodOf(row.state) : "";
          const title = row ? tabTitle(name, s.workspaces.find((w) => w.id === row.workspace)?.name, STATE_WORDS[row.state]) : name;
          return (
            <span
              key={id}
              class={"v17t-tab" + (s.selected === id ? " v17t-on" : "") + (row?.state === "needsYou" ? " v17t-need" : "")}
              title={title}
              onClick={() => selectTab(id)}
              onAuxClick={(event: TargetedMouseEvent<HTMLElement>) => {
                if (event.button === 1) void closeTab(id);
              }}
            >
              <span class="v17t-den" role="img" aria-label={MOOD_WORDS[mood]} title={MOOD_WORDS[mood]}>
                <DenMark size={16} mood={mood} />
              </span>
              <span class="v17t-name">{name}</span>
              <CloseX id={id} />
            </span>
          );
        })}
      </div>
      <MoreChip hidden={hidden} />
    </>
  );
}
