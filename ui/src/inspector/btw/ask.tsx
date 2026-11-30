import { useRef, useState } from "preact/hooks";
import { ArrowIcon } from "./icons";

/** The ask box: Enter or the arrow sends the question and clears the box. */
export function AskBox(props: { disabled: boolean; onAsk: (question: string) => void }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const send = (): void => {
    const question = text.trim();
    if (!question) {
      input.current?.focus();
      return;
    }
    setText("");
    props.onAsk(question);
  };
  return (
    <div class="v17i-ask" title="Ask a side question (Enter)" onClick={() => input.current?.focus()}>
      <input
        ref={input}
        type="text"
        class="v17i-ask-t v17i-ask-in"
        placeholder="Ask a side question... (Enter)"
        aria-label="Ask a side question"
        autocomplete="off"
        spellcheck={false}
        disabled={props.disabled}
        value={text}
        onInput={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            input.current?.blur();
            return;
          }
          if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            send();
          }
        }}
      />
      <span class="v17-ask-send" title="Send (Enter)" onClick={send}>
        <ArrowIcon />
      </span>
    </div>
  );
}
