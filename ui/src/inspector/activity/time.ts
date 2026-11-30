const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The mockup's activity time: now, 5m, 3h, 2d. */
export function agoShort(at: number, now = Date.now()): string {
  const age = Math.max(0, now - at);
  if (age < MINUTE) return "now";
  if (age < HOUR) return Math.floor(age / MINUTE) + "m";
  if (age < DAY) return Math.floor(age / HOUR) + "h";
  return Math.floor(age / DAY) + "d";
}
