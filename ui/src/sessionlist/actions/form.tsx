import type { ComponentChild } from "preact";
import { useEffect, useRef } from "preact/hooks";

interface FormShellProps {
  error: string | null;
  onEscape: () => void;
  onSubmit: () => void;
  children: ComponentChild;
}

/** The form box's shared keys, copied from the mockup: Enter submits, Escape refocuses the search box, arrows stay inside. */
export function FormShell({ error, onEscape, onSubmit, children }: FormShellProps) {
  const key = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onEscape();
    } else if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      onSubmit();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.stopPropagation();
    }
  };
  return (
    <div class="v17sl-form" onKeyDown={key}>
      {children}
      {error && <div class="den-actions-error">{error}</div>}
    </div>
  );
}

/** Focuses the first input on open, caret at the end (the mockup's focusForm). */
export function useFocusFirst(box: { current: HTMLInputElement | null }): void {
  useEffect(() => {
    const input = box.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, []);
}

interface FormProps {
  error: string | null;
  onEscape: () => void;
}

export function GoalForm({ error, onEscape, onSubmit }: FormProps & { onSubmit: (condition: string) => void }) {
  const box = useRef<HTMLInputElement>(null);
  useFocusFirst(box);
  const submit = (): void => {
    const input = box.current;
    if (!input) return;
    const value = input.value.trim();
    if (!value) {
      input.focus();
      return;
    }
    onSubmit(value);
  };
  return (
    <FormShell error={error} onEscape={onEscape} onSubmit={submit}>
      <div class="v17sl-lab">Goal</div>
      <input ref={box} type="text" class="v17sl-in" spellcheck={false} autocomplete="off" aria-label="Goal" />
      <div class="v17sl-hint">
        <span class="v17-kbd">Enter</span> sets it
      </div>
    </FormShell>
  );
}

export function LoopForm({ error, onEscape, onSubmit }: FormProps & { onSubmit: (every: string | null, prompt: string) => void }) {
  const every = useRef<HTMLInputElement>(null);
  const prompt = useRef<HTMLInputElement>(null);
  useFocusFirst(every);
  const submit = (): void => {
    const everyBox = every.current;
    const promptBox = prompt.current;
    if (!everyBox || !promptBox) return;
    const text = promptBox.value.trim();
    if (!text) {
      promptBox.focus();
      return;
    }
    const wait = everyBox.value.trim();
    onSubmit(wait === "" ? null : wait, text);
  };
  return (
    <FormShell error={error} onEscape={onEscape} onSubmit={submit}>
      <div class="v17sl-frow">
        <div class="v17sl-fcol v17sl-fcol-s">
          <div class="v17sl-lab">Every</div>
          <input ref={every} type="text" class="v17sl-in" spellcheck={false} autocomplete="off" aria-label="Every" />
        </div>
        <div class="v17sl-fcol v17sl-fcol-g">
          <div class="v17sl-lab">Prompt</div>
          <input ref={prompt} type="text" class="v17sl-in" spellcheck={false} autocomplete="off" aria-label="Prompt" />
        </div>
      </div>
      <div class="v17sl-hint">Every: empty = Claude decides</div>
    </FormShell>
  );
}
