// script: the English voice-over. A hook from a fixed list (rotating, no repeat within 7 days), then Gemini writes the
// rest from the facts of the run. Hard rules (checked, else the template is used): at most ~40 words, no number that is
// not in the facts, no claims about how many people play. Falls back to templates when the API fails.
import { dayIndex } from './dates.ts';

/** The videos of the morning run (shows.js) first; the stashed first ones (replay.js) can still be rendered by hand. */
export const ROOM_TYPES = ['room-race', 'room-duel', 'room-photo'] as const;
export const ACTIVE_TYPES = ['race-recap', 'mountain-pov', ...ROOM_TYPES, 'endless-tricks'] as const;
export const STASHED_TYPES = ['daily-result', 'daily-teaser', 'endless-week'] as const;
export type VideoType = typeof ACTIVE_TYPES[number] | typeof STASHED_TYPES[number];
export type RoomType = typeof ROOM_TYPES[number];
const RESULT: VideoType[] = ['daily-result', 'race-recap'], TEASER: VideoType[] = ['daily-teaser', 'mountain-pov'], ENDLESS: VideoType[] = ['endless-week', 'endless-tricks'];
const isRoom = (t: VideoType) => (ROOM_TYPES as readonly string[]).includes(t);
export const kindOf = (t: VideoType): 'result' | 'teaser' | 'endless' | 'room' => (RESULT.includes(t) ? 'result' : TEASER.includes(t) ? 'teaser' : ENDLESS.includes(t) ? 'endless' : 'room');

export interface Facts {
  video: VideoType; theme?: string; themeDesc?: string; dayNum?: number;
  winner?: string; winnerTime?: string; second?: string | null; gap?: string | null; riderCount?: number;
  podium?: { rank: number; name: string; time: string }[];
  yesterdayBest?: { name: string; time: string } | null; lengthM?: number; highlights?: string[];
  week?: string; top3?: { rank: number; name: string; points: number; distanceM: number }[]; tricks?: { rider: string; trick: string }[];
  maxPlayers?: number; crashed?: string | null; // the race room videos
}

// ---------- hooks ----------
interface Hook { id: number; text: string; types: VideoType[]; needs: (keyof Facts)[] }
const ROOMS: VideoType[] = [...ROOM_TYPES];
export const HOOKS: Hook[] = [
  { id: 1, text: '{riderCount} skiers. 1 avalanche. Only one wins.', types: [...RESULT], needs: ['riderCount', 'winner'] },
  { id: 2, text: "Yesterday's winner did this mountain in {time}.", types: [...RESULT], needs: ['winnerTime'] }, // the teaser shows another mountain
  { id: 3, text: '{winner} beat everyone by {gap}. Watch how.', types: [...RESULT, ...ENDLESS], needs: ['winner', 'gap'] },
  { id: 4, text: 'Most people crash right here.', types: [], needs: [] }, // needs a cut to the hardest spot: not planned yet
  { id: 5, text: "This is today's mountain. You get one shot.", types: [...TEASER], needs: [] },
  { id: 6, text: 'Can you beat {time}? Nobody else could.', types: [...RESULT, ...TEASER], needs: ['winnerTime'] },
  { id: 7, text: 'The avalanche is faster than you think.', types: [...RESULT, ...TEASER, ...ENDLESS, 'room-race'], needs: [] },
  { id: 8, text: '{theme} mode. {lengthM} meters. No mistakes allowed.', types: [...RESULT, ...TEASER], needs: ['theme'] },
  // since 2026-12-08: the POV, the bullet-time tricks and the race rooms
  { id: 9, text: "Today's mountain, through your goggles.", types: ['mountain-pov'], needs: [] },
  { id: 10, text: 'Slow it down. This is how {winner} won the week.', types: ['endless-tricks'], needs: ['winner'] },
  { id: 11, text: '{riderCount} riders. 1 room. 1 avalanche.', types: ['room-race', 'room-photo'], needs: ['riderCount'] },
  { id: 12, text: 'Race your friends live. Same mountain, same second.', types: ROOMS, needs: [] },
  { id: 13, text: 'One of them will not make it down.', types: ['room-race'], needs: ['crashed'] },
  { id: 14, text: 'Decided by {gap}.', types: ['room-duel', 'room-photo'], needs: ['gap'] },
  { id: 15, text: '1 versus 1. Split screen. Who blinks first?', types: ['room-duel'], needs: [] },
  { id: 16, text: 'Up to {maxPlayers} players. One room. Go.', types: ROOMS, needs: ['maxPlayers'] },
];
/** The multiplayer video of a day: the three formats take turns. */
export const roomOf = (day: Date): RoomType => ROOM_TYPES[((dayIndex(day) % 3) + 3) % 3];
// the videos of a morning in the order they pick their hooks, in groups sent together (no two of a group share a hook):
// the morning set, the other room formats (by hand), the stashed first videos. The result videos of a morning are of
// the day before (the board is final), the others of the day itself: morningOf maps a video's day to its morning.
const morningGroups = (m: Date): VideoType[][] => {
  const r = roomOf(m);
  return [['race-recap', 'mountain-pov', r, 'endless-tricks'], ROOM_TYPES.filter(t => t !== r), [...STASHED_TYPES]];
};
const morningOf = (type: VideoType, day: Date): number => dayIndex(day) + (kindOf(type) === 'result' ? 1 : 0);
const TYPES: VideoType[] = [...ACTIVE_TYPES, ...STASHED_TYPES];
const pickRng = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) / 4294967296; };
const HOOK_START = 0; // day index the rotation starts from (2026-12-01): every day's hook follows from the days before

/**
 * Hook id of a video type on a day: random by date, not one of the last days' hooks of the same type, and never a hook
 * another video of the same morning already uses (the morning set picks in its order: recap, POV, race room, endless).
 * The window shrinks with the hooks a type has. Deterministic: replayed from the first day of the game.
 */
export function hookId(type: VideoType, day: Date): number {
  const until = morningOf(type, day), hist = Object.fromEntries(TYPES.map(t => [t, [] as number[]])) as Record<VideoType, number[]>;
  let pick = 0;
  for (let k = HOOK_START; k <= until; k++) for (const group of morningGroups(new Date(Date.UTC(2026, 11, 1 + k)))) {
    const used: number[] = [];
    for (const t of group) {
      // the window leaves a candidate even when the videos before on that day took one each
      const all = HOOKS.filter(h => h.types.includes(t)), win = Math.max(0, Math.min(6, all.length - 1 - used.length));
      const recent = win ? hist[t].slice(-win) : [];
      const cands = all.filter(h => !recent.includes(h.id) && !used.includes(h.id));
      const pool = cands.length ? cands : all.filter(h => !used.includes(h.id)).length ? all.filter(h => !used.includes(h.id)) : all;
      const id = pool[Math.floor(pickRng(`hook:${t}:${k}`) * pool.length)].id;
      hist[t].push(id); used.push(id);
      if (k === until && t === type) pick = id;
    }
  }
  return pick;
}

/** The hook text with the facts filled in; another applicable hook when this one lacks a fact. */
export function hookText(type: VideoType, day: Date, f: Facts): { id: number; text: string } {
  const first = hookId(type, day);
  const order = [first, ...HOOKS.filter(h => h.types.includes(type) && h.id !== first).map(h => h.id)];
  for (const id of order) {
    const h = HOOKS.find(q => q.id === id)!;
    const vals = values(f);
    if (h.needs.every(k => vals[k] != null && vals[k] !== '')) return { id, text: fill(h.text, vals) };
  }
  const any = HOOKS.find(h => h.types.includes(type) && !h.needs.length)!;
  return { id: any.id, text: any.text };
}

function values(f: Facts): Record<string, any> {
  const k = kindOf(f.video), time = k === 'teaser' ? f.yesterdayBest?.time : f.winnerTime;
  const top = f.top3?.[0];
  return { ...f, time, winnerTime: time, winner: k === 'endless' ? top?.name : f.winner,
    gap: k === 'endless' ? (f.top3 && f.top3[1] ? `${fmtInt(top!.points - f.top3[1].points)} points` : null) : f.gap,
    lengthM: f.lengthM ?? 950 };
}
const fill = (t: string, v: Record<string, any>) => t.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');

// ---------- the rest: templates and Gemini ----------
export function templateScript(f: Facts, hook: string): string[] {
  const k = kindOf(f.video);
  if (k === 'room') {
    const cta = 'Make a room and race your friends on outski.ch.';
    if (f.video === 'room-duel') return [hook, f.second ? `${f.winner} beats ${f.second} by ${f.gap}.` : `${f.winner} wins the duel.`, cta];
    if (f.video === 'room-photo') return [hook, f.second ? `${f.winner} gets ${f.second} on the line, by ${f.gap}.` : `${f.winner} takes the room.`, cta];
    return [hook, `${f.winner} wins the room in ${f.winnerTime}${f.second ? `, ${f.gap} ahead of ${f.second}` : ''}.`, f.crashed && !/make it down/.test(hook) ? `${f.crashed} did not make it down.` : '', cta].filter(Boolean);
  }
  if (k === 'result') {
    const p = f.podium || [];
    const t = hook.includes(f.winnerTime || '-') ? '' : ` in ${f.winnerTime}`; // the hook may already say the time
    return [hook, f.second ? `${f.winner} took Mountain ${f.dayNum}${t}, ${f.gap} ahead of ${f.second}.` : `${f.winner} took Mountain ${f.dayNum}${t}.`,
      p[2] ? `${p[2].name} grabbed third.` : '', 'Your turn on outski.ch.'].filter(Boolean);
  }
  if (k === 'teaser') {
    const h = (f.highlights || []).slice(0, 2);
    return [hook, `${f.theme}${h.length ? `, with a ${h.join(' and a ')}` : ''}.`,
      f.yesterdayBest && !hook.includes(f.yesterdayBest.time) ? `Yesterday's best was ${f.yesterdayBest.time}. Beat it on outski.ch.` : 'Your turn on outski.ch.'];
  }
  const t = f.top3 || [];
  return [hook, ...(t[2] ? [`Third: ${t[2].name}.`] : []), ...(t[1] ? [`Second: ${t[1].name}.`] : []),
    t[0] ? `Winner: ${t[0].name}, ${fmtInt(t[0].points)} points.` : '', 'Play endless on outski.ch.'].filter(Boolean);
}

/** Every number the voice-over may say. */
export function allowedNumbers(f: Facts): Set<string> {
  const out = new Set<string>(['1']);
  const add = (v: unknown) => {
    if (v == null) return;
    for (const m of String(v).matchAll(/\d+(?:[.,:]\d+)*/g)) {
      const s = m[0].replace(/,/g, ''); out.add(s);
      const t = s.match(/^(\d+):(\d+(?:\.\d+)?)$/); // 0:44.05 may be said as 44.05
      if (t) { out.add(t[2]); if (t[1] !== '0') out.add(t[1]); }
    }
  };
  add(f.dayNum); add(f.winnerTime); add(f.gap); add(f.riderCount); add(f.lengthM ?? 950); add(f.yesterdayBest?.time); add(f.maxPlayers);
  for (const p of f.podium || []) { add(p.rank); add(p.time); }
  for (const t of f.top3 || []) { add(t.rank); add(t.points); add(t.distanceM); }
  if (f.top3 && f.top3[1]) add(f.top3[0].points - f.top3[1].points);
  add(f.week?.split('-W')[1]);
  for (const s of [...(f.highlights || []), ...(f.tricks || []).map(t => t.trick), f.winner, f.second, f.crashed, ...(f.podium || []).map(p => p.name), ...(f.top3 || []).map(t => t.name)]) add(s);
  return out;
}

/** null when the script keeps the rules, else what is wrong. */
export function checkScript(sentences: string[], f: Facts): string | null {
  if (!Array.isArray(sentences) || !sentences.length || sentences.some(s => typeof s !== 'string' || !s.trim())) return 'no sentences';
  const text = sentences.join(' '), words = text.split(/\s+/).filter(Boolean).length;
  if (words > 42) return `too long (${words} words)`;
  if (sentences.length > 5) return 'too many sentences';
  const ok = allowedNumbers(f);
  for (const m of text.matchAll(/\d+(?:[.,:]\d+)*/g)) {
    const s = m[0].replace(/,/g, '').replace(/\.$/, '');
    if (!ok.has(s)) return `number not in the facts: ${m[0]}`;
  }
  // claims about how many people play (only the shown rider count is allowed, and only next to "skiers")
  for (const raw of sentences) {
    // the room size is a fact of the game, not a player count
    const s = f.maxPlayers ? raw.replace(new RegExp(`\\bup to ${f.maxPlayers} (players|riders|friends)\\b`, 'gi'), 'up to N $1') : raw;
    if (/\b(players?|people|everyone today|riders today|on the mountain today|thousands|hundreds|millions)\b/i.test(s) && /\d/.test(s)) return `player count claim: ${s}`;
    if (/\b(\d+)\s+(skiers|riders|racers)\b/i.test(s) && !s.match(new RegExp(`\\b${f.riderCount ?? -1}\\s+(skiers|riders|racers)\\b`, 'i'))) return `rider count not from the board: ${s}`;
  }
  if (!/outski\.ch/i.test(text)) return 'no call to action (outski.ch)';
  return null;
}

// what each video shows, for the prompt
const ABOUT: Partial<Record<VideoType, string>> = {
  'race-recap': "The result of yesterday's mountain: the pack from above, the winner in slow motion over their biggest jump, the finish.",
  'mountain-pov': "A first-person (helmet camera) run down today's new mountain, before anyone has the time to beat.",
  'endless-tricks': 'The top 3 of the week in endless mode, each with their best trick in slow motion.',
  'room-race': 'Shows the multiplayer race rooms: up to 8 players race the same mountain live and see each other, falls included. A staged race of bot riders with made-up names: never call them real people or the viewer\'s friends; talk to the viewer about racing their own friends.',
  'room-duel': 'Shows the multiplayer race rooms as a 1 v 1 in split screen. A staged race of bot riders with made-up names: never call them real people or the viewer\'s friends; talk to the viewer about racing their own friends.',
  'room-photo': 'Shows the multiplayer race rooms: four riders, decided by a photo finish. A staged race of bot riders with made-up names: never call them real people or the viewer\'s friends; talk to the viewer about racing their own friends.',
};

/** Asks Gemini (free tier). Returns sentences or throws. */
export const GEMINI_MODELS = [...new Set([process.env.GEMINI_MODEL, 'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash'].filter(Boolean) as string[])];

/** Tries the models in order: a model that is gone (404) or not allowed for the key (403) moves on to the next. */
export async function geminiScript(f: Facts, hook: string, apiKey: string): Promise<string[]> {
  let last: Error = new Error('no Gemini model');
  for (const model of GEMINI_MODELS) {
    try { return await geminiScriptWith(model, f, hook, apiKey); } catch (e) {
      last = e as Error;
      if (!/Gemini (403|404)/.test(last.message)) throw last;
    }
  }
  throw last;
}

async function geminiScriptWith(model: string, f: Facts, hook: string, apiKey: string): Promise<string[]> {
  const prompt = `You write the English voice-over for a ${f.video === 'daily-teaser' ? '12' : f.video === 'endless-week' ? '18' : '15'}-second vertical video about Outski, a free browser ski game: one mountain per day, everyone races it, an avalanche chases you.
Video: ${f.video}. ${ABOUT[f.video] || ''}
Facts (use ONLY these, never invent numbers, never say how many people play):
${JSON.stringify(f)}
Rules:
- 3 or 4 short sentences, at most 38 words in total, punchy sports-commentator style, plain words.
- Sentence 1 is this hook, you may reword it slightly but keep its facts: "${hook}"
- Use names and numbers exactly as in the facts. Times like 0:44.05 can be said as 44.05 seconds.
- The last sentence sends people to outski.ch.
Answer as JSON: {"sentences": ["…", "…"]}`;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 30_000);
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.9 } }),
    });
    if (!r.ok) throw new Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = await r.json() as any, txt = j?.candidates?.[0]?.content?.parts?.[0]?.text;
    const out = JSON.parse(txt).sentences;
    if (!Array.isArray(out)) throw new Error('Gemini: no sentences');
    return out.map((s: unknown) => String(s).trim()).filter(Boolean);
  } finally { clearTimeout(t); }
}

export async function makeScript(f: Facts, day: Date, apiKey: string | undefined, log = console.log): Promise<{ hookId: number; hook: string; sentences: string[]; source: 'gemini' | 'template'; rejected?: string }> {
  const h = hookText(f.video, day, f);
  const fallback = templateScript(f, h.text);
  if (!apiKey) return { hookId: h.id, hook: h.text, sentences: fallback, source: 'template', rejected: 'no GEMINI_API_KEY' };
  try {
    const s = await geminiScript(f, h.text, apiKey);
    const bad = checkScript(s, f);
    if (!bad) return { hookId: h.id, hook: h.text, sentences: s, source: 'gemini' };
    log(`  Gemini script rejected (${bad}): ${s.join(' ')}`);
    return { hookId: h.id, hook: h.text, sentences: fallback, source: 'template', rejected: bad };
  } catch (e) {
    log(`  Gemini failed: ${(e as Error).message}`);
    return { hookId: h.id, hook: h.text, sentences: fallback, source: 'template', rejected: (e as Error).message };
  }
}

/** How the voice says it: times as seconds, the domain spelled out. */
export function spoken(s: string): string {
  return s
    .replace(/\b(\d+):(\d\d(?:\.\d+)?)\b/g, (_, m, sec) => (m === '0' ? `${Number(sec)} seconds` : `${m} minute${m === '1' ? '' : 's'} ${Number(sec)}`))
    .replace(/\b(\d+(?:\.\d+)?) ?s\b/g, '$1 seconds')
    .replace(/outski\.ch/gi, 'outski dot C H')
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/_/g, ' ')
    .replace(/\bxX\b|\bXx\b/g, '');
}

/** Caption suggestion with hashtags for TikTok / Instagram. */
export function captionText(f: Facts): string {
  const tags = '#outski #skiing #ski #skigame #browsergame #indiegame #dailychallenge #avalanche';
  const k = kindOf(f.video);
  if (k === 'room') {
    const how = f.video === 'room-duel' ? `1 v 1: ${f.winner} beats ${f.second} by ${f.gap}.` : f.video === 'room-photo' ? `Photo finish: ${f.winner} by ${f.gap}.` : `${f.winner} wins the room${f.crashed ? `, ${f.crashed} crashes out` : ''}.`;
    return `Race rooms: up to ${f.maxPlayers ?? 8} players live on the same mountain. ${how} Make a room, send the code, race your friends. 🎿 outski.ch\n\n${tags} #multiplayer`;
  }
  if (k === 'result' && f.video === 'race-recap') return `Mountain #${f.dayNum} · ${f.theme}: ${f.winner} wins in ${f.winnerTime}${f.second ? `, ${f.gap} ahead of ${f.second}` : ''}. Can you beat it? 🎿 outski.ch\n\n${tags}`;
  if (f.video === 'mountain-pov') return `Mountain #${f.dayNum} · ${f.theme}, first person. ${f.yesterdayBest ? `Yesterday's best: ${f.yesterdayBest.time}. ` : ''}One mountain, one shot, the avalanche right behind you. 🎿 outski.ch\n\n${tags} #pov`;
  if (f.video === 'daily-result') return `Mountain #${f.dayNum} · ${f.theme}: ${f.winner} wins in ${f.winnerTime}${f.second ? `, ${f.gap} ahead of ${f.second}` : ''}. Can you beat it? 🎿 outski.ch\n\n${tags}`;
  if (f.video === 'daily-teaser') return `Mountain #${f.dayNum} · ${f.theme}. ${f.yesterdayBest ? `Yesterday's best: ${f.yesterdayBest.time}. ` : ''}One mountain, one shot, the avalanche right behind you. 🎿 outski.ch\n\n${tags}`;
  const t = f.top3 || [];
  if (f.video === 'endless-tricks') return `Endless week ${String(f.week || '').split('-W')[1] || ''} in slow motion: ${t[0] ? `${t[0].name} wins with ${fmtInt(t[0].points)} points` : ''}${f.tricks?.[t.length - 1] ? `, ${f.tricks[t.length - 1].trick} included` : ''}. How far do you get? 🎿 outski.ch\n\n${tags} #endless`;
  return `Endless week ${String(f.week || '').split('-W')[1] || ''}: ${t[0] ? `${t[0].name} wins with ${fmtInt(t[0].points)} points` : ''}${t[1] ? `, ${t[1].name} second` : ''}${t[2] ? `, ${t[2].name} third` : ''}. How far do you get? 🎿 outski.ch\n\n${tags} #endless`;
}
