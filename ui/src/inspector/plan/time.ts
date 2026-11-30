const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A finished step's length, as the mockup writes it: 2m 10s. */
export function duration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes === 0 ? seconds + "s" : minutes + "m " + String(seconds).padStart(2, "0") + "s";
}

/** The live timer of the step in progress, as the mockup writes it: 0:48. */
export function running(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
}

/** Short relative time: now, 5m, 3h, 2d. */
export function relTime(ms: number, now = Date.now()): string {
  const age = now - ms;
  if (age < MINUTE) return "now";
  if (age < HOUR) return Math.floor(age / MINUTE) + "m";
  if (age < DAY) return Math.floor(age / HOUR) + "h";
  return Math.floor(age / DAY) + "d";
}
