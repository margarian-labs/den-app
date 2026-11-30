import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { listFiles } from "../ipc";
import { lastPart } from "./chips";

const dirOf = (path: string): string => {
  const at = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return at <= 0 ? "" : path.slice(0, at);
};

const absolute = (cwd: string, relative: string): string =>
  `${cwd.replace(/[\\/]+$/, "")}\\${relative.replace(/[/\\]+/g, "\\")}`;

function PickFileIcon() {
  return (
    <svg class="v17n-ico" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 2.5h5l3 3v8H4z" />
      <path d="M9 2.5v3h3" />
    </svg>
  );
}

/** The + Add picker: a search box over the session folder's files, above the tray. */
export function TrayPicker({
  cwd,
  onPick,
  onClose,
}: {
  cwd: string;
  onPick: (path: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [at, setAt] = useState(0);
  const [bottom, setBottom] = useState(48);
  const input = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const tray = document.querySelector(".den-centre .v17ft-tray");
    setBottom((tray instanceof HTMLElement ? tray.offsetHeight : 40) + 8);
    input.current?.focus();
  }, []);

  useEffect(() => {
    let live = true;
    void listFiles(cwd, query)
      .then((found) => {
        if (!live) return;
        setFiles(found);
        setAt(0);
      })
      .catch(() => {
        if (live) setFiles([]);
      });
    return () => {
      live = false;
    };
  }, [cwd, query]);

  useEffect(() => {
    const down = (event: MouseEvent): void => {
      if (!(event.target instanceof Element) || event.target.closest(".den-tray-pick, .den-tray-add")) return;
      onClose();
    };
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [onClose]);

  const pick = (relative: string): void => {
    onClose();
    onPick(absolute(cwd, relative));
  };

  const move = (step: number): void => setAt((was) => Math.max(0, Math.min(files.length - 1, was + step)));

  return (
    <div class="ix-pop den-tray-pick" style={{ right: "12px", bottom: bottom + "px" }}>
      <div class="v17-pick">
        <div class="v17-pick-search">
          <span>{"\u26B2"}</span>
          <input
            ref={input}
            class="v17tl-in"
            type="text"
            placeholder="Find a file"
            spellcheck={false}
            autocomplete="off"
            aria-label="Find a file"
            value={query}
            onInput={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                move(1);
                return;
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                move(-1);
                return;
              }
              if (event.key === "Enter") {
                event.preventDefault();
                const relative = files[at];
                if (relative !== undefined) pick(relative);
                return;
              }
              if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              }
            }}
          />
        </div>
        <div class="den-tray-pick-list">
          {files.map((relative, i) => (
            <div
              key={relative}
              class={"v17-pick-row" + (i === at ? " v17-pick-row-on" : "")}
              title={relative}
              onMouseEnter={() => setAt(i)}
              onClick={() => pick(relative)}
            >
              <PickFileIcon />
              <span class="v17-pick-name">{lastPart(relative)}</span>
              <span class="v17-pick-path">{dirOf(relative)}</span>
            </div>
          ))}
          {files.length === 0 && <div class="den-tray-pick-none">No files match</div>}
        </div>
      </div>
    </div>
  );
}
