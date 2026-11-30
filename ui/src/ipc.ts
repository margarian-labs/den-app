export type TerminalId = number;

export interface StartRequest {
  cwd: string;
  program: string | null;
  args: string[];
  env: [string, string][];
  cols: number;
  rows: number;
}

export interface Started {
  id: TerminalId;
  pid: number;
  claudeSessionId: string | null;
}

export interface TerminalInfo {
  id: TerminalId;
  pid: number;
  running: boolean;
  exitCode: number | null;
  cols: number;
  rows: number;
  claudeSessionId: string | null;
  state: SessionState;
  detail: string | null;
}

export type SessionState =
  | "starting"
  | "idle"
  | "working"
  | "needsYou"
  | "done"
  | "error"
  | "ended"
  | "asleep";

export type CoreEvent =
  | { type: "exited"; id: TerminalId; code: number }
  | { type: "paused"; id: TerminalId; behind: number }
  | { type: "resumed"; id: TerminalId }
  | { type: "state"; id: TerminalId; state: SessionState; detail: string | null }
  | { type: "session"; session: SessionInfo }
  | { type: "inspector"; inspector: Inspector }
  | { type: "settings"; settings: Settings }
  | { type: "accounts"; accounts: AccountInfo[] }
  | { type: "claudeConfig"; path: string }
  | { type: "edit"; request: EditRequest }
  | { type: "editClosed"; token: string }
  | { type: "drop"; phase: "over" | "leave" | "drop"; paths: string[] }
  | { type: "claude"; path: string | null }
  | { type: "hooksBlocked"; terminal: TerminalId; blocked: boolean };

/** Claude Code's prompt, opened for editing (Ctrl+G) in Den's box. */
export interface EditRequest {
  token: string;
  terminal: TerminalId;
  text: string;
}

/** A picture in a session's transcript; `index` from 1, as Claude Code numbers them. */
export interface ImageInfo {
  index: number;
  mediaType: string;
  source: string | null;
}

interface TauriCore {
  invoke<T>(command: string, args?: unknown, options?: { headers: Record<string, string> }): Promise<T>;
  Channel: new <T>() => { onmessage: (message: T) => void };
}

const tauri = (): TauriCore => (window as unknown as { __TAURI__: { core: TauriCore } }).__TAURI__.core;

export const startTerminal = (request: StartRequest) => tauri().invoke<Started>("terminal_start", { request });
export const listTerminals = () => tauri().invoke<TerminalInfo[]>("terminal_list");
export const resizeTerminal = (id: TerminalId, cols: number, rows: number) =>
  tauri().invoke<void>("terminal_resize", { id, cols, rows });
export const killTerminal = (id: TerminalId) => tauri().invoke<void>("terminal_kill", { id });
export const forgetTerminal = (id: TerminalId) => tauri().invoke<void>("terminal_forget", { id });
export const detachTerminal = (id: TerminalId) => tauri().invoke<void>("terminal_detach", { id });
export const ackTerminal = (id: TerminalId, bytes: number) => tauri().invoke<void>("terminal_ack", { id, bytes });

/** The bytes go as the raw body of the call, the terminal id in the header `den-terminal`. */
export const writeTerminal = (id: TerminalId, bytes: Uint8Array) =>
  tauri().invoke<void>("terminal_input", bytes, { headers: { "den-terminal": String(id) } });

/** The first message is the replay of what was already written, then live output. Each is raw bytes. */
export function attachTerminal(id: TerminalId, onBytes: (chunk: Uint8Array) => void): Promise<void> {
  const channel = new (tauri().Channel)<ArrayBuffer | Uint8Array>();
  channel.onmessage = (m) => onBytes(m instanceof Uint8Array ? m : new Uint8Array(m));
  return tauri().invoke<void>("terminal_attach", { id, channel });
}

export function onCoreEvent(listener: (event: CoreEvent) => void): Promise<void> {
  const channel = new (tauri().Channel)<CoreEvent>();
  channel.onmessage = listener;
  return tauri().invoke<void>("core_events", { channel });
}

/** One Claude Code session, running or stored. Rows are keyed by `claudeSessionId`. */
export interface SessionInfo {
  claudeSessionId: string;
  /** The terminal that runs it now; null when it is not running. */
  terminal: TerminalId | null;
  name: string | null;
  cwd: string;
  /** A workspace id; "general" when no workspace folder holds `cwd`. */
  workspace: string;
  state: SessionState;
  detail: string | null;
  request: NeedsRequest | null;
  /** Unix milliseconds. */
  created: number;
  lastActive: number;
  seen: boolean;
  status: StatusLine | null;
  /** Counts up with every change; drop a row older than the one you have. */
  rev: number;
  /** Set when this session is a part of a chain (Continue fresh). */
  chain: ChainRef | null;
  /** The session uses Claude in Chrome. */
  chrome: boolean;
  transcriptBytes: number | null;
  lastContextTokens: number | null;
  handoff: Handoff | null;
  /** The label of a typed action waiting for the session to be idle. */
  pending: string | null;
  remoteControl: boolean | null;
}

export interface ChainRef {
  /** The first part's session id. */
  id: string;
  part: number;
  parts: number;
}

export interface Handoff {
  folder: string;
  startLine: string;
}

export type NeedsRequest =
  | { kind: "permission"; tool: string; command: string | null; reason: string | null }
  | { kind: "question"; question: string; options: string[]; multi: boolean }
  | { kind: "handoff"; recommended: boolean; asked: number };

export interface StatusLine {
  model: string | null;
  effort: string | null;
  permissionMode: string | null;
  branch: string | null;
  contextTokens: number | null;
  contextLimit: number | null;
  costUsd: number | null;
  fast: boolean | null;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  /** The tag, like "NWD". */
  short: string;
  color: string | null;
  folders: string[];
}

export interface FolderInfo {
  path: string;
  name: string;
  branch: string | null;
  hasClaudeMd: boolean;
}

/** Events with a `rev` at or below `rev` are already in the snapshot. */
export interface Snapshot {
  sessions: SessionInfo[];
  workspaces: WorkspaceInfo[];
  /** The page's own saved look; the core never reads it. */
  ui: unknown;
  /** The folder Den was started in. */
  cwd: string;
  rev: number;
  settings: Settings;
  accounts: AccountInfo[];
  /** The `claude.exe` Den starts; null when Claude Code is not found. */
  claude: string | null;
}

/** Den's own options (`den.json` `options`); `setSettings` takes any part of it. */
export interface Settings {
  sleepMinutes: number;
  updateCheck: boolean;
  notify: { needsYou: boolean; done: boolean; error: boolean };
  startWithWindows: boolean;
  closeToTray: boolean;
  /** Buttons may type into a session; off, they copy the command. */
  typing: boolean;
  newSessions: {
    worktreeOptions: boolean;
    /** The task list tools: behaviour, off until the user turns them on. */
    taskTools: boolean;
    model: string | null;
    effort: string | null;
    permissionMode: string | null;
  };
  terminal: {
    fullscreen: boolean;
    /** Claude Code's `theme` for new sessions while "follow the app theme" is on. */
    claudeTheme: string | null;
    /** Ctrl+G opens the prompt in Den's box (from the next session). */
    ctrlGBox: boolean;
  };
  /** The `claude.exe` chosen on the first start screen, tried before PATH. */
  claudePath: string | null;
  /** One-time screens the user has closed. */
  seen: { welcome: boolean; hooksNotice: boolean };
}

/** A partial `Settings`: objects merge key by key. */
export type SettingsPatch = { [K in keyof Settings]?: Settings[K] extends object ? Partial<Settings[K]> : Settings[K] };

export interface AccountInfo {
  /** "default" for the default account, else its config folder. */
  id: string;
  name: string;
  configDir: string | null;
  signedIn: boolean | null;
  email: string | null;
  plan: string | null;
}

export interface CcFile {
  /** "user", "project", "local", "managed", "state", "memory" or "keybindings". */
  scope: string;
  path: string;
  exists: boolean;
  error: string | null;
}

export interface CcValue {
  /** Dotted for nested keys: "env.CLAUDE_CODE_SUBAGENT_MODEL". */
  key: string;
  value: unknown;
  scope: string;
  overriddenBy: string | null;
}

/** What Claude Code's own files say, for one account and optionally one project. */
export interface ClaudeConfig {
  account: string;
  files: CcFile[];
  values: CcValue[];
  hooks: { event: string; matcher: string | null; command: string; scope: string }[];
  mcp: { name: string; scope: string; kind: string | null }[];
  plugins: { name: string; enabled: boolean; scope: string }[];
  /** kind: "skills", "commands", "agents" or "outputStyles". */
  folders: { kind: string; scope: string; path: string; names: string[] }[];
  /** kind: "allow", "ask" or "deny". */
  permissions: { scope: string; kind: string; rule: string }[];
}

/** One allow-listed key written on a click; `value: null` removes it. scope: "user", "project" or "local". */
export interface CcWrite {
  scope: string;
  key: string;
  value: unknown;
}

export interface NewSession {
  cwd: string;
  prompt: string | null;
  cols: number;
  rows: number;
  worktree?: string | null;
  /** "fresh" or "head". */
  baseRef?: string | null;
  /** AccountInfo.id to start under; null is the default account. */
  account?: string | null;
  /** The session this one continues (Continue fresh). */
  continues?: string | null;
}

export type Answer = { kind: "allow" } | { kind: "options"; picked: number[] } | { kind: "handoff"; yes: boolean };

/** What Den types for a button; only when the session is idle, a half-typed prompt kept. */
export type TypedAction =
  | { kind: "mode"; mode: string }
  | { kind: "compact"; focus: string | null }
  | { kind: "clear" }
  | { kind: "goal"; condition: string | null }
  | { kind: "loop"; every: string | null; prompt: string }
  | { kind: "schedule"; text: string | null }
  | { kind: "fast"; on: boolean }
  | { kind: "model"; name: string }
  | { kind: "effort"; level: string }
  | { kind: "remoteControl"; on: boolean }
  | { kind: "interrupt" }
  | { kind: "btw"; question: string }
  | { kind: "init" }
  | { kind: "handoffWrite" }
  | { kind: "draft"; text: string }
  | { kind: "find"; text: string }
  | { kind: "mention"; paths: string[] }
  | { kind: "transcript" };

/** Typed now; queued until idle (see SessionInfo.pending); or typing is off, so copy `text`. */
export type ActResult = { kind: "typed" } | { kind: "queued" } | { kind: "copied"; text: string };

export interface Inspector {
  claudeSessionId: string;
  rev: number;
  plan: Plan | null;
  goal: string | null;
  loopEvery: string | null;
  activity: ActivityRow[];
  files: FileRow[];
  artifacts: Artifact[];
  agents: AgentRow[];
  jobs: JobInfo[];
  btw: BtwRow[];
}

export interface Plan {
  name: string | null;
  steps: PlanStep[];
}

export interface PlanStep {
  id: string;
  text: string;
  /** "pending", "in_progress" or "completed". */
  status: string;
  started: number | null;
  ended: number | null;
}

export interface ActivityRow {
  id: number;
  at: number;
  /** "tool", "edit", "allowed", "prompt", "turn" or "error". */
  kind: string;
  title: string;
  detail: string | null;
}

export interface FileRow {
  path: string;
  added: number;
  removed: number;
}

export interface Artifact {
  title: string;
  url: string;
}

export interface AgentRow {
  id: string;
  /** "subagent", "teammate" or "shell". */
  kind: string;
  name: string;
  model: string | null;
  /** "running", "done" or "error". */
  state: string;
  now: string | null;
  started: number;
  ended: number | null;
  tokens: number | null;
}

export interface BtwRow {
  id: number;
  question: string;
  answer: string | null;
  at: number;
}

export interface JobInfo {
  id: number;
  claudeSessionId: string;
  command: string;
  cwd: string;
  running: boolean;
  exitCode: number | null;
  started: number;
  ended: number | null;
  bytes: number;
}

/** Events go to `listener` from the moment of the call; the snapshot is taken after that. */
export function connect(listener: (event: CoreEvent) => void): Promise<Snapshot> {
  const channel = new (tauri().Channel)<CoreEvent>();
  channel.onmessage = listener;
  return tauri().invoke<Snapshot>("den_connect", { channel });
}

export const newSession = (request: NewSession) => tauri().invoke<Started>("session_new", { request });
export const resumeSession = (claudeSessionId: string, cols: number, rows: number) =>
  tauri().invoke<Started>("session_resume", { claudeSessionId, cols, rows });
export const answerSession = (id: TerminalId, answer: Answer) =>
  tauri().invoke<void>("session_answer", { id, answer });
export const markSeen = (claudeSessionId: string) => tauri().invoke<void>("session_seen", { claudeSessionId });
export const saveUi = (ui: unknown) => tauri().invoke<void>("ui_save", { ui });
export interface UpdateInfo {
  version: string;
  notes: string | null;
  date: string | null;
}

export const setFront = (claudeSessionId: string | null) => tauri().invoke<void>("session_front", { claudeSessionId });
export const checkUpdate = () => tauri().invoke<UpdateInfo | null>("update_check");
export const installUpdate = () => tauri().invoke<void>("update_install");
export const listFolders = (workspace: string) => tauri().invoke<FolderInfo[]>("folders_list", { workspace });
export const actSession = (id: TerminalId, action: TypedAction) => tauri().invoke<ActResult>("session_act", { id, action });
export const cancelAct = (id: TerminalId) => tauri().invoke<void>("session_act_cancel", { id });
export const getInspector = (claudeSessionId: string) => tauri().invoke<Inspector | null>("inspector_get", { claudeSessionId });
export const startJob = (claudeSessionId: string, command: string) => tauri().invoke<JobInfo>("job_start", { claudeSessionId, command });
export const stopJob = (job: number) => tauri().invoke<void>("job_stop", { job });
export const jobOutput = (job: number) => tauri().invoke<string>("job_output", { job });
export const exportSession = (claudeSessionId: string, file: string) => tauri().invoke<string>("session_export", { claudeSessionId, file });
export const listFiles = (cwd: string, query: string) => tauri().invoke<string[]>("files_list", { cwd, query });
export const removeBtw = (claudeSessionId: string, ids: number[]) => tauri().invoke<void>("btw_remove", { claudeSessionId, ids });
export const openPath = (path: string) => tauri().invoke<void>("path_open", { path });
/** `content` null leaves the prompt as it was. */
export const answerEdit = (token: string, content: string | null) => tauri().invoke<void>("edit_done", { token, content });
export const editExternally = (token: string) => tauri().invoke<void>("edit_external", { token });
export const listImages = (claudeSessionId: string) => tauri().invoke<ImageInfo[]>("session_images", { claudeSessionId });
/** A `data:` URL. */
export const readImage = (claudeSessionId: string, index: number) => tauri().invoke<string>("session_image", { claudeSessionId, index });
export const openLink = (cwd: string | null, target: string) => tauri().invoke<void>("link_open", { cwd, target });

/** What the uninstaller lists: Den's changes, folded per file and key, then Den's own folder. */
export interface UninstallInfo {
  rows: AddedRow[];
  denDir: string;
  denBytes: number;
}

export interface AddedRow {
  id: string;
  name: string;
  detail: string;
  /** False when the value changed since Den wrote it: shown, and undo leaves it. */
  canUndo: boolean;
}

export interface UninstallResult {
  undone: string[];
  kept: string[];
  failed: { id: string; reason: string }[];
  denFilesRemoved: boolean;
}

export const findClaude = () => tauri().invoke<string | null>("claude_find");
export const chooseClaude = (path: string) => tauri().invoke<string>("claude_choose", { path });
export const uninstallInfo = () => tauri().invoke<UninstallInfo>("uninstall_info");
export const uninstallApply = (undo: string[], removeDenFiles: boolean) =>
  tauri().invoke<UninstallResult>("uninstall_apply", { undo, removeDenFiles });
/** Ends the uninstall window; cancelled tells the Windows uninstaller to stop. */
export const uninstallExit = (cancelled: boolean) => tauri().invoke<void>("uninstall_exit", { cancelled });
export const setSettings = (patch: SettingsPatch) => tauri().invoke<Settings>("settings_set", { patch });
export const readClaudeConfig = (account: string | null, cwd: string | null) => tauri().invoke<ClaudeConfig>("cc_read", { account, cwd });
/** Returns the backup's path; null when the file was new. */
export const writeClaudeConfig = (account: string | null, cwd: string | null, write: CcWrite) =>
  tauri().invoke<string | null>("cc_write", { account, cwd, write });
/** With each account's sign-in status (takes a few seconds). */
export const listAccounts = () => tauri().invoke<AccountInfo[]>("account_list");
export const addAccount = (name: string, configDir: string) => tauri().invoke<AccountInfo[]>("account_add", { name, configDir });
export const removeAccount = (id: string) => tauri().invoke<AccountInfo[]>("account_remove", { id });
/** Opens Claude Code's own sign-in or sign-out in a console window of its own. */
export const signAccount = (id: string, signIn: boolean) => tauri().invoke<void>("account_sign", { id, signIn });
