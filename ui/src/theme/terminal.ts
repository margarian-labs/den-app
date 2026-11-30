/** The terminal colours each theme should use, read from the mockup's `.v17-term` under that theme.
 *  Cursor follows the mockup's terminal caret (`fg` in every theme); selection is the theme's
 *  documented selection colour (#264F78 on the dark themes, per-theme light blues on Light/Paper/Frost). */

export interface TerminalTheme {
  background: string;
  foreground: string;
  cursor: string;
  selectionBackground: string;
}

const DARK_SELECTION = "#264F78";
const PANELS: Record<string, { bg: string; fg: string; sel?: string }> = {
  dark: { bg: "#0f0f0f", fg: "#ececec" },
  black: { bg: "#020202", fg: "#ececec" },
  midnight: { bg: "#060E20", fg: "#E8ECF3" },
  forest: { bg: "#021309", fg: "#E8EEEA" },
  plum: { bg: "#170919", fg: "#EFEAF0" },
  light: { bg: "#ffffff", fg: "#000000", sel: "#DEEAF8" },
  paper: { bg: "#ffffff", fg: "#000000", sel: "#DEEAF8" },
  frost: { bg: "#ffffff", fg: "#000000", sel: "#BDC7D3" },
};

export function terminalTheme(theme: string): TerminalTheme {
  const p = PANELS[theme] ?? PANELS.dark;
  return {
    background: p.bg,
    foreground: p.fg,
    cursor: p.fg,
    selectionBackground: p.sel ?? DARK_SELECTION,
  };
}
