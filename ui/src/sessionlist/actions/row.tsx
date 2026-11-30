import type { ComponentChild } from "preact";
import type { ActionRow } from "./model";
import { ExportIcon, GoalIcon, LoopIcon, RunIcon } from "./icons";

function iconOf(row: ActionRow): ComponentChild {
  switch (row.form) {
    case "goal":
      return <GoalIcon />;
    case "loop":
      return <LoopIcon />;
    case "command":
      return <RunIcon />;
    case "export":
      return <ExportIcon />;
    default:
      return null;
  }
}

/** The mockup wraps the matched part of a name in `.v17tl-hl` (only while typing). */
function Highlighted({ name, query }: { name: string; query: string }) {
  const q = query.trim().toLowerCase();
  const at = q ? name.toLowerCase().indexOf(q) : -1;
  if (at < 0) return <>{name}</>;
  return (
    <>
      {name.slice(0, at)}
      <mark class="v17tl-hl">{name.slice(at, at + q.length)}</mark>
      {name.slice(at + q.length)}
    </>
  );
}

interface ActionItemProps {
  row: ActionRow;
  query: string;
  selected: boolean;
  onClick?: () => void;
}

/** One action row, as the mockup draws it (`data-k="act"`, the flag icon tile, name, note). */
export function ActionItem({ row, query, selected, onClick }: ActionItemProps) {
  return (
    <div
      class={"v17tl-row" + (selected ? " v17tl-sel" : "")}
      data-k="act"
      data-n={row.name}
      title={row.title}
      onClick={onClick}
    >
      <span class="v17tl-ico v17tl-aico">{iconOf(row)}</span>
      <span class="v17tl-t">
        <span class="v17tl-n" data-t={row.name}>
          <Highlighted name={row.name} query={query} />
        </span>
        {row.note && <span class="v17tl-m">{row.note}</span>}
      </span>
      <span />
    </div>
  );
}
