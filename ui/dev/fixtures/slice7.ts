import type { AccountInfo, ClaudeConfig } from "../../src/ipc";
import { HOME, restSessions, scenario, src } from "./base";
import type { Scenario } from "./base";

const CLAUDE = HOME + "\\.claude";
const PROJECT = src("api-server");

const account = (id: string, name: string, configDir: string | null, email: string, plan: string): AccountInfo => ({
  id,
  name,
  configDir,
  signedIn: true,
  email,
  plan,
});

export function oneAccount(): AccountInfo[] {
  return [account("default", "Personal", null, "alex@example.com", "Max")];
}

export function twoAccounts(): AccountInfo[] {
  return [...oneAccount(), account("C:\\Users\\alex\\.claude-work", "Work", "C:\\Users\\alex\\.claude-work", "alex@northwind.example", "Team")];
}

export function threeAccounts(): AccountInfo[] {
  return [...twoAccounts(), { ...account("C:\\Users\\alex\\.claude-helix", "Helix", "C:\\Users\\alex\\.claude-helix", "alex@helix.example", "Pro"), signedIn: false }];
}

/** Claude Code's files for the default account and the api-server project, invented. */
export function claudeConfig(): ClaudeConfig {
  return {
    account: "default",
    files: [
      { scope: "managed", path: "C:\\Program Files\\ClaudeCode\\managed-settings.json", exists: false, error: null },
      { scope: "user", path: CLAUDE + "\\settings.json", exists: true, error: null },
      { scope: "project", path: PROJECT + "\\.claude\\settings.json", exists: true, error: null },
      { scope: "local", path: PROJECT + "\\.claude\\settings.local.json", exists: false, error: null },
      { scope: "state", path: HOME + "\\.claude.json", exists: true, error: null },
      { scope: "keybindings", path: CLAUDE + "\\keybindings.json", exists: true, error: null },
      { scope: "memory", path: CLAUDE + "\\CLAUDE.md", exists: true, error: null },
      { scope: "memory", path: PROJECT + "\\CLAUDE.md", exists: true, error: null },
      { scope: "memory", path: PROJECT + "\\AGENTS.md", exists: false, error: null },
    ],
    values: [
      { key: "autoCompactWindow", value: 600000, scope: "user", overriddenBy: null },
      { key: "idleCompaction", value: true, scope: "user", overriddenBy: null },
      { key: "cleanupPeriodDays", value: 30, scope: "user", overriddenBy: null },
      { key: "autoContinueAtUsageLimit", value: false, scope: "user", overriddenBy: null },
      { key: "autoMemoryEnabled", value: true, scope: "user", overriddenBy: "project" },
      { key: "autoMemoryEnabled", value: false, scope: "project", overriddenBy: null },
      { key: "env.CLAUDE_CODE_SUBAGENT_MODEL", value: "haiku", scope: "user", overriddenBy: null },
      { key: "outputStyle", value: "Explanatory", scope: "user", overriddenBy: null },
      { key: "remoteControlAtStartup", value: false, scope: "user", overriddenBy: null },
    ],
    hooks: [
      { event: "Stop", matcher: null, command: "node C:\\Users\\alex\\.claude\\hooks\\notify.js", scope: "user" },
      { event: "PreToolUse", matcher: "Bash", command: "node C:\\Users\\alex\\.claude\\hooks\\guard.js", scope: "user" },
      { event: "PostToolUse", matcher: "Edit|Write", command: "dotnet format --verify-no-changes", scope: "project" },
    ],
    mcp: [
      { name: "github", scope: "user", kind: "http" },
      { name: "notes", scope: "user", kind: "stdio" },
      { name: "northwind-db", scope: "project", kind: "stdio" },
    ],
    plugins: [
      { name: "commit-helper@northwind-tools", enabled: true, scope: "user" },
      { name: "csv-tools@northwind-tools", enabled: false, scope: "user" },
    ],
    folders: [
      { kind: "skills", scope: "user", path: CLAUDE + "\\skills", names: ["release-notes", "csv-check", "pr-text"] },
      { kind: "commands", scope: "project", path: PROJECT + "\\.claude\\commands", names: ["migrate", "seed"] },
      { kind: "agents", scope: "user", path: CLAUDE + "\\agents", names: ["code-review", "explore-db"] },
      { kind: "outputStyles", scope: "user", path: CLAUDE + "\\output-styles", names: ["Short"] },
    ],
    permissions: [
      { scope: "user", kind: "allow", rule: "Bash(dotnet build:*)" },
      { scope: "user", kind: "allow", rule: "Read" },
      { scope: "project", kind: "ask", rule: "Bash(dotnet ef database update:*)" },
      { scope: "project", kind: "deny", rule: "Read(./secrets/**)" },
    ],
  };
}

export const settings = (): Scenario => scenario(restSessions(), { accounts: oneAccount(), claudeConfig: claudeConfig() });
export const acct1 = (): Scenario => scenario(restSessions(), { accounts: oneAccount() });
export const acct2 = (): Scenario => scenario(restSessions(), { accounts: twoAccounts() });
export const acct3 = (): Scenario => scenario(restSessions(), { accounts: threeAccounts() });
export const ccfiles = (): Scenario => scenario(restSessions(), { accounts: twoAccounts(), claudeConfig: claudeConfig() });
