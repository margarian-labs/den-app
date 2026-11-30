import type { BtwRow } from "../../ipc";

const pad = (n: number): string => String(n).padStart(2, "0");

/** The answer time as the mockup writes it: 13:47. */
export function answeredTime(at: number): string {
  const d = new Date(at);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A question whose answer has not come back yet: the purple dot and "Thinking...". */
export function ThinkingRow(props: { question: string }) {
  return (
    <div class="v17s-sr v17i-think">
      <span class="v17d-dot v17i-d-adv" />
      <div class="v17s-sr-m">
        <div class="v17s-l1">
          <span class="v17s-nm">{props.question}</span>
        </div>
        <div class="v17s-l2">
          <span class="v17s-st">Thinking...</span>
        </div>
      </div>
    </div>
  );
}

interface RowProps {
  row: BtwRow;
  selected: boolean;
  onSelect: () => void;
  onSend: () => void;
  onCopy: () => void;
  onDelete: () => void;
}

/** One side question; an answered row can be selected, and then its actions sit under it. */
export function Row(props: RowProps) {
  const { row } = props;
  const answer = row.answer;
  if (answer === null) return <ThinkingRow question={row.question} />;
  return (
    <>
      <div
        class={"v17s-sr" + (props.selected ? " v17s-on" : "")}
        title={`${row.question} - answered ${answeredTime(row.at)}`}
        onClick={props.onSelect}
      >
        <span class="v17d-dot v17d-st-done" />
        <div class="v17s-sr-m">
          <div class="v17s-l1">
            <span class="v17s-nm">{row.question}</span>
            <span class="v17s-tm">{answeredTime(row.at)}</span>
          </div>
          <div class="v17s-l2 v17i-ans">
            <span>{answer}</span>
          </div>
        </div>
      </div>
      {props.selected && (
        <div class="v17i-acts">
          <button type="button" class="v17s-lk v17i-ab v17i-ab-send" title="Send this answer to the session" onClick={props.onSend}>
            &#8618; Send to session
          </button>
          <button type="button" class="v17s-lk v17i-ab v17i-ab-copy" onClick={props.onCopy}>
            Copy
          </button>
          <button type="button" class="v17s-lk v17i-ab v17i-ab-del" onClick={props.onDelete}>
            Delete
          </button>
        </div>
      )}
    </>
  );
}
