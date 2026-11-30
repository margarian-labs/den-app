import * as ipc from "../ipc";
import type { Answer, SettingsPatch, TerminalId } from "../ipc";
import { getState, type Look, rowOfTerminal, setState } from "./store";

let size = { cols: 120, rows: 30 };

/** The centre reports the terminal size it fits, so new sessions start at the right size. */
export function setTerminalSize(cols: number, rows: number): void {
  size = { cols, rows };
}

const failed = (error: unknown) => setState({ error: String(error) });

export function selectTab(id: TerminalId | null): void {
  setState({ selected: id, overlay: null, error: null });
  const row = id === null ? undefined : rowOfTerminal(id);
  if (row && !row.seen) void ipc.markSeen(row.claudeSessionId).catch(() => undefined);
  void ipc.setFront(row?.claudeSessionId ?? null).catch(() => undefined);
}

export function openStart(): void {
  selectTab(null);
}

export async function closeTab(id: TerminalId): Promise<void> {
  const row = rowOfTerminal(id);
  if (row && row.state !== "ended" && row.state !== "asleep") await ipc.killTerminal(id).catch(failed);
  await ipc.forgetTerminal(id).catch(() => undefined);
  setState((s) => {
    const at = s.tabs.indexOf(id);
    const tabs = s.tabs.filter((tab) => tab !== id);
    const selected = s.selected === id ? (tabs[Math.min(at, tabs.length - 1)] ?? null) : s.selected;
    return { tabs, selected };
  });
}

/** `worktree`: start in a new git worktree ("" lets Claude Code name it). */
export async function startSession(cwd: string, prompt: string | null, worktree: string | null = null): Promise<boolean> {
  try {
    const started = await ipc.newSession({ cwd, prompt, worktree, ...size });
    setState((s) => ({ tabs: s.tabs.includes(started.id) ? s.tabs : [...s.tabs, started.id], selected: started.id, error: null }));
    return true;
  } catch (error) {
    failed(error);
    return false;
  }
}

export async function resume(claudeSessionId: string): Promise<void> {
  const row = getState().sessions[claudeSessionId];
  if (row?.terminal != null && row.state !== "ended") {
    selectTab(row.terminal);
    return;
  }
  try {
    const started = await ipc.resumeSession(claudeSessionId, size.cols, size.rows);
    setState((s) => ({ tabs: s.tabs.includes(started.id) ? s.tabs : [...s.tabs, started.id], selected: started.id, overlay: null, error: null }));
  } catch (error) {
    failed(error);
  }
}

export function answer(id: TerminalId, reply: Answer): Promise<void> {
  return ipc.answerSession(id, reply).catch(failed);
}

let saving: ReturnType<typeof setTimeout> | undefined;

export function setLook(patch: Partial<Look>): void {
  setState((s) => ({ look: { ...s.look, ...patch } }));
  clearTimeout(saving);
  saving = setTimeout(() => void ipc.saveUi(getState().look).catch(() => undefined), 400);
}

export function toggleWorkspace(id: string): void {
  const open = getState().look.openWorkspaces ?? [];
  setLook({ openWorkspaces: open.includes(id) ? open.filter((w) => w !== id) : [...open, id] });
}

/** Opens Settings on one pane (the mockup's `data-g`). */
export function openSettings(pane = "general"): void {
  setState({ overlay: { kind: "settings", pane } });
}

/** Saves part of Den's options; the core answers with a `settings` event. */
export function saveSettings(patch: SettingsPatch): Promise<void> {
  return ipc
    .setSettings(patch)
    .then((settings) => setState({ settings }))
    .catch(failed);
}

export function closeOverlay(): void {
  if (getState().overlay) setState({ overlay: null });
}
