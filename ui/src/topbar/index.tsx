import { useEffect } from "preact/hooks";
import { DenMark } from "../brand/den";
import type { Mood } from "../brand/den";
import { openSettings, openStart } from "../state/actions";
import { getState, setState, useStore } from "../state/store";
import { SessionTabs } from "./tabs";
import "./topbar.css";

function ListChevron() {
  return (
    <svg viewBox="0 0 14 14" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3.5 5.2 7 8.8l3.5-3.6" />
    </svg>
  );
}

function Plus() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
      <path d="M8 2.5v11M2.5 8h11" />
    </svg>
  );
}

function appTitle(needs: number): string {
  if (needs === 0) return "Den";
  return needs === 1 ? "Den - 1 session needs you" : `Den - ${needs} sessions need you`;
}

function openList(): void {
  setState({ overlay: getState().overlay?.kind === "sessionList" ? null : { kind: "sessionList" } });
}

/** The window chrome: the Den mark, the session list button, the session tabs and the + button. */
export function TopBar() {
  const s = useStore((state) => state);
  const rows = Object.values(s.sessions);
  const needs = rows.filter((row) => row.state === "needsYou").length;
  const mood: Mood = needs > 0 ? "needs" : rows.some((row) => row.state === "working") ? "working" : "";
  const title = appTitle(needs);

  useEffect(() => {
    document.title = title;
  }, [title]);

  return (
    <div class="v17-top">
      <div class="v17t-left">
        <span class="v17-mark" aria-label="Den" title={title}>
          <DenMark size={21} mood={mood} />
          <span class="v17lg-name">Den</span>
        </span>
      </div>

      <span class="v17t-list" title="Session list: open and recently closed sessions (Ctrl+Shift+K)" onClick={openList}>
        <ListChevron />
      </span>

      <SessionTabs />

      <span class="v17t-new" title="New session (Ctrl+Shift+T)" onClick={openStart}>
        <Plus />
      </span>

      <div class="v17-flex" />

      <span
        class="v17-setbtn"
        role="button"
        tabindex={0}
        title="Settings (Ctrl+,)"
        onClick={() => openSettings()}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openSettings();
          }
        }}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
          <path d="M6.51 3.12L6.92 1.18L9.08 1.18L9.49 3.12L10.39 3.50L12.06 2.42L13.58 3.94L12.50 5.61L12.88 6.51L14.82 6.92L14.82 9.08L12.88 9.49L12.50 10.39L13.58 12.06L12.06 13.58L10.39 12.50L9.49 12.88L9.08 14.82L6.92 14.82L6.51 12.88L5.61 12.50L3.94 13.58L2.42 12.06L3.50 10.39L3.12 9.49L1.18 9.08L1.18 6.92L3.12 6.51L3.50 5.61L2.42 3.94L3.94 2.42L5.61 3.50Z" />
          <circle cx="8" cy="8" r="2.2" />
        </svg>
      </span>
    </div>
  );
}
