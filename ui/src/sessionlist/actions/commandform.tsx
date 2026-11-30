import { useRef } from "preact/hooks";
import { FormShell, useFocusFirst } from "./form";
import { FolderIcon } from "./icons";

interface CommandFormProps {
  error: string | null;
  onEscape: () => void;
  onSubmit: (command: string) => void;
  /** `<workspace name>\<last part of cwd>`, like the status bar builds it. */
  folder: string;
  /** The full path of the session's cwd, the chip's title. */
  title: string;
}

export function CommandForm({ error, onEscape, onSubmit, folder, title }: CommandFormProps) {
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
      <div class="v17sl-lab">Command</div>
      <input ref={box} type="text" class="v17sl-in v17sl-mono" spellcheck={false} autocomplete="off" aria-label="Command" placeholder="npm run test:watch" />
      <div class="v17sl-frow v17sl-runs">
        <span class="v17sl-lab v17sl-lab0">Runs in</span>
        <span class="v17n-chip v17sl-chip-s" title={title}>
          <FolderIcon />
          <span class="v17n-v">{folder}</span>
        </span>
      </div>
    </FormShell>
  );
}
