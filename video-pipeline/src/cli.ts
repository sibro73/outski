// npm run video -- --type daily-result|daily-teaser|endless-week [--date YYYY-MM-DD] [--dry-run] [--offline]
//   --date     daily-result: the day (default today), daily-teaser: the day of the new mountain (default tomorrow),
//              endless-week: a day after the week (default today: the week of yesterday)
//   --dry-run  no Telegram (the CI render job uses it; the deliver job sends in the morning)
//   --offline  no backend: mock riders only (local tests)
//   --out DIR  default out/<date>; --size 720x1280 (render size, scaled to 1080x1920); --riders N (default 100); --no-voice
// Writes <type>.mp4, <type>.txt (caption + hashtags) and <type>.json (facts, script, timings).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchBoard, mergeBoard, wakeBackend, type BackendBoard, type Mode, type Rider } from './board.ts';
import { fitSize, probe, startEncoder } from './compose.ts';
import { addDays, dayKey, dayNum, isoWeek, parseDay, todayUtc } from './dates.ts';
import { acceptance } from './checks.ts';
import { buildGame, initVideo, mocks, openReplay, renderFrames, simulate } from './game.ts';
import { captionText, makeScript, spoken, type Facts, type VideoType } from './script.ts';
import { sendVideo } from './telegram.ts';
import { speak, timeline, writeWav } from './tts.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export interface Options { type: VideoType; date?: string; dryRun: boolean; offline: boolean; out?: string; size: string; riders: number; voice: boolean; }

export function parseArgs(argv: string[]): Options {
  const o: Options = { type: 'daily-result', dryRun: false, offline: false, size: '720x1280', riders: 100, voice: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${a} needs a value`); return v; };
    if (a === '--type') o.type = next() as VideoType;
    else if (a === '--date') o.date = next();
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--offline') o.offline = true;
    else if (a === '--out') o.out = next();
    else if (a === '--size') o.size = next();
    else if (a === '--riders') o.riders = Number(next());
    else if (a === '--no-voice') o.voice = false;
    else throw new Error(`unknown option ${a}`);
  }
  if (!['daily-result', 'daily-teaser', 'endless-week'].includes(o.type)) throw new Error(`unknown --type ${o.type}`);
  if (!/^\d+x\d+$/.test(o.size)) throw new Error('--size like 720x1280');
  return o;
}

const env = (k: string) => (process.env[k] || '').trim();

export async function run(o: Options, log = (s: string) => console.log(s)): Promise<{ mp4: string; txt: string; json: string }> {
  const t0 = Date.now(), step = (s: string) => log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s] ${s}`);
  const day = o.date ? parseDay(o.date) : o.type === 'daily-teaser' ? addDays(todayUtc(), 1) : todayUtc();
  const key = dayKey(day), outDir = path.resolve(o.out || path.join(HERE, '..', 'out', key));
  fs.mkdirSync(outDir, { recursive: true });
  const M = await mocks();
  step(`${o.type} for ${key} → ${outDir}`);

  // ---------- 1. data ----------
  const base = env('BACKEND_URL').replace(/\/$/, ''), token = env('VIDEO_API_TOKEN');
  if (!o.offline && (!base || !token)) throw new Error('BACKEND_URL and VIDEO_API_TOKEN are needed (or --offline for mock riders only)');
  if (!o.offline) { step(`waking the backend ${base}`); await wakeBackend(base, 90, s => step(s)); }
  const board = async (mode: Mode, k: string): Promise<Rider[]> => {
    const real: BackendBoard['entries'] = o.offline ? [] : (await fetchBoard(base, token, mode, k)).entries;
    const rs = await mergeBoard(mode, k, real);
    step(`${mode} ${k}: ${real.length} real riders (${rs.filter(r => r.trace).length} with a trace), ${rs.filter(r => r.isFake).length} mock riders`);
    return rs;
  };
  let riders: Rider[] = [], config: Record<string, unknown>;
  const mapSeed = M.dailySeed(key);
  if (o.type === 'daily-result') {
    riders = (await board('daily', key)).slice(0, o.riders);
    if (!riders.length) throw new Error(`nobody on the board of ${key}`);
    config = { video: o.type, seed: key, mapSeed, dayNum: dayNum(day) };
  } else if (o.type === 'daily-teaser') {
    const prev = dayKey(addDays(day, -1)), best = (await board('daily', prev))[0];
    config = { video: o.type, seed: key, mapSeed, dayNum: dayNum(day), best: best ? { name: best.name, value: best.value } : null };
  } else {
    const week = isoWeek(addDays(day, -1));
    riders = (await board('endless', week)).slice(0, 3);
    if (!riders.length) throw new Error(`nobody on the endless board of ${week}`);
    config = { video: o.type, seed: week, week };
  }

  // ---------- 2. bots, 3. plan ----------
  const [w, h] = o.size.split('x').map(Number);
  step('building the game');
  const g = await openReplay(buildGame(), w, h);
  try {
    if (riders.length) {
      step(`riding ${riders.filter(r => !r.trace).length} bots`);
      await simulate(g, riders, o.type === 'endless-week' ? 'endless' : 'daily', { key: String(config.week || key), mapSeed, log: s => step(s) });
    }
    const info = await initVideo(g, { ...config, riders: riders.map(r => ({ rank: r.rank, name: r.name, value: r.value, trace: r.trace })) });
    const facts: Facts = { ...info.facts, video: o.type, lengthM: 950, ...(o.type === 'daily-result' ? { riderCount: riders.length } : {}) } as Facts;
    step(`plan: ${info.duration} s, shots ${info.shots.map(s => s.type + (s.label ? `(${s.label})` : '')).join(' ')}`);

    // ---------- 4. script, 5. voice ----------
    const script = await makeScript(facts, day, env('GEMINI_API_KEY') || undefined, s => step(s));
    step(`script (${script.source}, hook ${script.hookId}): ${script.sentences.join(' ')}`);
    let voice: string | null = null, tempo = 1, captions: { text: string; start: number; end: number }[] = [];
    if (o.voice) {
      try {
        const sp = await speak(script.sentences.map(spoken), s => step(s));
        // endless: a sentence naming a rider waits for that rider's part of the video
        const at = script.sentences.map((s, i) => {
          if (!i || o.type !== 'endless-week') return null;
          const k = info.shots.findIndex((sh, j) => riders.some(r => r.rank === riders.length - j && s.includes(r.name)));
          return k >= 0 ? info.shots[k].start + 0.2 : null;
        });
        const tl = timeline(sp, script.sentences, info.duration, at);
        voice = path.join(outDir, `${o.type}.voice.wav`); writeWav(voice, tl.wav); tempo = tl.tempo; captions = tl.captions;
      } catch (e) {
        step(`voice failed, the video gets subtitles only: ${(e as Error).message}`);
      }
    }
    if (!captions.length) { // no voice: subtitles at an even pace
      let t = 0.3;
      captions = script.sentences.map(s => { const d = Math.max(1.4, s.split(/\s+/).length * 0.33), c = { text: s, start: t, end: t + d }; t += d + 0.15; return c; });
    }
    // the first sentence is the hook: big at the top while it is said, the rest as subtitles
    const hook = { text: script.sentences[0], end: Math.max(2, captions[0].end) };
    await g.page.evaluate(o => (window as any).__outskiRender.overlay(o), { hook, captions: captions.slice(1) });

    // ---------- 6. render, 7. compose ----------
    const mp4 = path.join(outDir, `${o.type}.mp4`);
    step(`rendering ${Math.round(info.duration * info.fps)} frames at ${o.size}`);
    const enc = startEncoder(mp4, { fps: info.fps, durationS: info.duration, voice, tempo });
    await renderFrames(g, info, f => enc.write(f), s => step(s));
    await enc.finish();
    fitSize(mp4, info.duration);
    const pr = probe(mp4);
    step(`video: ${pr.width}x${pr.height}, ${pr.durationS.toFixed(1)} s, ${(pr.bytes / 1048576).toFixed(1)} MB`);

    const checks = acceptance({ facts, sentences: script.sentences, hook, captions, video: pr, voice: !!voice, renderS: (Date.now() - t0) / 1000 });
    for (const c of checks) step(`  ${c.ok ? 'ok  ' : c.hard ? 'FAIL' : 'warn'} ${c.name}: ${c.detail}`);
    const txt = path.join(outDir, `${o.type}.txt`), json = path.join(outDir, `${o.type}.json`);
    fs.writeFileSync(txt, captionText(facts) + '\n');
    fs.writeFileSync(json, JSON.stringify({ type: o.type, date: key, facts, script, captions, hook, shots: info.shots, video: pr, checks,
      riders: riders.map(r => ({ rank: r.rank, name: r.name, value: r.value, bot: !!r.isFake || !!r.trace?.bot })) }, null, 2));
    if (voice) fs.rmSync(voice);
    const failed = checks.filter(c => c.hard && !c.ok);
    if (failed.length) throw new Error(`acceptance failed: ${failed.map(c => `${c.name} (${c.detail})`).join('; ')}`);

    // ---------- 8. deliver ----------
    if (!o.dryRun) {
      const tg = env('TELEGRAM_BOT_TOKEN'), chat = env('TELEGRAM_CHAT_ID');
      if (!tg || !chat) step('no TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID: not sent');
      else { await sendVideo(tg, chat, mp4, fs.readFileSync(txt, 'utf8')); step('sent to Telegram'); }
    }
    step('done');
    return { mp4, txt, json };
  } finally {
    await g.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(parseArgs(process.argv.slice(2))).catch(e => { console.error(e instanceof Error ? e.stack || e.message : e); process.exit(1); });
}
