// The morning message: how many real people played yesterday (see stats-cli.ts).
export const ZONE = 'Europe/Zurich';

export interface PlayerStats { date: string; zone: string; from: string; to: string; players: number; newPlayers: number; dailyPlayers: number; endlessPlayers: number }

/** Today's date in Zurich as YYYY-MM-DD. */
export function zurichToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Yesterday's date in Zurich as YYYY-MM-DD (the day the morning message is about). */
export function zurichYesterday(now = new Date()): string {
  const d = new Date(`${zurichToday(now)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function statsMessage(s: PlayerStats): string {
  const day = new Intl.DateTimeFormat('de-CH', { timeZone: ZONE, weekday: 'long', day: 'numeric', month: 'numeric', year: 'numeric' }).format(new Date(`${s.date}T12:00:00Z`));
  // the whole day (the morning message) or only until now (a manual run for today)
  const partial = zurichToday(new Date(s.to)) === s.date;
  const until = new Intl.DateTimeFormat('de-CH', { timeZone: ZONE, hour: '2-digit', minute: '2-digit' }).format(new Date(s.to));
  const who = s.players === 1 ? 'echte Person hat' : 'echte Personen haben';
  return [
    `🎿 Outski – ${day}`,
    `${s.players} ${who} gespielt${partial ? ` (bis ${until} Uhr)` : ''}.`,
    `Neu: ${s.newPlayers} · Daily: ${s.dailyPlayers} · Endless: ${s.endlessPlayers}`,
  ].join('\n');
}
