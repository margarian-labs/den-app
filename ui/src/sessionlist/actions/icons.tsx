/** The four action icons, copied from v1-interactive.html (the Actions section). */

export function GoalIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
      <path d="M4 14V2.5" />
      <path d="M4 3h7.5L10 6l1.5 3H4" />
    </svg>
  );
}

export function LoopIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
      <path d="M13 6.5A5 5 0 0 0 4.2 4.8L3 6.2" />
      <path d="M3 2.8v3.4h3.4" />
      <path d="M3 9.5a5 5 0 0 0 8.8 1.7L13 9.8" />
      <path d="M13 13.2V9.8H9.6" />
    </svg>
  );
}

export function RunIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
      <rect x="2" y="3" width="12" height="10" rx="1.8" />
      <path d="M5 6.6l2 1.6-2 1.6M8.6 10h2.6" />
    </svg>
  );
}

/** The chip icon of the command form's "Runs in" row, the mockup's FOLDER constant. */
export function FolderIcon() {
  return (
    <svg class="v17n-ico" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 4.2c0-.6.4-1 1-1h3.1l1.4 1.5H13c.6 0 1 .4 1 1v6.1c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1z" />
    </svg>
  );
}

export function ExportIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
      <path d="M8 2.5v7M5.2 6.8 8 9.6l2.8-2.8" />
      <path d="M3 11v1.5c0 .6.4 1 1 1h8c.6 0 1-.4 1-1V11" />
    </svg>
  );
}
