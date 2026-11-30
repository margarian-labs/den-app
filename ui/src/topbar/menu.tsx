import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { DenMark, moodOf } from "../brand/den";
import type { SessionState, TerminalId } from "../ipc";
import { closeTab, selectTab } from "../state/actions";
import { rowOfTerminal, setState, useStore } from "../state/store";

const TAG_CLASS: Record<string, string> = { gen: "v17d-gen", nwd: "v17d-nwd", hlx: "v17d-hlx", ldg: "v17d-ldg" };

const STATE_WORDS: Record<SessionState, string> = {
  starting: "starting",
  idle: "idle",
  working: "working",
  needsYou: "needs you",
  done: "done",
  error: "error",
  ended: "ended",
  asleep: "asleep",
};

function EndX({ name, onEnd }: { name: string; onEnd: () => void }) {
  return (
    <span
      class="ix-tm-x"
      role="button"
      aria-label={"End " + name}
      title="End session"
      onClick={(event) => {
        event.stopPropagation();
        onEnd();
      }}
    >
      <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
        <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
      </svg>
    </span>
  );
}

/** The "N more" chip and its menu: the hidden tabs, needs-you first, All sessions last. */
export function MoreChip({ hidden }: { hidden: TerminalId[] }) {
  const s = useStore((state) => state);
  const [open, setOpen] = useState(false);
  const [flip, setFlip] = useState(false);
  const chip = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const needs = hidden.filter((id) => rowOfTerminal(id, s)?.state === "needsYou");
  const ordered = needs.concat(hidden.filter((id) => !needs.includes(id)));

  useEffect(() => {
    if (hidden.length === 0) setOpen(false);
  }, [hidden.length]);

  useLayoutEffect(() => {
    const menu = pop.current;
    if (!open || !menu) return;
    setFlip(menu.getBoundingClientRect().right > window.innerWidth);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onDown = (event: PointerEvent) => {
      if (!chip.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  if (hidden.length === 0) return null;
  const more = needs.length === 1 ? ", one needs you" : needs.length > 1 ? ", " + needs.length + " need you" : "";

  return (
    <span class="v17t-more" ref={chip} title={hidden.length + " more sessions" + more} onClick={() => setOpen((was) => !was)}>
      {needs.length > 0 && <span class="ix-tm-dot" aria-hidden="true" />}
      {hidden.length} more ▾
      {open && (
        <div id="ix-tmore" ref={pop} class={"ix-pop den-topbar-pop" + (flip ? " den-topbar-pop-flip" : "")} onClick={(event) => event.stopPropagation()}>
          <div class="v17n-menu">
            {ordered.map((id, i) => {
              const row = rowOfTerminal(id, s);
              const workspace = row && s.workspaces.find((w) => w.id === row.workspace);
              const name = row?.name ?? "New session";
              const title = [name, workspace?.name, row ? STATE_WORDS[row.state] : undefined].filter(Boolean).join(" - ");
              return (
                <div
                  key={id}
                  class={"v17n-mrow" + (i === 0 ? " v17n-mrow-on" : "")}
                  title={title}
                  onClick={() => {
                    selectTab(id);
                    setOpen(false);
                  }}
                >
                  <DenMark size={16} mood={row ? moodOf(row.state) : ""} />
                  <span class="ix-tm-n">{name}</span>
                  {workspace && <span class={"v17d-tag " + (TAG_CLASS[workspace.short.toLowerCase()] ?? "")} style={TAG_CLASS[workspace.short.toLowerCase()] || !workspace.color ? undefined : { color: workspace.color, borderColor: workspace.color }}>{workspace.short}</span>}
                  <EndX name={name} onEnd={() => void closeTab(id)} />
                </div>
              );
            })}
            <div class="ix-tm-div" />
            <div
              class="v17n-mrow ix-tm-all"
              onClick={() => {
                setState({ overlay: { kind: "sessionList" } });
                setOpen(false);
              }}
            >
              <span>All sessions</span>
              <span class="v17n-kbd">Ctrl+Shift+K</span>
            </div>
          </div>
        </div>
      )}
    </span>
  );
}
