import { useEffect, useState } from "preact/hooks";
import type { AccountInfo, CoreEvent, Inspector, SessionInfo, Settings, Snapshot, TerminalId, WorkspaceInfo } from "../ipc";

export interface Look {
  leftWidth?: number;
  leftFolded?: boolean;
  openWorkspaces?: string[];
  rightWidth?: number;
  rightFolded?: boolean;
  /** "progress", "agents" or "btw". */
  rightTab?: string;
  /** Appearance: "dark", "black", "midnight", "forest", "plum", "light", "paper" or "frost". */
  theme?: string;
  /** The Den colour: "sunset", "honey", "rose", "raspberry", "lilac", "moss", "aqua", "iceblue" or "sand". */
  den?: string;
  /** The theme's accent follows the Den colour. */
  matchDen?: boolean;
  /** UI scale in percent (100, 110, 125, ...). */
  scale?: number;
  termFont?: string;
  termFontSize?: number;
  /** "playful", "calm" or "still": how much the Den moves. */
  personality?: string;
  /** Claude Code's /theme follows the app theme in new sessions. */
  claudeThemeFollows?: boolean;
  /** Status bar items switched off, by id ("branch", "folder", "model", "effort", "mode", "context", "time", "cost"). */
  statusHidden?: string[];
  /** The friendlier terminal's display switches, by id; missing means on. Slice 8 add-ons: "tray",
   *  "previews", "links", "zoom", "find". */
  terminalView?: Record<string, boolean>;
  /** App keys that differ from the defaults, by action id ("newSession", "sessionList", "foldLeft"). */
  keys?: Record<string, string>;
}

export type Overlay =
  | { kind: "sessionList" }
  | { kind: "menu"; claudeSessionId: string; x: number; y: number }
  | { kind: "agent"; claudeSessionId: string; agentId: string; y: number }
  | { kind: "chainCard"; chainId: string; x: number; y: number }
  | { kind: "statusMenu"; menu: "mode" | "context" | "model" | "effort"; x: number; y: number }
  /** pane: the mockup's `data-g` ("general", "accounts", "newsess", "appearance", "terminal", "notif", "shortcuts", "context", "permissions", "memory", "extensions", "files", "about"). */
  | { kind: "settings"; pane: string }
  | null;

export interface AppState {
  sessions: Record<string, SessionInfo>;
  /** By session id; replaced whole by each inspector event. */
  inspectors: Record<string, Inspector>;
  workspaces: WorkspaceInfo[];
  cwd: string;
  rev: number;
  look: Look;
  tabs: TerminalId[];
  /** The tab on screen; null shows the start page. */
  selected: TerminalId | null;
  overlay: Overlay;
  /** The session the start page continues (Continue fresh); null for a plain new session. */
  continueFrom: string | null;
  /** The last error a user action gave, shown by the area that started it. */
  error: string | null;
  /** Den's own options; null until the snapshot arrives. */
  settings: Settings | null;
  accounts: AccountInfo[];
  /** Goes up when a Claude Code settings file changed outside Den: panes read the files again. */
  claudeConfigRev: number;
  /** Files dropped or added for a session's prompt, by session id (the tray's chips). */
  tray: Record<string, TrayFile[]>;
  /** Files are being dragged over the window. */
  dragOver: boolean;
  /** The last drop; `seq` goes up with each, so the tray acts once per drop. */
  dropped: { paths: string[]; seq: number } | null;
  /** Claude Code's prompt open in Den's box (Ctrl+G); null when closed. */
  box: EditRequest | null;
  /** The picture shown large; null when none. */
  picture: { claudeSessionId: string; index: number } | null;
  /** Text size of each terminal in percent (Ctrl and wheel); missing is 100. */
  zoom: Record<number, number>;
  /** The `claude.exe` Den starts; null when Claude Code is not found. */
  claude: string | null;
  /** Terminals whose turns ran without Den's hooks reaching Den. */
  hooksBlocked: Record<number, true>;
}

/** One file in the tray. */
export interface TrayFile {
  path: string;
  /** A picture: typed as the bare path, which Claude Code shows as `[Image #N]`. */
  image: boolean;
}

let state: AppState = {
  sessions: {},
  inspectors: {},
  workspaces: [],
  cwd: "",
  rev: 0,
  look: {},
  tabs: [],
  selected: null,
  overlay: null,
  continueFrom: null,
  error: null,
  settings: null,
  accounts: [],
  claudeConfigRev: 0,
  tray: {},
  dragOver: false,
  dropped: null,
  box: null,
  picture: null,
  zoom: {},
  claude: null,
  hooksBlocked: {},
};
const listeners = new Set<() => void>();

export const getState = (): AppState => state;

export function setState(update: Partial<AppState> | ((current: AppState) => Partial<AppState>)): void {
  const patch = typeof update === "function" ? update(state) : update;
  state = { ...state, ...patch };
  for (const listener of [...listeners]) listener();
}

export function useStore<T>(select: (s: AppState) => T): T {
  const [value, setValue] = useState(() => select(state));
  useEffect(() => {
    const check = () => setValue(() => select(state));
    listeners.add(check);
    check();
    return () => void listeners.delete(check);
  }, []);
  return value;
}

const asLook = (ui: unknown): Look => (ui && typeof ui === "object" ? (ui as Look) : {});

/** Calls `listener` after every change, for code outside Preact; answers the unsubscribe. */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function init(snapshot: Snapshot): void {
  const sessions: Record<string, SessionInfo> = {};
  for (const row of snapshot.sessions) sessions[row.claudeSessionId] = row;
  const tabs = snapshot.sessions
    .filter((row) => row.terminal !== null)
    .sort((a, b) => a.created - b.created)
    .map((row) => row.terminal as TerminalId);
  setState({
    sessions,
    workspaces: snapshot.workspaces,
    cwd: snapshot.cwd,
    rev: snapshot.rev,
    look: asLook(snapshot.ui),
    settings: snapshot.settings ?? null,
    accounts: snapshot.accounts ?? [],
    claude: snapshot.claude ?? null,
    tabs,
    selected: tabs[0] ?? null,
  });
}

export function rowOfTerminal(id: TerminalId, s: AppState = state): SessionInfo | undefined {
  return Object.values(s.sessions).find((row) => row.terminal === id);
}

export function rowsOfWorkspace(workspace: string, s: AppState = state): SessionInfo[] {
  return Object.values(s.sessions)
    .filter((row) => row.workspace === workspace)
    .sort((a, b) => b.lastActive - a.lastActive);
}

export function needsRows(s: AppState = state): SessionInfo[] {
  return Object.values(s.sessions)
    .filter((row) => row.state === "needsYou" && row.terminal !== null)
    .sort((a, b) => b.lastActive - a.lastActive);
}

function upsert(row: SessionInfo): void {
  const old = state.sessions[row.claudeSessionId];
  if (old && old.rev >= row.rev) return;
  const sessions = { ...state.sessions };
  if (row.terminal !== null) {
    for (const [key, other] of Object.entries(sessions)) {
      if (key !== row.claudeSessionId && other.terminal === row.terminal) sessions[key] = { ...other, terminal: null };
    }
  }
  sessions[row.claudeSessionId] = row;
  let tabs = state.tabs;
  const moved = row.terminal !== null && old?.terminal !== row.terminal;
  if (moved && row.terminal !== null && !tabs.includes(row.terminal)) tabs = [...tabs, row.terminal];
  if (row.terminal === null && row.state === "asleep" && old?.terminal != null) {
    const gone = old.terminal;
    tabs = tabs.filter((id) => id !== gone);
  }
  setState((s) => ({
    sessions,
    tabs,
    rev: Math.max(s.rev, row.rev),
    selected: s.selected !== null && !tabs.includes(s.selected) ? (tabs[0] ?? null) : s.selected,
  }));
}

function patchTerminal(id: TerminalId, patch: Partial<SessionInfo>): void {
  const row = rowOfTerminal(id);
  if (!row) return;
  setState((s) => ({ sessions: { ...s.sessions, [row.claudeSessionId]: { ...row, ...patch } } }));
}

export function apply(event: CoreEvent): void {
  switch (event.type) {
    case "session":
      upsert(event.session);
      return;
    case "state":
      patchTerminal(event.id, { state: event.state, detail: event.detail });
      return;
    case "exited": {
      const row = rowOfTerminal(event.id);
      if (row && row.state !== "asleep") patchTerminal(event.id, { state: "ended" });
      return;
    }
    case "inspector": {
      const next = event.inspector;
      const have = state.inspectors[next.claudeSessionId];
      if (have && have.rev > next.rev) return;
      setState((s) => ({ inspectors: { ...s.inspectors, [next.claudeSessionId]: next } }));
      return;
    }
    case "settings":
      setState({ settings: event.settings });
      return;
    case "accounts":
      setState({ accounts: event.accounts });
      return;
    case "claudeConfig":
      setState((s) => ({ claudeConfigRev: s.claudeConfigRev + 1 }));
      return;
    case "edit":
      setState({ box: event.request });
      return;
    case "editClosed":
      setState((s) => (s.box?.token === event.token ? { box: null } : {}));
      return;
    case "drop":
      if (event.phase === "over") setState({ dragOver: true });
      else if (event.phase === "leave") setState({ dragOver: false });
      else setState((s) => ({ dragOver: false, dropped: { paths: event.paths, seq: (s.dropped?.seq ?? 0) + 1 } }));
      return;
    case "claude":
      setState({ claude: event.path });
      return;
    case "hooksBlocked":
      setState((s) => {
        const next = { ...s.hooksBlocked };
        if (event.blocked) next[event.terminal] = true;
        else delete next[event.terminal];
        return { hooksBlocked: next };
      });
      return;
    default:
      return;
  }
}
