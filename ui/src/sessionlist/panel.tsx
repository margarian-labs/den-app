import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";
import { DenMark } from "../brand/den";
import type { SessionInfo, WorkspaceInfo } from "../ipc";
import { Row } from "./row";
import { workspaceOf } from "./rows";
import { FoldChevron, SearchIcon } from "./icons";

interface DenApi {
  fill(scope?: Element): void;
}

/** Den.fill only looks at descendants, so the panel fills its own slots after each render (a new row brings a new slot). */
function useFillDen(ref: RefObject<HTMLDivElement>): void {
  useEffect(() => {
    const den = (window as unknown as { Den?: DenApi }).Den;
    if (ref.current && den) den.fill(ref.current);
  });
}

interface PanelProps {
  root: RefObject<HTMLDivElement>;
  box: RefObject<HTMLInputElement>;
  workspaces: WorkspaceInfo[];
  openList: SessionInfo[];
  closedList: SessionInfo[];
  at: number;
  current: number | null;
  total: number;
  folded: boolean;
  query: string;
  style: Record<string, string> | undefined;
  onQuery: (value: string) => void;
  onFold: () => void;
  onPick: (row: SessionInfo, isOpen: boolean) => () => void;
}

export function Panel(props: PanelProps) {
  const { root, box, workspaces, openList, closedList, at, current, total, folded, query, style } = props;
  useFillDen(root);
  return (
    <div class="den-sessionlist-pop" ref={root} style={style}>
      <div class={"v17tl" + (query.trim() ? " v17tl-typing" : "")}>
        <div class="v17tl-search">
          <SearchIcon />
          <input
            ref={box}
            class="v17tl-in"
            type="text"
            placeholder="Search sessions"
            spellcheck={false}
            autocomplete="off"
            aria-label="Search sessions"
            value={query}
            onInput={(event) => props.onQuery(event.currentTarget.value)}
          />
          <span class="v17-kbd">Ctrl+Shift+K</span>
        </div>
        <div class="v17tl-body">
          {openList.length > 0 && (
            <div class="v17tl-sec v17tl-open">
              <div class="v17tl-h">
                <span>Open sessions</span>
              </div>
              {openList.map((row, index) => (
                <Row
                  key={row.claudeSessionId}
                  row={row}
                  workspace={workspaceOf(workspaces, row.workspace)}
                  current={row.terminal === current}
                  selected={index === at}
                  onPick={props.onPick(row, true)}
                />
              ))}
            </div>
          )}
          {closedList.length > 0 && (
            <div class={"v17tl-sec v17tl-closed" + (folded ? " v17tl-folded" : "")}>
              <div class="v17tl-h">
                <span>Recently closed</span>
                <span class="v17tl-fold" title="Fold" onClick={props.onFold}>
                  <FoldChevron />
                </span>
              </div>
              {closedList.map((row, index) => (
                <Row
                  key={row.claudeSessionId}
                  row={row}
                  workspace={workspaceOf(workspaces, row.workspace)}
                  current={false}
                  selected={openList.length + index === at}
                  onPick={props.onPick(row, false)}
                />
              ))}
            </div>
          )}
          {total === 0 && (
            <div class="v17tl-empty">
              <DenMark size={32} mood="" />
              No sessions match
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
