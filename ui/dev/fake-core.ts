import type {
  AccountInfo,
  ActResult,
  ClaudeConfig,
  CoreEvent,
  FolderInfo,
  Inspector,
  JobInfo,
  SessionInfo,
  Settings,
  Snapshot,
  Started,
  TerminalId,
  TerminalInfo,
} from "../src/ipc";
import { makeStatus } from "./fixtures/base";
import { scenarios } from "./fixtures";

class Channel<T> {
  onmessage: (message: T) => void = () => {};
}

interface FakeTerminal {
  id: TerminalId;
  pid: number;
  claudeSessionId: string | null;
  running: boolean;
  exitCode: number | null;
  cols: number;
  rows: number;
  channel: Channel<Uint8Array> | null;
  output: Uint8Array[];
}

interface Call {
  command: string;
  args: unknown;
  at: number;
}

declare global {
  interface Window {
    __TAURI__: { core: { invoke: typeof invoke; Channel: typeof Channel } };
    fake: {
      scenario: string;
      calls: Call[];
      emit(event: CoreEvent): void;
      state(): SessionInfo[];
    };
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const STARTING_MS = 300;
const ANSWER_MS = 1000;

const scenarioName = new URLSearchParams(location.search).get("fake") ?? "rest";
const build = scenarios[scenarioName];
if (!build) throw new Error(`Unknown fake scenario "${scenarioName}"`);
const scenario = build();

let rev = scenario.snapshot.rev;
let savedUi: unknown = scenario.snapshot.ui;
let settings: Settings = structuredClone(scenario.snapshot.settings);
let accounts: AccountInfo[] = structuredClone(scenario.snapshot.accounts);
let claude: string | null = scenario.snapshot.claude;
let sessionCounter = 1000;
const rows = new Map<string, SessionInfo>(scenario.snapshot.sessions.map((s) => [s.claudeSessionId, structuredClone(s)]));
const workspaces = scenario.snapshot.workspaces;
const terminals = new Map<TerminalId, FakeTerminal>();
const connected: Channel<CoreEvent>[] = [];
const listeners: Channel<CoreEvent>[] = [];
const calls: Call[] = [];
const inspectors = new Map<string, Inspector>(
  Object.entries(scenario.inspectors).map(([id, inspector]) => [id, structuredClone(inspector)]),
);
let jobCounter = 40;

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
const num = (value: unknown): number => {
  if (typeof value !== "number") throw `Expected a number, got ${typeof value}`;
  return value;
};
const str = (value: unknown): string => {
  if (typeof value !== "string") throw `Expected a string, got ${typeof value}`;
  return value;
};
const channelOf = <T>(value: unknown): Channel<T> => {
  if (!(value instanceof Channel)) throw "Expected a channel";
  return value;
};
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function plain(value: unknown): unknown {
  if (value instanceof Uint8Array) return Array.from(value);
  if (value instanceof ArrayBuffer) return Array.from(new Uint8Array(value));
  if (value instanceof Channel) return "[channel]";
  if (Array.isArray(value)) return value.map(plain);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]));
  }
  return value;
}

function join(chunks: Uint8Array[]): Uint8Array {
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  chunks.reduce((at, c) => (all.set(c, at), at + c.length), 0);
  return all;
}

function cannedScreen(cwd: string): Uint8Array {
  const orange = "\u001b[38;5;173m";
  const green = "\u001b[32m";
  const dim = "\u001b[90m";
  const reset = "\u001b[0m";
  const width = 60;
  const inside = (text: string) => `${orange}│${reset} ${text.slice(0, width).padEnd(width)} ${orange}│${reset}`;
  const lines = [
    `${orange}╭${"─".repeat(width + 2)}╮${reset}`,
    inside("✻ Claude Code"),
    inside(""),
    inside(`cwd: ${cwd}`),
    `${orange}╰${"─".repeat(width + 2)}╯${reset}`,
    "",
    "> add a CSV export for orders, columns from the NW-1482 ticket",
    "",
    `${orange}●${reset} I'll map the fields, add a CSV writer, wire the endpoint, then run the tests.`,
    `${green}●${reset} Read src/Orders/OrderDto.cs`,
    `${green}●${reset} Edit src/Orders/ExportService.cs (+42 -7)`,
    `${green}●${reset} Bash dotnet build   Build succeeded`,
    `${dim}${"─".repeat(width + 4)}${reset}`,
    "❯ ",
  ];
  return encoder.encode(lines.join("\r\n"));
}

function echoOf(input: Uint8Array): Uint8Array {
  const typed = decoder.decode(input).replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001bO./g, "");
  let out = "";
  for (const ch of typed) {
    if (ch === "\r") out += "\r\n❯ ";
    else if (ch === "\u007f") out += "\b \b";
    else if (ch >= " ") out += ch;
  }
  return encoder.encode(out);
}

function dispatch(event: CoreEvent): void {
  const targets = connected.length > 0 ? connected : listeners;
  setTimeout(() => targets.forEach((channel) => channel.onmessage(structuredClone(event))), 0);
}

function upsert(claudeSessionId: string, patch: Partial<SessionInfo>): void {
  const current = rows.get(claudeSessionId);
  if (!current) return;
  const next: SessionInfo = { ...current, ...patch, rev: ++rev };
  rows.set(claudeSessionId, next);
  dispatch({ type: "session", session: next });
}

const rowOfTerminal = (id: TerminalId): SessionInfo | undefined =>
  Array.from(rows.values()).find((row) => row.terminal === id);

function terminalOf(id: TerminalId): FakeTerminal {
  const terminal = terminals.get(id);
  if (!terminal) throw `No terminal ${id}`;
  return terminal;
}

function addTerminal(id: TerminalId, claudeSessionId: string | null, cwd: string, running = true): FakeTerminal {
  const terminal: FakeTerminal = {
    id,
    pid: 4000 + id,
    claudeSessionId,
    running,
    exitCode: running ? null : 0,
    cols: 100,
    rows: 30,
    channel: null,
    output: [cannedScreen(cwd)],
  };
  terminals.set(id, terminal);
  return terminal;
}

const nextTerminalId = (): TerminalId => Math.max(0, ...terminals.keys()) + 1;

scenario.snapshot.sessions.forEach((row) => {
  if (row.terminal !== null) addTerminal(row.terminal, row.claudeSessionId, row.cwd, row.state !== "ended");
});

function workspaceFor(cwd: string): string {
  const lower = cwd.toLowerCase();
  const owner = workspaces
    .flatMap((workspace) => workspace.folders.map((folder) => ({ id: workspace.id, folder })))
    .filter(({ folder }) => lower.startsWith(folder.toLowerCase()))
    .sort((a, b) => b.folder.length - a.folder.length)[0];
  return owner?.id ?? "general";
}

function settleToIdle(claudeSessionId: string): void {
  setTimeout(() => upsert(claudeSessionId, { state: "idle", lastActive: Date.now(), status: makeStatus() }), STARTING_MS);
}

function sessionNew(args: unknown): Started {
  if (scenario.failNew !== null) throw scenario.failNew;
  const request = record(record(args).request);
  const cwd = str(request.cwd);
  const prompt = typeof request.prompt === "string" ? request.prompt.trim().slice(0, 60) : "";
  sessionCounter += 1;
  const claudeSessionId = `7c1e5a20-0000-4000-8000-${String(sessionCounter).padStart(12, "0")}`;
  const terminal = addTerminal(nextTerminalId(), claudeSessionId, cwd);
  terminal.cols = num(request.cols);
  terminal.rows = num(request.rows);
  const now = Date.now();
  const row: SessionInfo = {
    claudeSessionId,
    terminal: terminal.id,
    name: prompt || null,
    cwd,
    workspace: workspaceFor(cwd),
    state: "starting",
    detail: null,
    request: null,
    created: now,
    lastActive: now,
    seen: true,
    status: null,
    rev: ++rev,
    chain: null,
    chrome: false,
    transcriptBytes: null,
    lastContextTokens: null,
    handoff: null,
    pending: null,
    remoteControl: null,
  };
  rows.set(claudeSessionId, row);
  dispatch({ type: "session", session: row });
  settleToIdle(claudeSessionId);
  return { id: terminal.id, pid: terminal.pid, claudeSessionId };
}

function sessionResume(args: unknown): Started {
  const { claudeSessionId, cols, rows: termRows } = record(args);
  const id = str(claudeSessionId);
  const row = rows.get(id);
  if (!row) throw `No such session ${id}`;
  if (row.terminal !== null) {
    const existing = terminalOf(row.terminal);
    return { id: existing.id, pid: existing.pid, claudeSessionId: id };
  }
  const terminal = addTerminal(nextTerminalId(), id, row.cwd);
  terminal.cols = num(cols);
  terminal.rows = num(termRows);
  upsert(id, { terminal: terminal.id, state: "starting", detail: null, request: null, lastActive: Date.now() });
  settleToIdle(id);
  return { id: terminal.id, pid: terminal.pid, claudeSessionId: id };
}

function sessionAnswer(args: unknown): void {
  const id = num(record(args).id);
  const row = rowOfTerminal(id);
  if (!row) throw `No session in terminal ${id}`;
  upsert(row.claudeSessionId, { request: null, state: "working", detail: null, lastActive: Date.now() });
  setTimeout(() => upsert(row.claudeSessionId, { state: "done", lastActive: Date.now() }), ANSWER_MS);
}

function terminalInput(bytes: Uint8Array, headers: Record<string, string>): void {
  const terminal = terminalOf(Number(headers["den-terminal"]));
  if (!terminal.running) return;
  const echo = echoOf(bytes);
  if (echo.length === 0) return;
  terminal.output.push(echo);
  setTimeout(() => terminal.channel?.onmessage(echo), 0);
}

function terminalKill(args: unknown): void {
  const terminal = terminalOf(num(record(args).id));
  const farewell = encoder.encode("\r\n\u001b[90m[process exited]\u001b[0m\r\n");
  terminal.running = false;
  terminal.exitCode = 0;
  terminal.output.push(farewell);
  terminal.channel?.onmessage(farewell);
  dispatch({ type: "exited", id: terminal.id, code: 0 });
  const row = rowOfTerminal(terminal.id);
  if (row) upsert(row.claudeSessionId, { state: "ended", detail: null, lastActive: Date.now() });
}

function terminalForget(args: unknown): void {
  const id = num(record(args).id);
  terminals.delete(id);
  const row = rowOfTerminal(id);
  if (row) upsert(row.claudeSessionId, { terminal: null });
}

function terminalInfo(terminal: FakeTerminal): TerminalInfo {
  const row = rowOfTerminal(terminal.id);
  return {
    id: terminal.id,
    pid: terminal.pid,
    running: terminal.running,
    exitCode: terminal.exitCode,
    cols: terminal.cols,
    rows: terminal.rows,
    claudeSessionId: terminal.claudeSessionId,
    state: row?.state ?? "idle",
    detail: row?.detail ?? null,
  };
}

function folderBranch(path: string): string | null {
  const name = path.split("\\").pop() ?? path;
  if (name === "alex") return null;
  return name === "api-server" ? "feature/NW-1482-csv-export" : "main";
}

function foldersList(args: unknown): FolderInfo[] {
  const workspace = workspaces.find((w) => w.id === str(record(args).workspace));
  return (workspace?.folders ?? []).map((path) => ({
    path,
    name: path.split("\\").pop() ?? path,
    branch: folderBranch(path),
  }));
}

function updateCheck(): unknown {
  return scenario.update === null ? null : structuredClone(scenario.update);
}

const INSPECTOR_BASE: Omit<Inspector, "claudeSessionId" | "rev"> = {
  plan: null,
  goal: null,
  loopEvery: null,
  activity: [],
  files: [],
  artifacts: [],
  agents: [],
  jobs: [],
  btw: [],
};

function inspectorFor(claudeSessionId: string): Inspector {
  let inspector = inspectors.get(claudeSessionId);
  if (!inspector) {
    inspector = { claudeSessionId, rev: ++rev, ...structuredClone(INSPECTOR_BASE) };
    inspectors.set(claudeSessionId, inspector);
  }
  return inspector;
}

function emitInspector(inspector: Inspector): void {
  inspector.rev = ++rev;
  dispatch({ type: "inspector", inspector: structuredClone(inspector) });
}

function sessionAct(args: unknown): ActResult {
  const id = num(record(args).id);
  const action = record(record(args).action);
  const row = rowOfTerminal(id);
  if (!row) throw `No session in terminal ${id}`;
  if (row.state === "working") {
    const label = typeof action.kind === "string" ? action.kind : "action";
    upsert(row.claudeSessionId, { pending: label });
    return { kind: "queued" };
  }
  return { kind: "typed" };
}

function sessionActCancel(args: unknown): void {
  const row = rowOfTerminal(num(record(args).id));
  if (row) upsert(row.claudeSessionId, { pending: null });
}

function inspectorGet(args: unknown): Inspector | null {
  const id = str(record(args).claudeSessionId);
  const inspector = inspectors.get(id);
  return inspector ? structuredClone(inspector) : null;
}

function jobStart(args: unknown): JobInfo {
  const { claudeSessionId, command } = record(args);
  const id = str(claudeSessionId);
  const cwd = rows.get(id)?.cwd ?? scenario.snapshot.cwd;
  const job: JobInfo = {
    id: (jobCounter += 1),
    claudeSessionId: id,
    command: str(command),
    cwd,
    running: true,
    exitCode: null,
    started: Date.now(),
    ended: null,
    bytes: 0,
  };
  const inspector = inspectorFor(id);
  inspector.jobs.push(job);
  emitInspector(inspector);
  return structuredClone(job);
}

function findJob(jobId: number): { inspector: Inspector; job: JobInfo } {
  for (const inspector of inspectors.values()) {
    const job = inspector.jobs.find((item) => item.id === jobId);
    if (job) return { inspector, job };
  }
  throw `No job ${jobId}`;
}

function jobStop(args: unknown): void {
  const { inspector, job } = findJob(num(record(args).job));
  job.running = false;
  job.exitCode = 1;
  job.ended = Date.now();
  emitInspector(inspector);
}

function jobOutput(args: unknown): string {
  const { job } = findJob(num(record(args).job));
  return [
    `$ ${job.command}`,
    "Building api-server...",
    "Build succeeded in 2.4s",
    "12 tests passed",
    "Done.",
  ].join("\n");
}

const FILE_PATHS = [
  "src/Api/Program.cs",
  "src/Api/Endpoints/OrdersEndpoint.cs",
  "src/Api/appsettings.json",
  "src/Orders/OrderDto.cs",
  "src/Orders/ExportService.cs",
  "src/Orders/ExportServiceTests.cs",
  "src/Orders/ExportMapping.cs",
  "src/Orders/OrderRepository.cs",
  "src/Orders/OrderValidator.cs",
  "src/Orders/ExportController.cs",
  "src/Orders/ExportOptions.cs",
  "src/Orders/CsvWriter.cs",
  "src/Orders/CsvWriterTests.cs",
  "src/Data/AppDbContext.cs",
  "src/Data/Migrations/AddExportColumns.cs",
  "src/Data/Migrations/InitialCreate.cs",
  "src/Shared/Result.cs",
  "tests/Api.Tests/OrderEndpointTests.cs",
  "tests/Orders.Tests/CsvWriterTests.cs",
  "docs/export-plan.md",
];

function filesList(args: unknown): string[] {
  const query = str(record(args).query).toLowerCase();
  return FILE_PATHS.filter((path) => path.toLowerCase().includes(query)).slice(0, 50);
}

function btwRemove(args: unknown): void {
  const { claudeSessionId, ids } = record(args);
  const inspector = inspectors.get(str(claudeSessionId));
  if (!inspector) return;
  const wanted = Array.isArray(ids) ? ids.map((id) => num(id)) : [];
  inspector.btw = inspector.btw.filter((row) => !wanted.includes(row.id));
  emitInspector(inspector);
}

function snapshot(): Snapshot {
  return {
    sessions: Array.from(rows.values(), (row) => structuredClone(row)),
    workspaces: structuredClone(workspaces),
    ui: structuredClone(savedUi),
    cwd: scenario.snapshot.cwd,
    rev,
    settings: structuredClone(settings),
    accounts: structuredClone(accounts),
    claude,
  };
}

function merge(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    const old = out[key];
    out[key] =
      value && typeof value === "object" && !Array.isArray(value) && old && typeof old === "object"
        ? merge(old as Record<string, unknown>, value as Record<string, unknown>)
        : value;
  }
  return out;
}

function settingsSet(args: unknown): Settings {
  settings = merge(settings as unknown as Record<string, unknown>, record(record(args).patch)) as unknown as Settings;
  dispatch({ type: "settings", settings: structuredClone(settings) });
  return structuredClone(settings);
}

function ccRead(args: unknown): ClaudeConfig {
  const account = record(args).account;
  const config = scenario.claudeConfig ?? { account: "default", files: [], values: [], hooks: [], mcp: [], plugins: [], folders: [], permissions: [] };
  return { ...structuredClone(config), account: typeof account === "string" ? account : "default" };
}

function accountsChanged(next: AccountInfo[]): AccountInfo[] {
  accounts = next;
  dispatch({ type: "accounts", accounts: structuredClone(accounts) });
  return structuredClone(accounts);
}

type Handler = (args: unknown, headers: Record<string, string>) => unknown;

const handlers: Record<string, Handler> = {
  den_connect: (args) => {
    const channel = channelOf<CoreEvent>(record(args).channel);
    connected.push(channel);
    const shot = snapshot();
    for (const inspector of inspectors.values()) {
      const event: CoreEvent = { type: "inspector", inspector: structuredClone(inspector) };
      setTimeout(() => channel.onmessage(structuredClone(event)), 0);
    }
    for (const terminal of scenario.hooksBlocked) {
      setTimeout(() => channel.onmessage({ type: "hooksBlocked", terminal, blocked: true }), 0);
    }
    return shot;
  },
  core_events: (args) => {
    listeners.push(channelOf<CoreEvent>(record(args).channel));
  },
  session_new: sessionNew,
  session_resume: sessionResume,
  session_answer: sessionAnswer,
  session_front: () => {},
  session_act: sessionAct,
  session_act_cancel: sessionActCancel,
  inspector_get: inspectorGet,
  job_start: jobStart,
  job_stop: jobStop,
  job_output: jobOutput,
  session_export: () => "C:\\Users\\alex\\source\\northwind\\api-server\\export.md",
  files_list: filesList,
  btw_remove: btwRemove,
  path_open: () => {},
  edit_done: (args) => window.fake.emit({ type: "editClosed", token: str(record(args).token) }),
  edit_external: (args) => setTimeout(() => window.fake.emit({ type: "editClosed", token: str(record(args).token) }), 1500),
  session_images: () => [
    { index: 1, mediaType: "image/png", source: "C:\\Users\\alex\\Pictures\\orders-export.png" },
    { index: 2, mediaType: "image/png", source: null },
  ],
  session_image: () => TINY_PNG,
  link_open: () => {},
  claude_find: () => claude,
  claude_choose: (args) => {
    claude = str(record(args).path);
    window.fake.emit({ type: "claude", path: claude });
    return claude;
  },
  uninstall_info: () => structuredClone(scenario.uninstall),
  uninstall_apply: (args) => {
    const undo = (record(args).undo as string[]) ?? [];
    const rows = scenario.uninstall.rows;
    const failed = rows.filter((r) => undo.includes(r.id) && !r.canUndo).map((r) => ({ id: r.id, reason: "It changed after Den wrote it." }));
    return {
      undone: rows.filter((r) => undo.includes(r.id) && r.canUndo).map((r) => r.id),
      kept: rows.filter((r) => !undo.includes(r.id)).map((r) => r.id),
      failed,
      denFilesRemoved: Boolean(record(args).removeDenFiles) && failed.length === 0 && rows.every((r) => undo.includes(r.id)),
    };
  },
  uninstall_exit: () => {},
  settings_set: settingsSet,
  cc_read: ccRead,
  cc_write: (args) => {
    const write = record(record(args).write);
    if (!["user", "project", "local"].includes(str(write.scope))) throw `Den cannot change the ${str(write.scope)} scope`;
    return "C:\\Users\\alex\\AppData\\Roaming\\Den\\backups\\settings.json." + Date.now();
  },
  account_list: () => structuredClone(accounts),
  account_add: (args) => {
    const { name, configDir } = record(args);
    return accountsChanged([...accounts, { id: str(configDir), name: str(name), configDir: str(configDir), signedIn: false, email: null, plan: null }]);
  },
  account_remove: (args) => accountsChanged(accounts.filter((account) => account.id !== str(record(args).id))),
  account_sign: () => {},
  session_seen: (args) => upsert(str(record(args).claudeSessionId), { seen: true }),
  ui_save: (args) => {
    savedUi = record(args).ui;
  },
  folders_list: foldersList,
  update_check: updateCheck,
  update_install: () => {},
  terminal_start: (args) => {
    const request = record(record(args).request);
    const terminal = addTerminal(nextTerminalId(), null, str(request.cwd));
    terminal.cols = num(request.cols);
    terminal.rows = num(request.rows);
    return { id: terminal.id, pid: terminal.pid, claudeSessionId: null } satisfies Started;
  },
  terminal_list: () => Array.from(terminals.values(), terminalInfo),
  terminal_resize: (args) => {
    const { id, cols, rows: termRows } = record(args);
    const terminal = terminalOf(num(id));
    terminal.cols = num(cols);
    terminal.rows = num(termRows);
  },
  terminal_kill: terminalKill,
  terminal_forget: terminalForget,
  terminal_detach: (args) => {
    terminalOf(num(record(args).id)).channel = null;
  },
  terminal_ack: () => {},
  terminal_stored: () => [],
  terminal_attach: (args) => {
    const { id, channel } = record(args);
    const terminal = terminalOf(num(id));
    const target = channelOf<Uint8Array>(channel);
    terminal.channel = target;
    const replay = join(terminal.output);
    setTimeout(() => target.onmessage(replay), 0);
  },
  terminal_input: (args, headers) =>
    terminalInput(args instanceof Uint8Array ? args : new Uint8Array(args as ArrayBuffer), headers),
};

async function invoke<T>(command: string, args?: unknown, options?: { headers: Record<string, string> }): Promise<T> {
  calls.push({ command, args: plain(args), at: Date.now() });
  let result: unknown;
  let failure: unknown;
  let failed = false;
  try {
    const handler = handlers[command];
    if (!handler) throw `Unknown command: ${command}`;
    result = handler(args, options?.headers ?? {});
  } catch (error) {
    failed = true;
    failure = error;
  }
  if (scenario.delayMs > 0) await sleep(scenario.delayMs);
  if (failed) throw failure;
  return result as T;
}

const TINY_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

window.__TAURI__ = { core: { invoke, Channel } };
window.fake = {
  scenario: scenarioName,
  calls,
  emit(event) {
    if (event.type === "session") {
      const known = rows.get(event.session.claudeSessionId);
      if (!known || event.session.rev >= known.rev) rows.set(event.session.claudeSessionId, structuredClone(event.session));
      rev = Math.max(rev, event.session.rev);
    }
    if (event.type === "inspector") {
      const known = inspectors.get(event.inspector.claudeSessionId);
      if (!known || event.inspector.rev >= known.rev) inspectors.set(event.inspector.claudeSessionId, structuredClone(event.inspector));
      rev = Math.max(rev, event.inspector.rev);
    }
    (connected.length > 0 ? connected : listeners).forEach((channel) => channel.onmessage(structuredClone(event)));
  },
  state: () => Array.from(rows.values(), (row) => structuredClone(row)),
};
