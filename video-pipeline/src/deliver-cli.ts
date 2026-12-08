// npm run deliver -- DIR [--fail "message"]
//   DIR: folder with the rendered videos (the artifact of the render job): every *.mp4 is sent with its *.txt caption.
//   --fail MESSAGE: send "Video failed: MESSAGE" instead (the workflows use it when a job fails).
import fs from 'node:fs';
import path from 'node:path';
import { sendMessage, sendVideo } from './telegram.ts';

const tg = (process.env.TELEGRAM_BOT_TOKEN || '').trim(), chat = (process.env.TELEGRAM_CHAT_ID || '').trim();

async function main(argv: string[]) {
  if (!tg || !chat) throw new Error('TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are needed');
  const fail = argv.indexOf('--fail');
  if (fail >= 0) { await sendMessage(tg, chat, `Video failed: ${argv[fail + 1] || 'unknown error'}`); return; }
  const dir = argv[0];
  if (!dir || !fs.existsSync(dir)) throw new Error(`no such folder: ${dir}`);
  const files = (function walk(d: string): string[] { return fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])); })(dir)
    .filter(f => f.endsWith('.mp4')).sort(order);
  if (!files.length) throw new Error(`no videos in ${dir}`);
  for (const f of files) {
    const txt = f.replace(/\.mp4$/, '.txt');
    await sendVideo(tg, chat, f, fs.existsSync(txt) ? fs.readFileSync(txt, 'utf8') : path.basename(f));
    console.log('sent', f);
  }
}
// the result first, then today's mountain, the race room, the endless week (and the stashed ones by hand, in that order)
const ORDER = ['race-recap', 'mountain-pov', 'room-race', 'room-duel', 'room-photo', 'endless-tricks', 'daily-result', 'daily-teaser', 'endless-week'];
function order(a: string, b: string) { const k = (f: string) => ORDER.findIndex(t => path.basename(f).startsWith(t)); return k(a) - k(b); }

main(process.argv.slice(2)).catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
