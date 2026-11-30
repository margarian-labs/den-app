import type { NeedsRequest, SessionInfo } from "../../src/ipc";
import { HOME, MINUTE, makeStatus, restSessions, scenario, session, src, workspaces } from "./base";
import type { AddedRow } from "../../src/ipc";
import type { Scenario } from "./base";
import { agents, btw, busy, chain, chrome, goal, handoff, handoffask, insp, inspempty, loop } from "./slice6";
import { acct1, acct2, acct3, ccfiles, settings } from "./slice7";

export type { Scenario } from "./base";

const withNeeds = (name: string, folder: string, workspace: string, request: NeedsRequest): SessionInfo[] => [
  ...restSessions(),
  session(13, {
    name,
    cwd: src(folder),
    workspace,
    state: "needsYou",
    terminal: 3,
    request,
    seen: false,
    createdAgo: 30 * MINUTE,
    activeAgo: 20_000,
    status: makeStatus(),
  }),
];

const changeFirstRunning = (patch: Partial<SessionInfo>): SessionInfo[] =>
  restSessions().map((s) => (s.terminal === 1 ? { ...s, ...patch } : s));

const reload = (): SessionInfo[] =>
  restSessions().map((s) =>
    s.name === "viewer-web dark mode"
      ? { ...s, state: "idle", terminal: 3, lastActive: Date.now() - 5 * MINUTE, status: makeStatus({ contextTokens: 31000, costUsd: 0.4 }) }
      : s,
  );

const manyNames = [
  "CSV export for orders",
  "Investigate why the nightly order export job times out on large tenants and fix it",
  "admin-web",
  "Refactor the CSV writer to stream rows instead of buffering the whole file in memory",
  "Helix Docs",
  "Write the migration guide for the new grading rubric format and update every example",
  "grading-flow-map",
  "Reconcile Q3 invoices",
  "Add retry with backoff to the tablet sync client and cover the offline cases in tests",
  "notes tidy",
  "Find every place the viewer-web build reads the old API base URL and switch it to the new one",
  "laptop setup",
];
const manyHomes = [
  { cwd: src("api-server"), workspace: "northwind" },
  { cwd: src("helix-docs"), workspace: "helix" },
  { cwd: src("ledgerly-app"), workspace: "ledgerly" },
  { cwd: HOME, workspace: "general" },
];
const manyStates = ["working", "idle", "done", "idle"] as const;

const many = (): SessionInfo[] =>
  manyNames.map((name, i) =>
    session(i + 1, {
      name,
      ...manyHomes[i % manyHomes.length]!,
      state: manyStates[i % manyStates.length]!,
      terminal: i + 1,
      createdAgo: (i + 1) * 15 * MINUTE,
      activeAgo: (i + 1) * MINUTE,
      status: makeStatus({ contextTokens: 20000 + i * 9000 }),
    }),
  );

const onlyGeneral = [workspaces[0]!];

const added = (fail: boolean): AddedRow[] => [
  { id: `${HOME}\\.claude\\settings.json#cleanupPeriodDays`, name: "cleanupPeriodDays in settings.json", detail: "Den set 45 (it was 30).", canUndo: true },
  { id: `${src("api-server")}\\.claude\\settings.local.json#outputStyle`, name: "outputStyle in api-server's settings.local.json", detail: "Den set Explanatory (it was not set).", canUndo: true },
  ...(fail ? [{ id: `${HOME}\\.claude\\settings.json#model`, name: "model in settings.json", detail: "Changed after Den set it, so Den leaves it.", canUndo: false }] : []),
];

const firstStart = (patch: (s: Scenario) => void) => (): Scenario => {
  const s = scenario([]);
  patch(s);
  return s;
};

export const scenarios: Record<string, () => Scenario> = {
  rest: () => scenario(restSessions()),
  nofind: firstStart((s) => {
    s.snapshot.claude = null;
  }),
  welcome: firstStart((s) => {
    s.snapshot.settings.seen.welcome = false;
  }),
  hooksblocked: () => scenario(restSessions(), { hooksBlocked: [1] }),
  uninstall: () => scenario([], { uninstall: { rows: added(false), denDir: `${HOME}\\AppData\\Roaming\\Den`, denBytes: 12_582_912 } }),
  uninstallfail: () => scenario([], { uninstall: { rows: added(true), denDir: `${HOME}\\AppData\\Roaming\\Den`, denBytes: 12_582_912 } }),
  needs: () =>
    scenario(
      withNeeds("Migrate export columns", "api-server", "northwind", {
        kind: "permission",
        tool: "Bash",
        command: "dotnet ef database update",
        reason: "Apply the AddExportColumns migration",
      }),
    ),
  askq: () =>
    scenario(
      withNeeds("Pick export format", "helix-docs", "helix", {
        kind: "question",
        question: "Which export format?",
        options: ["CSV", "Excel (.xlsx)", "JSON"],
        multi: false,
      }),
    ),
  askmulti: () =>
    scenario(
      withNeeds("Pick export columns", "helix-docs", "helix", {
        kind: "question",
        question: "Which columns?",
        options: ["Order id", "Customer", "Total", "Status"],
        multi: true,
      }),
    ),
  empty: () => scenario([], { workspaces: onlyGeneral }),
  asleep: () => scenario(changeFirstRunning({ state: "asleep", terminal: null, detail: null, status: null })),
  ended: () => scenario(changeFirstRunning({ state: "ended", detail: null })),
  error: () => scenario(changeFirstRunning({ state: "error", detail: "Claude Code stopped with an error" })),
  many: () => scenario(many()),
  reload: () => scenario(reload()),
  nostatus: () => scenario(restSessions().map((s) => ({ ...s, status: null }))),
  update: () => scenario(restSessions(), { update: { version: "0.6.0", notes: null, date: null } }),
  fail: () => scenario([], { workspaces: onlyGeneral, failNew: "Claude Code was not found" }),
  slow: () => scenario(restSessions(), { delayMs: 800 }),
  insp,
  settings,
  acct1,
  acct2,
  acct3,
  ccfiles,
  inspempty,
  agents,
  btw,
  busy,
  chain,
  handoffask,
  handoff,
  chrome,
  goal,
  loop,
};
