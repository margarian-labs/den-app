import { resume } from "./state/actions";

declare global {
  interface Window {
    /** The app calls this with the window's shown state. */
    denWindow?: (shown: boolean) => void;
    /** One [performance.now(), shown] pair per call, for tests. */
    denWindowLog?: [number, boolean][];
    /** The app calls this when a notification is clicked: open that session's tab. */
    denOpenSession?: (claudeSessionId: string) => void;
  }
}

export function installWindowState(): void {
  window.denWindow = (shown: boolean) => {
    document.documentElement.classList.toggle("den-paused", !shown);
    document.documentElement.dataset.denWindow = shown ? "shown" : "hidden";
    (window.denWindowLog ??= []).push([performance.now(), shown]);
  };
  document.documentElement.dataset.denWindow = "shown";
  window.denOpenSession = (claudeSessionId: string) => void resume(claudeSessionId);
}
