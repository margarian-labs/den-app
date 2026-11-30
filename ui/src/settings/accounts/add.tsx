import { useState } from "preact/hooks";
import { addAccount } from "../../ipc";
import { setState } from "../../state/store";
import { Btn } from "./bits";

/** The Add account row and the small form behind it: name and config folder. */
export function AddAccount() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = (): void => {
    setOpen(false);
    setName("");
    setFolder("");
    setError(null);
    setBusy(false);
  };

  const add = (): void => {
    const wanted = name.trim();
    const configDir = folder.trim();
    if (wanted === "" || configDir === "" || busy) return;
    setBusy(true);
    addAccount(wanted, configDir)
      .then((accounts) => {
        setState({ accounts });
        close();
      })
      .catch((failure: unknown) => {
        setError(String(failure));
        setBusy(false);
      });
  };

  if (!open) {
    return (
      <div class="v17st-row v17st-row-btn">
        <Btn onClick={() => setOpen(true)}>Add account</Btn>
        <span class="v17st-desc">A second Claude login with its own config folder; then sign in from its card</span>
      </div>
    );
  }
  return (
    <div class="den-accounts-form">
      <div class="den-accounts-frow">
        <span class="den-accounts-flab">Name</span>
        <input
          class="den-accounts-in"
          type="text"
          value={name}
          placeholder="Work"
          aria-label="Account name"
          spellcheck={false}
          autocomplete="off"
          onInput={(event) => setName(event.currentTarget.value)}
          onKeyDown={(event: KeyboardEvent) => {
            if (event.key === "Enter") add();
          }}
        />
      </div>
      <div class="den-accounts-frow">
        <span class="den-accounts-flab">Config folder</span>
        <input
          class="den-accounts-in"
          type="text"
          value={folder}
          placeholder="C:\Users\you\.claude-work"
          aria-label="Config folder"
          spellcheck={false}
          autocomplete="off"
          onInput={(event) => setFolder(event.currentTarget.value)}
          onKeyDown={(event: KeyboardEvent) => {
            if (event.key === "Enter") add();
          }}
        />
      </div>
      <div class="v17st-desc">
        The folder gets its own <span class="v17sc-key">CLAUDE_CONFIG_DIR</span>, so this account stays signed in on its own.
      </div>
      {error !== null && <p class="den-accounts-err">{error}</p>}
      <div class="den-accounts-acts">
        <Btn onClick={close}>Cancel</Btn>
        <Btn primary onClick={add}>
          Add
        </Btn>
      </div>
    </div>
  );
}
