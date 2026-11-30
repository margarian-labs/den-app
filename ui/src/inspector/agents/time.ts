/** Short running time: 20s, 1m, 1h 12m. */
export function durationText(started: number, ended: number | null, now = Date.now()): string {
  const seconds = Math.max(0, Math.round(((ended ?? now) - started) / 1000));
  if (seconds < 60) return seconds + "s";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + "m";
  return Math.floor(minutes / 60) + "h " + (minutes % 60) + "m";
}

/** 21100 -> 21.1k, 1048576 -> 1.0M. */
export function tokenText(value: number): string {
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(1) + "M";
  if (value >= 1000) return (value / 1000).toFixed(1) + "k";
  return String(value);
}

/** The model chip's colour class, as the mockup colours Haiku and Sonnet. */
export function modelClass(model: string | null): string {
  if (model === null) return "";
  if (model.startsWith("Haiku")) return " v17i-mod-haiku";
  if (model.startsWith("Sonnet")) return " v17i-mod-sonnet";
  return "";
}
