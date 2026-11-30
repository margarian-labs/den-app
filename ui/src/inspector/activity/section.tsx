import { useState } from "preact/hooks";
import type { ActivityRow } from "../../ipc";
import { Chevron } from "./chev";
import { ActivityRowView } from "./row";

const FIRST = 4;
const STEP = 4;

/** The Activity block: newest first, Show more adds the mockup's 4, Show all shows every row. */
export function ActivitySection({ rows }: { rows: ActivityRow[] }) {
  const [shown, setShown] = useState(FIRST);
  const [folded, setFolded] = useState(false);
  const ordered = [...rows].sort((a, b) => b.at - a.at);
  const visible = Math.min(shown, ordered.length);
  const expanded = visible > FIRST;
  const all = visible >= ordered.length;
  return (
    <section class={"v17s-ws den-activity-ws" + (folded ? " v17s-folded" : "")}>
      <div class="v17s-whd" title={"Activity - last " + visible} onClick={() => setFolded((was) => !was)}>
        <Chevron />
        <span class="v17s-wn">Activity</span>
        <span class="v17s-cnt">last {visible}</span>
      </div>
      <div class="v17s-rows">
        {ordered.slice(0, visible).map((row) => (
          <ActivityRowView key={row.id} row={row} />
        ))}
      </div>
      {ordered.length > FIRST && (
        <div class="v17s-more">
          <button
            type="button"
            class={"v17s-lk" + (all ? " v17s-lk-off" : "")}
            onClick={() => setShown((count) => Math.min(ordered.length, count + STEP))}
          >
            Show more
          </button>
          <span class="v17s-sep">·</span>
          <button type="button" class="v17s-lk" onClick={() => setShown(expanded ? FIRST : ordered.length)}>
            {expanded ? "Show less" : "Show all"}
          </button>
        </div>
      )}
    </section>
  );
}
