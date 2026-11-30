import { createPortal } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { chooseClaude, findClaude, openLink } from "../ipc";
import { setState } from "../state/store";
import { useFillDen, useHost } from "./host";
import { pressKey } from "./press";

const INSTALL_URL = "https://docs.anthropic.com/en/docs/claude-code/overview";

/** Claude Code is not installed: Anthropic's installer, or a path to claude.exe. Esc closes it for this run. */
export function InstallLayer({ onDismiss }: { onDismiss: () => void }) {
  const app = useHost(".v17-app");
  const [choosing, setChoosing] = useState(false);
  const [path, setPath] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  useFillDen(body);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onDismiss();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onDismiss]);

  useEffect(() => {
    const timer = setInterval(() => {
      void findClaude()
        .then((found) => {
          if (found !== null) setState({ claude: found });
        })
        .catch(() => undefined);
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  const choose = (): void => {
    const target = path.trim();
    if (busy || target === "") return;
    setBusy(true);
    void chooseClaude(target)
      .then(() => setError(null))
      .catch((rejection: unknown) => setError(rejection instanceof Error ? rejection.message : String(rejection)))
      .finally(() => setBusy(false));
  };

  if (app === null) return null;
  return createPortal(
    <div class="wfs-layer den-firststart-install">
      <div class="v17lg-body" ref={body}>
        <span data-den="96" data-den-mood="idle" />
        <div class="v17lg-h">Claude Code is not installed</div>
        <div class="v17lg-sub">Den runs the real Claude Code. Install it with Anthropic's own installer, then Den finds it by itself.</div>
        {choosing ? (
          <div class="v17lg-btns">
            <input
              type="text"
              class="v17sl-in den-firststart-path"
              placeholder="Full path of claude.exe"
              aria-label="Full path of claude.exe"
              spellcheck={false}
              autocomplete="off"
              value={path}
              disabled={busy}
              onInput={(event) => setPath(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  choose();
                }
              }}
            />
            <span class="v17lg-btn-p" role="button" tabindex={0} onClick={choose} onKeyDown={(event) => pressKey(event, choose)}>
              Use it
            </span>
          </div>
        ) : (
          <div class="v17lg-btns">
            <span class="v17lg-btn-p" role="button" tabindex={0} onClick={() => void openLink(null, INSTALL_URL)} onKeyDown={(event) => pressKey(event, () => void openLink(null, INSTALL_URL))}>
              Install Claude Code
            </span>
            <span class="v17lg-btn" role="button" tabindex={0} onClick={() => setChoosing(true)} onKeyDown={(event) => pressKey(event, () => setChoosing(true))}>
              I have it, choose claude.exe
            </span>
          </div>
        )}
        {error !== null && <div class="wfs-note">{error}</div>}
        <div class="wfs-note">Den never installs anything without your click.</div>
      </div>
    </div>,
    app,
  );
}
