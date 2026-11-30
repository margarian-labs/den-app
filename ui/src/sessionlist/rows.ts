import type { SessionInfo, WorkspaceInfo } from "../ipc";
import { rowOfTerminal, type AppState } from "../state/store";

export function openRows(s: AppState): SessionInfo[] {
  return s.tabs.map((id) => rowOfTerminal(id, s)).filter((row): row is SessionInfo => row !== undefined);
}

export function closedRows(s: AppState): SessionInfo[] {
  return Object.values(s.sessions)
    .filter((row) => row.terminal === null)
    .sort((a, b) => b.lastActive - a.lastActive)
    .slice(0, 8);
}

export function visible(rows: SessionInfo[], workspaces: WorkspaceInfo[], query: string): SessionInfo[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((row) => {
    const name = (row.name ?? "Untitled session").toLowerCase();
    const workspace = (workspaces.find((w) => w.id === row.workspace)?.name ?? "").toLowerCase();
    return name.includes(q) || workspace.includes(q) || row.cwd.toLowerCase().includes(q);
  });
}

export function workspaceOf(workspaces: WorkspaceInfo[], id: string): WorkspaceInfo | undefined {
  return workspaces.find((w) => w.id === id);
}

export function relTime(at: number, now = Date.now()): string {
  const seconds = Math.floor((now - at) / 1000);
  if (seconds < 60) return "now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + "m";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + "h";
  return Math.floor(hours / 24) + "d";
}
