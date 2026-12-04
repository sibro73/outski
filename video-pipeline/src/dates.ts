// Days and ISO weeks in UTC, exactly like the game (game/src/util.js) and the server (GameClock).

export const DAY_MS = 864e5;
const pad = (n: number) => String(n).padStart(2, '0');

/** "YYYY-MM-DD" of a UTC date. */
export function dayKey(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function parseDay(s: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`not a date (YYYY-MM-DD): ${s}`);
  const d = new Date(s + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || dayKey(d) !== s) throw new Error(`not a date: ${s}`);
  return d;
}

export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY_MS);

/** ISO week "YYYY-Www" of a day. */
export function isoWeek(dt: Date): string {
  const d = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const y = d.getUTCFullYear(), w = Math.ceil(((d.getTime() - Date.UTC(y, 0, 1)) / DAY_MS + 1) / 7);
  return `${y}-W${pad(w)}`;
}

/** "Mountain #n": day 1 = 2026-12-01 (game/src/util.js DAYNUM). */
export function dayNum(d: Date): number {
  return Math.max(1, Math.round((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(2026, 11, 1)) / DAY_MS) + 1);
}

/** Days since 2026-12-01 (0 = the first day of the game), for the hook rotation. */
export const dayIndex = (d: Date) => dayNum(d) - 1;

export function todayUtc(): Date {
  return parseDay(dayKey(new Date()));
}
