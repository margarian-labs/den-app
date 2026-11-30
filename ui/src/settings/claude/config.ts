import { useEffect, useState } from "preact/hooks";
import type { CcValue, ClaudeConfig } from "../../ipc";
import { readClaudeConfig, writeClaudeConfig } from "../../ipc";
import { getState, rowOfTerminal, useStore } from "../../state/store";

export interface ClaudeConfigData {
  /** The selected session's folder; null on the start page. */
  cwd: string | null;
  config: ClaudeConfig | null;
  /** The last read or write that failed, as the core said it. */
  error: string | null;
  /** Writes one key to the user scope, reads the files again, and answers the backup's path (null for a new file). */
  write: (key: string, value: unknown) => Promise<string | null>;
}

/** Claude Code's own files for the selected session's folder, re-read on every change and after each write. */
export function useClaudeConfig(): ClaudeConfigData {
  const cwd = useStore((s) => (s.selected === null ? null : rowOfTerminal(s.selected, s)?.cwd ?? null));
  const rev = useStore((s) => s.claudeConfigRev);
  const [config, setConfig] = useState<ClaudeConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    readClaudeConfig(null, cwd)
      .then((next) => {
        if (!live) return;
        setConfig(next);
        setError(null);
      })
      .catch((failure: unknown) => {
        if (live) setError(String(failure));
      });
    return () => {
      live = false;
    };
  }, [cwd, rev]);

  const write = async (key: string, value: unknown): Promise<string | null> => {
    try {
      const backup = await writeClaudeConfig(null, cwd, { scope: "user", key, value });
      setConfig(await readClaudeConfig(null, cwd));
      setError(null);
      return backup;
    } catch (failure) {
      setError(String(failure));
      return null;
    }
  };

  return { cwd, config, error, write };
}

/** The `values` entry that wins for `key`. */
export function winnerOf(config: ClaudeConfig, key: string): CcValue | undefined {
  return config.values.find((value) => value.key === key && value.overriddenBy === null);
}

/** `autoContinueAtUsageLimit` is read from the user scope alone. */
export function userOnly(key: string): boolean {
  return key === "autoContinueAtUsageLimit";
}

/** The scope chip by a row's label; Den writes the user scope, so the chip names it. */
export function chipsFor(key: string): string {
  return userOnly(key) ? "User only" : "User";
}

const dirname = (path: string): string => path.slice(0, Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")));

/** The account's own folder (`~/.claude`), taken from the user-scope settings file. */
export function configDir(config: ClaudeConfig): string | null {
  const user = config.files.find((file) => file.scope === "user");
  return user ? dirname(user.path) : null;
}

/** "User" for a file in the account's own folder, else "Project". */
export function memoryScope(config: ClaudeConfig, path: string): string {
  const dir = configDir(config);
  return dir !== null && path.toLowerCase().startsWith(dir.toLowerCase()) ? "User" : "Project";
}

/** "Northwind\\api-server\\CLAUDE.md" for a project file; the full path for a user-scope one. */
export function displayPath(config: ClaudeConfig, path: string): string {
  const dir = configDir(config);
  if (dir !== null && path.toLowerCase().startsWith(dir.toLowerCase())) return path;
  const home = getState().cwd.toLowerCase();
  let best: { workspace: string; folder: string } | null = null;
  for (const workspace of getState().workspaces) {
    for (const folder of workspace.folders) {
      if (!folder || folder.toLowerCase() === home) continue;
      if (!path.toLowerCase().startsWith(folder.toLowerCase() + "\\")) continue;
      if (best !== null && best.folder.length >= folder.length) continue;
      best = { workspace: workspace.name, folder };
    }
  }
  if (best === null) return path;
  const base = best.folder.slice(Math.max(best.folder.lastIndexOf("\\"), best.folder.lastIndexOf("/")) + 1);
  return best.workspace + "\\" + base + "\\" + path.slice(best.folder.length + 1);
}

/** The amber line under a row when another file overrides the user's value. */
export function overrideNote(config: ClaudeConfig, key: string): string | null {
  const winner = winnerOf(config, key);
  if (!winner || winner.scope === "user") return null;
  const file = config.files.find((candidate) => candidate.scope === winner.scope);
  if (file) return `Set in ${displayPath(config, file.path)}, which wins.`;
  if (winner.scope === "project") return "Set in this project's settings, which win over yours.";
  if (winner.scope === "local") return "Set in this project's local settings, which win over yours.";
  if (winner.scope === "managed") return "Set in your managed settings, which win over yours.";
  if (winner.scope === "state") return "Set in Claude Code's state file, which wins.";
  return `Set in the ${winner.scope} settings, which win over yours.`;
}
