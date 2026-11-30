import type { ActivityRow } from "../../ipc";
import { agoShort } from "./time";

const LOOK: Record<string, string> = {
  allowed: "need",
  tool: "work",
  edit: "past",
  prompt: "past",
  turn: "past",
  error: "err",
};

export function actLook(kind: string): string {
  return LOOK[kind] ?? "past";
}

function tooltip(row: ActivityRow, time: string): string {
  const age = time === "now" ? "now" : time + " ago";
  return (row.detail === null ? row.title : row.title + " " + row.detail) + " - " + age;
}

/** One Activity row, as the mockup draws it: dot, title, time, detail on line 2. */
export function ActivityRowView({ row }: { row: ActivityRow }) {
  const look = actLook(row.kind);
  const time = agoShort(row.at);
  return (
    <div class={"v17s-sr v17s-sr-" + look + " ix-actx"} title={tooltip(row, time)}>
      <span class={"v17d-dot v17d-st-" + look} />
      <div class="v17s-sr-m">
        <div class="v17s-l1">
          <span class="v17s-nm">{row.title}</span>
          <span class="v17s-tm">{time}</span>
        </div>
        {row.detail !== null && (
          <div class="v17s-l2">
            <span class="v17s-st">{row.detail}</span>
          </div>
        )}
      </div>
    </div>
  );
}
