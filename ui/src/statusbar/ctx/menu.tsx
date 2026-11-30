import { useState } from "preact/hooks";
import type { SessionInfo } from "../../ipc";
import { CompactIcon, FreshIcon, NewIcon } from "./icons";

/** Same formatting the status bar uses for the context chip. */
function tokenText(value: number, exact: boolean): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1000) return exact ? `${(value / 1000).toFixed(1)}k` : `${Math.floor(value / 1000)}k`;
  return String(value);
}

interface ContextPopProps {
  row: SessionInfo;
  onCompact: (focus: string | null) => void;
  onNew: () => void;
  onContinue: () => void;
  onClose: () => void;
}

/** The pop-up body: the mockup's #ix-ctx markup, with the data this session has. */
export function ContextPop(props: ContextPopProps) {
  const { row } = props;
  const [focus, setFocus] = useState("");
  const running = row.terminal !== null;
  const tokens = row.status?.contextTokens ?? null;
  const limit = row.status?.contextLimit ?? null;
  const pct = tokens !== null && limit !== null && limit > 0 ? Math.round((tokens / limit) * 100) : null;
  const fileMb = row.transcriptBytes === null ? null : (row.transcriptBytes / 1_000_000).toFixed(1);
  const off = running ? "" : " den-ctx-off";

  const onActivate = (send: () => void) => (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (!running) return;
    send();
  };

  const focusCompact = (): void => {
    if (!running) return;
    props.onCompact(focus.trim() || null);
    setFocus("");
  };

  return (
    <div class="v17c-menu v17ch-ctx v17sb-ctx">
      <div class="v17c-mh v17ch-mh2">
        <div class="v17ch-mh2-r">
          <b>{pct === null ? "Context" : `Context ${pct}%`}</b>
          {tokens !== null && limit !== null && <span>{`${tokenText(tokens, true)} of ${tokenText(limit, true)}`}</span>}
        </div>
        {fileMb !== null && <div class="v17ch-mh2-m">{`Session file ${fileMb} MB`}</div>}
        <span
          class={"v17d-btn v17ch-cmp ix-ctx-cmp" + off}
          role="button"
          tabindex="0"
          title="Compact now: runs /compact in this session; Claude summarizes the conversation to free context"
          onClick={() => {
            if (running) props.onCompact(null);
          }}
          onKeyDown={onActivate(() => props.onCompact(null))}
        >
          <CompactIcon />
          Compact
        </span>
      </div>
      <div class={"v17sb-focus" + off}>
        <input
          type="text"
          class="v17sb-field ix-ctx-focus"
          placeholder="Focus (optional), e.g. keep the CSV schema"
          spellcheck={false}
          autocomplete="off"
          aria-label="Focus for Compact"
          value={focus}
          onInput={(event) => setFocus(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              focusCompact();
            } else if (event.key === "Escape") {
              props.onClose();
            }
          }}
        />
        <span
          class={"v17d-btn v17sb-fbtn ix-ctx-fcmp" + off}
          role="button"
          title="Compact with this focus: runs /compact with your words"
          onClick={focusCompact}
        >
          Compact
        </span>
      </div>
      <div class="v17c-mi ix-ctx-cf" onClick={props.onContinue}>
        <span class="v17sb-tr">
          <span class="v17m-tile v17m-b">
            <FreshIcon />
          </span>
          <span class="v17sb-tl">
            Continue fresh<span class="v17ch-sub">New session; a sub-agent brings the handoff</span>
          </span>
        </span>
        <span class="v17c-k">Ctrl+F</span>
      </div>
      <div class={"v17c-mi ix-ctx-new" + off} onClick={() => {
        if (running) props.onNew();
      }}>
        <span class="v17sb-tr">
          <span class="v17m-tile v17m-n">
            <NewIcon />
          </span>
          <span class="v17sb-tl">
            New conversation<span class="v17ch-sub">Starts empty in this tab. This conversation stays in its chain.</span>
          </span>
        </span>
      </div>
    </div>
  );
}
