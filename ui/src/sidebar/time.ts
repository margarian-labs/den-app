const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Short relative time: now, 5m, 3h, 2d. */
export function relTime(ms: number, now = Date.now()): string {
  const age = now - ms;
  if (age < MINUTE) return "now";
  if (age < HOUR) return Math.floor(age / MINUTE) + "m";
  if (age < DAY) return Math.floor(age / HOUR) + "h";
  return Math.floor(age / DAY) + "d";
}
