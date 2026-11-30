import { useEffect, useRef, useState } from "preact/hooks";
import type { WorkspaceInfo } from "../ipc";
import { startSession } from "../state/actions";
import { useStore } from "../state/store";
import "./start.css";
import { WorktreeChip } from "./worktree";

type Menu = "ws" | "folder" | null;

interface DenApi {
  fill(scope?: Element): void;
}

/** Den.fill looks for slots below the scope; the start page mounts after the page's first fill, so it fills from a parent ref. */
function useFillDen(ref: { current: HTMLElement | null }): void {
  useEffect(() => {
    const den = (window as unknown as { Den?: DenApi }).Den;
    if (ref.current && den) den.fill(ref.current);
  });
}

const lastPart = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

function holds(folder: string, cwd: string): boolean {
  const base = folder.replace(/[\\/]+$/, "").toLowerCase();
  const low = cwd.toLowerCase();
  return low === base || low.startsWith(base + "\\") || low.startsWith(base + "/");
}

function defaultWorkspace(workspaces: WorkspaceInfo[], cwd: string): WorkspaceInfo | undefined {
  return workspaces.find((w) => w.folders.some((folder) => holds(folder, cwd))) ?? workspaces.find((w) => w.id === "general") ?? workspaces[0];
}

const tagClass = (w: WorkspaceInfo): string => "v17d-tag v17d-" + w.short.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");

function BranchIcon() {
  return (
    <svg class="v17n-ico" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="4.5" cy="3.5" r="1.7" />
      <circle cx="4.5" cy="12.5" r="1.7" />
      <circle cx="11.5" cy="5.5" r="1.7" />
      <path d="M4.5 5.2v5.6M11.5 7.2c0 2.6-2.4 3.2-5.3 4.1" />
    </svg>
  );
}

function EmptyDen({ onStart }: { onStart: () => void }) {
  const body = useRef<HTMLDivElement>(null);
  useFillDen(body);
  return (
    <div class="v17lg-body" ref={body} role="region" aria-label="No sessions">
      <span data-den="112" data-den-mood="sleep" />
      <div class="v17lg-h">No sessions running</div>
      <div class="v17lg-sub">Start a new one, or pick up where you left off.</div>
      <div class="v17lg-btns">
        <span class="v17lg-btn-p" role="button" tabindex={0} onClick={onStart}>
          New session <span class="v17lg-k">Ctrl+Shift+T</span>
        </span>
      </div>
    </div>
  );
}

export function StartPage() {
  const sessions = useStore((s) => s.sessions);
  const workspaces = useStore((s) => s.workspaces);
  const cwd = useStore((s) => s.cwd);
  const error = useStore((s) => s.error);
  const [opened, setOpened] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [pickedWs, setPickedWs] = useState<string | null>(null);
  const [pickedFolder, setPickedFolder] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu>(null);
  const [worktree, setWorktree] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useFillDen(page);

  const noSessions = Object.keys(sessions).length === 0;
  const onlyGeneral = !workspaces.some((w) => w.id !== "general");
  const empty = noSessions && onlyGeneral && !opened;

  useEffect(() => {
    if (!menu) return;
    const close = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest(".den-start-menuwrap")) setMenu(null);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", key);
    };
  }, [menu]);

  useEffect(() => {
    if (!empty) box.current?.focus();
  }, [empty]);

  if (empty) return <EmptyDen onStart={() => setOpened(true)} />;

  const workspace = workspaces.find((w) => w.id === pickedWs) ?? defaultWorkspace(workspaces, cwd);
  const folders = workspace?.folders ?? [];
  const folder = (pickedFolder && folders.includes(pickedFolder) ? pickedFolder : folders[0]) ?? cwd;

  const start = () => {
    if (busy || !folder) return;
    setBusy(true);
    void startSession(folder, prompt.trim() || null, worktree ? "" : null).then((ok) => {
      setBusy(false);
      if (ok) setPrompt("");
    });
  };

  const pick = (change: () => void) => {
    change();
    setMenu(null);
    box.current?.focus();
  };

  return (
    <div class="v17n-frame v17sl-inwin den-start-frame">
      <div class="v17n-page" ref={page}>
        <div class="v17n-wrap">
        <span class="v17n-den" data-den="64" />
        <div class="v17n-title">
          <span>New session in</span>
          {workspace && (
            <span class="den-start-menuwrap">
              <span class="v17n-chip v17n-wschip" title="Workspace" onClick={() => setMenu(menu === "ws" ? null : "ws")}>
                <span class={tagClass(workspace)}>{workspace.short}</span>
                <span class="v17n-ws-name">{workspace.name}</span>
                <span class="v17n-caret">{"\u25BE"}</span>
              </span>
              {menu === "ws" && (
                <div class="den-start-pop">
                  <div class="v17-pick">
                    {workspaces.map((w) => (
                      <div
                        key={w.id}
                        class={"v17-pick-row" + (w.id === workspace.id ? " v17-pick-row-on" : "")}
                        onClick={() =>
                          pick(() => {
                            setPickedWs(w.id);
                            setPickedFolder(null);
                          })
                        }
                      >
                        <span class={tagClass(w)}>{w.short}</span>
                        <span class="v17-pick-name">{w.name}</span>
                        {w.folders[0] && (
                          <span class="v17-pick-path" title={w.folders[0]}>
                            {w.folders[0]}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </span>
          )}
        </div>
        <div class="v17n-chips">
          {folder && (
            <span class="den-start-menuwrap">
              <span class="v17n-chip" title="Repo or folder the session runs in" onClick={() => setMenu(menu === "folder" ? null : "folder")}>
                <BranchIcon />
                <span class="v17n-v">{lastPart(folder)}</span>
                <span class="v17n-caret">{"\u25BE"}</span>
              </span>
              {menu === "folder" && folders.length > 0 && (
                <div class="den-start-pop">
                  <div class="v17n-menu">
                    {folders.map((f) => (
                      <div key={f} class={"v17n-mrow" + (f === folder ? " v17n-mrow-on" : "")} title={f} onClick={() => pick(() => setPickedFolder(f))}>
                        <BranchIcon />
                        <span>{lastPart(f)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </span>
          )}
          <WorktreeChip on={worktree} onToggle={() => setWorktree(!worktree)} />
        </div>
        <div class="v17n-box">
          <textarea
            ref={box}
            class="v17n-ta"
            rows={3}
            placeholder="What should Claude do?"
            value={prompt}
            disabled={busy}
            onInput={(e) => setPrompt(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                start();
              }
            }}
          />
          <span class="v17n-start" role="button" tabindex={0} onClick={start}>
            Start <span>{"\u21B5"}</span>
          </span>
        </div>
        {error && <div class="den-start-error">{error}</div>}
        <div class="v17n-hint">
          <span class="v17n-kbd">Enter</span> start · <span class="v17n-kbd">Shift+Enter</span> new line
        </div>
        </div>
      </div>
    </div>
  );
}
