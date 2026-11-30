import type { ActivityRow, AgentRow, Artifact, BtwRow, FileRow, Inspector, JobInfo, Plan, PlanStep } from "../../src/ipc";
import { MINUTE, src } from "./base";

const empty = (claudeSessionId: string): Inspector => ({
  claudeSessionId,
  rev: 1,
  plan: null,
  goal: null,
  loopEvery: null,
  activity: [],
  files: [],
  artifacts: [],
  agents: [],
  jobs: [],
  btw: [],
});

export const emptyInspector = (claudeSessionId: string): Inspector => empty(claudeSessionId);

export function plan(): Plan {
  const now = Date.now();
  const step = (id: string, text: string, status: string, startedAgo: number | null, endedAgo: number | null): PlanStep => ({
    id,
    text,
    status,
    started: startedAgo === null ? null : now - startedAgo,
    ended: endedAgo === null ? null : now - endedAgo,
  });
  return {
    name: "CSV export for orders (NW-1482)",
    steps: [
      step("1", "Map the export fields", "completed", 52 * MINUTE, 50 * MINUTE),
      step("2", "Add the CSV writer", "completed", 50 * MINUTE, 44 * MINUTE),
      step("3", "Wire the endpoint", "in_progress", 12 * MINUTE, null),
      step("4", "Write tests", "pending", null, null),
      step("5", "Build and run the tests", "pending", null, null),
    ],
  };
}

const activity = (): ActivityRow[] => {
  const now = Date.now();
  const row = (id: number, minutesAgo: number, kind: string, title: string, detail: string | null): ActivityRow => ({
    id,
    at: now - minutesAgo * MINUTE,
    kind,
    title,
    detail,
  });
  return [
    row(1, 0, "allowed", "Asked permission", "dotnet ef database update"),
    row(2, 1, "tool", "Bash dotnet build", "succeeded"),
    row(3, 2, "edit", "Edit ExportController.cs", "+12 -2"),
    row(4, 4, "edit", "Edit ExportService.cs", "+42 -7"),
    row(5, 6, "tool", "Read OrderDto.cs", "48 lines"),
    row(6, 9, "turn", "Turn", "4 files read, 2 edits"),
    row(7, 14, "prompt", "Prompt", "add a CSV export for orders"),
    row(8, 24, "error", "Bash dotnet test", "2 failed"),
  ];
};

const files = (): FileRow[] => [
  { path: "src/Orders/ExportService.cs", added: 42, removed: 7 },
  { path: "src/Api/Endpoints/ExportController.cs", added: 12, removed: 2 },
  { path: "src/Orders/CsvWriter.cs", added: 31, removed: 0 },
  { path: "src/Data/Migrations/AddExportColumns.cs", added: 5, removed: 0 },
];

const artifacts = (): Artifact[] => [{ title: "Order export report", url: "https://claude.ai/artifacts/nw-1482-order-export" }];

export function fullInspector(claudeSessionId: string): Inspector {
  return { ...empty(claudeSessionId), plan: plan(), activity: activity(), files: files(), artifacts: artifacts() };
}

export function goalInspector(claudeSessionId: string): Inspector {
  return { ...empty(claudeSessionId), goal: "all tests in api-server pass", plan: plan() };
}

export function loopInspector(claudeSessionId: string): Inspector {
  return { ...empty(claudeSessionId), loopEvery: "10m", plan: plan() };
}

export function agentsInspector(claudeSessionId: string): Inspector {
  const now = Date.now();
  const agents: AgentRow[] = [
    {
      id: "ag-1",
      kind: "subagent",
      name: "Explore",
      model: "Haiku 5.5",
      state: "running",
      now: 'Grep "OrderDto" in src/',
      started: now - MINUTE,
      ended: null,
      tokens: 21100,
    },
    { id: "ag-2", kind: "subagent", name: "code-review", model: "Opus 5.5", state: "done", now: null, started: now - 4 * MINUTE, ended: now - MINUTE, tokens: 59100 },
    { id: "ag-3", kind: "shell", name: "npm test", model: null, state: "running", now: "12 passed", started: now - 5 * MINUTE, ended: null, tokens: null },
  ];
  const jobs: JobInfo[] = [
    {
      id: 41,
      claudeSessionId,
      command: "dotnet watch run",
      cwd: src("api-server"),
      running: true,
      exitCode: null,
      started: now - 22 * MINUTE,
      ended: null,
      bytes: 20480,
    },
  ];
  return { ...empty(claudeSessionId), agents, jobs };
}

export function btwInspector(claudeSessionId: string): Inspector {
  const now = Date.now();
  const btw: BtwRow[] = [
    { id: 3, question: "does the export run inside a transaction?", answer: null, at: now - 20_000 },
    { id: 2, question: "which file holds the export mapping?", answer: "src/Orders/ExportMapping.cs. The CSV column order is set in BuildColumns() at line 31.", at: now - 5 * MINUTE },
    { id: 1, question: "is the migration safe to rerun?", answer: "Yes. It only adds a nullable column and checks if it exists first.", at: now - 12 * MINUTE },
  ];
  return { ...empty(claudeSessionId), btw };
}
