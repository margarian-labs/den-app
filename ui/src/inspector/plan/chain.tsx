import { useState } from "preact/hooks";
import type { ChainRef, SessionInfo } from "../../ipc";
import { Chevron, Handoff } from "./icons";
import { relTime } from "./time";

type Look = "err" | "need" | "done" | "work" | "sleep" | "past";

function lookOf(state: SessionInfo["state"]): Look {
  if (state === "error") return "err";
  if (state === "needsYou") return "need";
  if (state === "done") return "done";
  if (state === "working" || state === "starting") return "work";
  if (state === "asleep") return "sleep";
  return "past";
}

/** Every stored part of a chain, oldest first. */
export function chainParts(sessions: Record<string, SessionInfo>, chain: ChainRef): SessionInfo[] {
  const partOf = (row: SessionInfo): number => (row.chain === null ? 0 : row.chain.part);
  return Object.values(sessions)
    .filter((row) => row.chain !== null && row.chain.id === chain.id)
    .sort((a, b) => partOf(a) - partOf(b));
}

function sizeText(bytes: number | null): string | null {
  if (bytes === null) return null;
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

/** One part of the chain; the session on screen is marked "This session", earlier parts "Handed off". */
function PartRow({ part, selected }: { part: SessionInfo; selected: boolean }) {
  const ref = part.chain;
  if (ref === null) return null;
  const name = part.name ?? "Untitled session";
  const look = selected ? lookOf(part.state) : "past";
  const size = sizeText(part.transcriptBytes);
  const handed = part.handoff === null ? undefined : "Ended with a handoff: " + part.handoff.folder;
  const title = name + " - part " + ref.part + " of " + ref.parts + (selected ? " - this session" : "");
  return (
    <div class={"v17s-sr v17ch-i-r v17s-sr-" + look + (selected ? " v17s-on" : " v17ch-i-r-past")} title={title}>
      <span class={"v17d-dot v17d-st-" + look} />
      <div class="v17s-sr-m">
        <div class="v17s-l1">
          <span class="v17ch-i-n">{ref.part}</span>
          <span class="v17s-nm">{name}</span>
          <span class="v17s-tm">{relTime(part.lastActive)}</span>
        </div>
        <div class="v17s-l2">
          <span class="v17s-st" title={selected ? undefined : handed}>
            {selected ? (
              <>
                <span class="v17ch-i-here">This session</span>
                {part.detail === null ? null : " \u00b7 " + part.detail}
              </>
            ) : (
              <>
                <Handoff />
                Handed off
              </>
            )}
          </span>
          {size !== null && <span class="v17s-mb">{size}</span>}
        </div>
      </div>
    </div>
  );
}

/** The chain block at the top of Progress; it starts folded to its header, a click unfolds it. */
export function ChainBlock({ chain, parts, current }: { chain: ChainRef; parts: SessionInfo[]; current: SessionInfo }) {
  const [folded, setFolded] = useState(true);
  const words = chain.parts === 1 ? "1 part" : chain.parts + " parts";
  return (
    <section class={"v17s-ws v17ch-i-ch den-plan-chain" + (folded ? " v17s-folded" : "")}>
      <div class="v17s-whd" title={"Chain - " + words} onClick={() => setFolded(!folded)}>
        <Chevron />
        <span class="v17s-wn">Chain</span>
        <span class="v17s-cnt">{chain.parts}</span>
      </div>
      <div class="v17i-sub">
        <b>{"Part " + chain.part + " of " + chain.parts}</b>
      </div>
      <div class="v17s-rows">
        {parts.map((part) => (
          <PartRow key={part.claudeSessionId} part={part} selected={part.claudeSessionId === current.claudeSessionId} />
        ))}
      </div>
    </section>
  );
}
