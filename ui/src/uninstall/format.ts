/** The size of Den's folder as the row detail: MB with one decimal, KB under 1 MB. */
export function sizeText(bytes: number): string {
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

/** The setup rows that are ticked, as their ids. */
export function pickedIds(rows: { id: string; canUndo: boolean }[], ticks: boolean[]): string[] {
  return rows.filter((row, index) => row.canUndo && ticks[index] === true).map((row) => row.id);
}
