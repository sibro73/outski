// The evening message: how many real people played today (see stats-cli.ts).
export const ZONE = 'Europe/Zurich';

export interface PlayerStats { date: string; zone: string; from: string; to: string; players: number; newPlayers: number; dailyPlayers: number; endlessPlayers: number }

/** Today's date in Zurich as YYYY-MM-DD. */
export function zurichToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function statsMessage(s: PlayerStats): string {
  const day = new Intl.DateTimeFormat('de-CH', { timeZone: ZONE, weekday: 'long', day: 'numeric', month: 'numeric', year: 'numeric' }).format(new Date(`${s.date}T12:00:00Z`));
  const until = new Intl.DateTimeFormat('de-CH', { timeZone: ZONE, hour: '2-digit', minute: '2-digit' }).format(new Date(s.to));
  const who = s.players === 1 ? 'echte Person hat' : 'echte Personen haben';
  return [
    `🎿 Outski – ${day}`,
    `${s.players} ${who} heute gespielt (bis ${until} Uhr).`,
    `Neu: ${s.newPlayers} · Daily: ${s.dailyPlayers} · Endless: ${s.endlessPlayers}`,
  ].join('\n');
}
