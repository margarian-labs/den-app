/** What the terminal sends for a key, or `null` to leave the key to xterm.js. */
export function translate(event: KeyboardEvent): string | null {
  const only = (ctrl: boolean, shift: boolean) =>
    event.ctrlKey === ctrl && event.shiftKey === shift && !event.altKey && !event.metaKey;
  if (event.key === "Enter" && only(false, true)) {
    return "\x1b\r";
  }
  if (event.code === "Slash" && only(true, false)) {
    return "\x1f";
  }
  return null;
}
