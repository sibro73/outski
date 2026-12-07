// npm run stats [-- --date YYYY-MM-DD] [--dry-run]
//   Sends "how many real people played" on a Zurich calendar day (default yesterday, the whole day) to Telegram.
//   Used by .github/workflows/daily-players.yml every morning at 07:00 Zurich time (started by scheduler/).
//   --dry-run: only print the message.
import { wakeBackend } from './board.ts';
import { type PlayerStats, statsMessage, zurichYesterday, ZONE } from './stats.ts';
import { sendMessage } from './telegram.ts';

const env = (k: string) => (process.env[k] || '').trim();

async function main(argv: string[]) {
  const dry = argv.includes('--dry-run');
  const di = argv.indexOf('--date'), date = di >= 0 ? argv[di + 1] : zurichYesterday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('--date must be YYYY-MM-DD');
  const base = env('BACKEND_URL').replace(/\/$/, ''), token = env('VIDEO_API_TOKEN');
  if (!base || !token) throw new Error('BACKEND_URL and VIDEO_API_TOKEN are needed');
  const tg = env('TELEGRAM_BOT_TOKEN'), chat = env('TELEGRAM_CHAT_ID');
  if (!dry && (!tg || !chat)) throw new Error('TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are needed (or --dry-run)');

  await wakeBackend(base);
  const url = `${base}/api/video/players/${date}?zone=${encodeURIComponent(ZONE)}`;
  const r = await fetch(url, { headers: { 'X-Video-Token': token }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${url}: ${r.status}${r.status === 401 || r.status === 404 ? ' (VIDEO_API_TOKEN wrong or not set on the server, or backend not deployed yet)' : ''}`);
  const text = statsMessage(await r.json() as PlayerStats);
  console.log(text);
  if (!dry) await sendMessage(tg, chat, text);
}

main(process.argv.slice(2)).catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
