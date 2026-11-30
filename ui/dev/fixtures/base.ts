import type { AccountInfo, ClaudeConfig, Inspector, NeedsRequest, SessionInfo, SessionState, Settings, Snapshot, StatusLine, UninstallInfo, UpdateInfo, WorkspaceInfo } from "../../src/ipc";

export interface Scenario {
  snapshot: Snapshot;
  inspectors: Record<string, Inspector>;
  failNew: string | null;
  delayMs: number;
  update: UpdateInfo | null;
  /** What `cc_read` answers; null answers an empty config. */
  claudeConfig: ClaudeConfig | null;
  /** What `uninstall_info` answers. */
  uninstall: UninstallInfo;
  /** Terminals reported as running without Den's hooks, right after connecting. */
  hooksBlocked: number[];
}

export const CLAUDE_EXE = `C:\\Users\\alex\\.local\\bin\\claude.exe`;

export const MINUTE = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;
export const HOME = "C:\\Users\\alex";
export const src = (folder: string): string => `${HOME}\\src\\${folder}`;

export const workspaces: WorkspaceInfo[] = [
  { id: "general", name: "General", short: "GEN", color: "#FFC107", folders: [HOME] },
  {
    id: "northwind",
    name: "Northwind",
    short: "NWD",
    color: "#98DBBD",
    folders: ["api-server", "admin-web", "viewer-web", "tablet-app", "docs-site"].map(src),
  },
  { id: "helix", name: "Helix", short: "HLX", color: "#4782C8", folders: ["helix-docs", "helix-grading"].map(src) },
  { id: "ledgerly", name: "Ledgerly", short: "LDG", color: "#48968C", folders: ["ledgerly-app"].map(src) },
];

export const makeStatus = (over: Partial<StatusLine> = {}): StatusLine => ({
  model: "Opus 5.5",
  effort: "xhigh",
  permissionMode: "default",
  branch: "main",
  contextTokens: 86000,
  contextLimit: 200000,
  costUsd: 1.42,
  ...over,
});

export const sessionId = (n: number): string => `7c1e5a20-0000-4000-8000-${String(n).padStart(12, "0")}`;

interface SessionSeed {
  name: string | null;
  cwd: string;
  workspace: string;
  state: SessionState;
  terminal?: number | null;
  createdAgo: number;
  activeAgo: number;
  detail?: string | null;
  request?: NeedsRequest | null;
  seen?: boolean;
  status?: StatusLine | null;
}

export function session(n: number, seed: SessionSeed): SessionInfo {
  const now = Date.now();
  return {
    claudeSessionId: sessionId(n),
    terminal: seed.terminal ?? null,
    name: seed.name,
    cwd: seed.cwd,
    workspace: seed.workspace,
    state: seed.state,
    detail: seed.detail ?? null,
    request: seed.request ?? null,
    created: now - seed.createdAgo,
    lastActive: now - seed.activeAgo,
    seen: seed.seen ?? true,
    status: seed.status ?? null,
    rev: n,
    chain: null,
    chrome: false,
    transcriptBytes: null,
    lastContextTokens: null,
    handoff: null,
    pending: null,
    remoteControl: null,
  };
}

export function scenario(
  sessions: SessionInfo[],
  extra: {
    workspaces?: WorkspaceInfo[];
    inspectors?: Record<string, Inspector>;
    failNew?: string;
    delayMs?: number;
    update?: UpdateInfo;
    settings?: Settings;
    accounts?: AccountInfo[];
    claudeConfig?: ClaudeConfig;
    claude?: string | null;
    uninstall?: UninstallInfo;
    hooksBlocked?: number[];
  } = {},
): Scenario {
  const numbered = sessions.map((s, i) => ({ ...s, rev: i + 1 }));
  return {
    snapshot: {
      sessions: numbered,
      workspaces: extra.workspaces ?? workspaces,
      ui: null,
      cwd: HOME,
      rev: numbered.length,
      settings: extra.settings ?? baseSettings(),
      accounts: extra.accounts ?? [
        { id: "default", name: "Personal", configDir: null, signedIn: true, email: "alex@example.com", plan: "Max" },
      ],
      claude: extra.claude === undefined ? CLAUDE_EXE : extra.claude,
    },
    inspectors: extra.inspectors ?? {},
    failNew: extra.failNew ?? null,
    delayMs: extra.delayMs ?? 0,
    update: extra.update ?? null,
    claudeConfig: extra.claudeConfig ?? null,
    uninstall: extra.uninstall ?? { rows: [], denDir: `${HOME}\\AppData\\Roaming\\Den`, denBytes: 0 },
    hooksBlocked: extra.hooksBlocked ?? [],
  };
}

function baseSettings(): Settings {
  return {
    sleepMinutes: 75,
    updateCheck: true,
    notify: { needsYou: true, done: true, error: true },
    startWithWindows: false,
    closeToTray: true,
    typing: true,
    newSessions: { worktreeOptions: false, taskTools: false, model: null, effort: null, permissionMode: null },
    terminal: { fullscreen: true, claudeTheme: null, ctrlGBox: true },
    claudePath: null,
    seen: { welcome: true, hooksNotice: false },
  };
}

export function restSessions(): SessionInfo[] {
  return [
    session(1, {
      name: "CSV export for orders",
      cwd: src("api-server"),
      workspace: "northwind",
      state: "working",
      terminal: 1,
      detail: "Editing ExportService.cs",
      createdAgo: 48 * MINUTE,
      activeAgo: 10_000,
      status: makeStatus({ branch: "feature/NW-1482-csv-export" }),
    }),
    session(2, {
      name: "Helix Docs",
      cwd: src("helix-docs"),
      workspace: "helix",
      state: "idle",
      terminal: 2,
      createdAgo: 2 * HOUR,
      activeAgo: 2 * MINUTE,
      status: makeStatus({ model: "Sonnet 5.5", effort: "high", contextTokens: 42000, costUsd: 0.61 }),
    }),
    session(3, { name: "admin-web", cwd: src("admin-web"), workspace: "northwind", state: "asleep", createdAgo: 5 * HOUR, activeAgo: 2 * HOUR }),
    session(4, { name: "order-export-fix", cwd: src("api-server"), workspace: "northwind", state: "ended", createdAgo: 3 * DAY + HOUR, activeAgo: 3 * DAY }),
    session(5, { name: "tablet-sync-crash", cwd: src("tablet-app"), workspace: "northwind", state: "ended", createdAgo: 5 * DAY + 2 * HOUR, activeAgo: 5 * DAY }),
    session(6, { name: "docs-onboarding", cwd: src("docs-site"), workspace: "northwind", state: "done", createdAgo: 7 * DAY + 3 * HOUR, activeAgo: 7 * DAY }),
    session(7, { name: "viewer-web dark mode", cwd: src("viewer-web"), workspace: "northwind", state: "done", createdAgo: 2 * DAY + HOUR, activeAgo: 2 * DAY }),
    session(8, { name: "grading-flow-map", cwd: src("helix-grading"), workspace: "helix", state: "ended", createdAgo: DAY + 4 * HOUR, activeAgo: DAY }),
    session(9, { name: "rubric-export", cwd: src("helix-grading"), workspace: "helix", state: "asleep", createdAgo: 4 * HOUR, activeAgo: 3 * HOUR }),
    session(10, { name: "Reconcile Q3 invoices", cwd: src("ledgerly-app"), workspace: "ledgerly", state: "done", createdAgo: DAY + HOUR, activeAgo: DAY }),
    session(11, { name: "notes tidy", cwd: HOME, workspace: "general", state: "done", createdAgo: 20 * MINUTE, activeAgo: 2 * MINUTE }),
    session(12, { name: "laptop setup", cwd: HOME, workspace: "general", state: "ended", createdAgo: DAY + 2 * HOUR, activeAgo: DAY }),
  ];
}
