import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';
import { decodeTrace, mergeBoard } from '../src/board.ts';
import { parseArgs, roomOf, roomRiders } from '../src/cli.ts';
import { addDays, dayNum, isoWeek, parseDay } from '../src/dates.ts';
import { mocks } from '../src/game.ts';
import { ACTIVE_TYPES, HOOKS, ROOM_TYPES, STASHED_TYPES, allowedNumbers, captionText, checkScript, hookId, hookText, spoken, templateScript, type Facts, type VideoType } from '../src/script.ts';
import { RATE, timeline, trimSilence, writeWav } from '../src/tts.ts';

const result: Facts = {
  video: 'daily-result', theme: 'Sunrise', dayNum: 3, winner: 'burrito_was_here', winnerTime: '0:44.05', second: 'Wumvex', gap: '0.02 s', riderCount: 60,
  podium: [{ rank: 1, name: 'burrito_was_here', time: '0:44.05' }, { rank: 2, name: 'Wumvex', time: '0:44.07' }, { rank: 3, name: 'HyperSkistock', time: '0:44.10' }],
  highlights: ['Slalom', 'Roof chain'], lengthM: 950,
};
const teaser: Facts = { video: 'daily-teaser', theme: 'Fog Day', dayNum: 4, yesterdayBest: { name: 'burrito_was_here', time: '0:44.05' }, highlights: ['Fork', 'Jump line'], lengthM: 950 };
const recap: Facts = { ...result, video: 'race-recap' };
const pov: Facts = { ...teaser, video: 'mountain-pov' };
const tricks: Facts = { video: 'endless-tricks', week: '2026-W49', top3: [{ rank: 1, name: 'xX_Taxi_Xx', points: 29447, distanceM: 22227 }, { rank: 2, name: 'Fjotschzap704', points: 28620, distanceM: 10048 }], tricks: [{ rider: 'Fjotschzap704', trick: 'Backflip' }, { rider: 'xX_Taxi_Xx', trick: 'Double Frontflip' }] };
const room = (video: VideoType, more: Partial<Facts> = {}): Facts => ({ video, theme: 'Sunrise', dayNum: 8, riderCount: 6, maxPlayers: 8, winner: 'Brezel.exe', winnerTime: '0:42.75', second: 'Mokyo', gap: '0.32 s', crashed: 'Unicorn2007',
  podium: [{ rank: 1, name: 'Brezel.exe', time: '0:42.75' }, { rank: 2, name: 'Mokyo', time: '0:43.07' }], ...more });
const endless: Facts = { video: 'endless-week', week: '2026-W49', top3: [{ rank: 1, name: 'xX_Taxi_Xx', points: 29447, distanceM: 22227 }, { rank: 2, name: 'Fjotschzap704', points: 28620, distanceM: 10048 }, { rank: 3, name: 'xX_Bircher_Xx', points: 28050, distanceM: 16482 }] };

test('dates match the game: ISO week, mountain number', () => {
  assert.equal(isoWeek(parseDay('2026-12-03')), '2026-W49');
  assert.equal(isoWeek(parseDay('2027-01-01')), '2026-W53');
  assert.equal(dayNum(parseDay('2026-12-01')), 1);
  assert.equal(dayNum(parseDay('2026-12-03')), 3);
  assert.throws(() => parseDay('2026-02-30'));
});

test('hooks rotate: only hooks of the type, not always the same, never the same for two videos of a morning', () => {
  const d0 = parseDay('2026-12-01');
  for (const type of [...ACTIVE_TYPES, ...STASHED_TYPES]) {
    const ids = Array.from({ length: 90 }, (_, k) => hookId(type, addDays(d0, k))), mine = HOOKS.filter(h => h.types.includes(type));
    for (let k = 0; k < ids.length; k++) {
      assert.ok(HOOKS.find(h => h.id === ids[k])!.types.includes(type), `hook ${ids[k]} is not for ${type}`);
      if (k && mine.length > 2 && !type.startsWith('endless')) assert.notEqual(ids[k], ids[k - 1], `${type}: the same hook two days in a row (day ${k})`); // endless: weekly
    }
    assert.ok(new Set(ids).size >= Math.min(3, mine.length), `${type} uses too few hooks`);
  }
  for (let k = 0; k < 90; k++) {
    // one morning: the recap of yesterday, the POV and the race room of today
    const day = addDays(d0, k + 1), morning = [hookId('race-recap', addDays(day, -1)), hookId('mountain-pov', day), hookId(roomOf(day), day)];
    assert.equal(new Set(morning).size, 3, `two videos of day ${k} share a hook: ${morning}`);
  }
});

test('the race room video takes turns: race, duel, photo finish', () => {
  const d0 = parseDay('2026-12-01'), seen = Array.from({ length: 6 }, (_, k) => roomOf(addDays(d0, k)));
  assert.deepEqual(seen, [...ROOM_TYPES, ...ROOM_TYPES]);
});

test('race rooms: made-up riders of the day, close times, in order', async () => {
  const M = await mocks(), rows = M.mockRows('daily', '2026-12-08', 1), names = new Set(rows.map(r => r.name));
  for (const [type, n] of [['room-race', 5], ['room-duel', 2], ['room-photo', 4]] as const) {
    const rs = roomRiders(type, '2026-12-08', rows);
    assert.equal(rs.length, n, type); // room-race: the sixth is the crash, ridden later
    assert.ok(rs.every(r => names.has(r.name) && r.isFake), 'mock names only, never real players');
    assert.equal(new Set(rs.map(r => r.name)).size, n);
    assert.ok(rs.every((r, i) => r.rank === i + 1 && (!i || r.value > rs[i - 1].value)));
    assert.ok(rs[n - 1].value - rs[0].value < 8000, 'a close race');
    assert.deepEqual(roomRiders(type, '2026-12-08', rows), rs, 'the same every time');
  }
  const photo = roomRiders('room-photo', '2026-12-08', rows);
  assert.ok(photo[1].value - photo[0].value <= 70, 'a photo finish');
});

test('hook texts are filled from the facts only', () => {
  const day = parseDay('2026-12-10');
  for (const f of [result, teaser, endless]) {
    const h = hookText(f.video, day, f);
    assert.ok(!/[{}]/.test(h.text), h.text);
    assert.equal(checkScript([h.text, 'Ride on outski.ch.'], f), null, h.text);
  }
});

test('new videos: hooks and templates keep the rules', () => {
  const day = parseDay('2026-12-10');
  for (const f of [recap, pov, tricks, room('room-race'), room('room-duel', { riderCount: 2, crashed: null }), room('room-photo', { riderCount: 4, crashed: null })]) {
    for (let k = 0; k < 12; k++) {
      const h = hookText(f.video, addDays(day, k), f);
      assert.ok(!/[{}]/.test(h.text), h.text);
      const sc = templateScript(f, h.text);
      assert.equal(checkScript(sc, f), null, `${f.video}: ${sc.join(' ')}`);
    }
    assert.match(captionText(f), /outski\.ch/);
  }
  assert.equal(checkScript(['Up to 8 players. One room. Go.', 'Race your friends on outski.ch.'], room('room-race')), null, 'the room size is not a player count');
  assert.match(checkScript(['8 players raced today.', 'outski.ch'], room('room-race'))!, /player count/);
  assert.match(checkScript(['Brezel.exe won by 0.9 s.', 'outski.ch'], room('room-race'))!, /number not in the facts/);
  assert.match(captionText(room('room-duel')), /1 v 1: Brezel\.exe beats Mokyo by 0\.32 s/);
});

test('script rules: invented numbers, player counts, length and the call to action are caught', () => {
  assert.equal(checkScript(templateScript(result, 'Can you beat 0:44.05? Nobody else could.'), result), null);
  assert.equal(checkScript(templateScript(teaser, "This is today's mountain. You get one shot."), teaser), null);
  assert.equal(checkScript(templateScript(endless, 'The avalanche is faster than you think.'), endless), null);
  assert.match(checkScript(['burrito_was_here won in 43.9 seconds.', 'Play on outski.ch.'], result)!, /number not in the facts: 43.9/);
  assert.match(checkScript(['3,000 players raced today.', 'Play on outski.ch.'], result)!, /number|player/);
  assert.match(checkScript(['250 skiers tried it.', 'Play on outski.ch.'], result)!, /rider count|number/);
  assert.equal(checkScript(['60 skiers. 1 avalanche. Only one wins.', 'Play on outski.ch.'], result), null);
  assert.match(checkScript(['Fast.', 'So fast.'], result)!, /call to action/);
  assert.match(checkScript([Array(45).fill('snow').join(' ') + ' outski.ch'], result)!, /too long/);
  assert.ok(allowedNumbers(result).has('44.05') && allowedNumbers(endless).has('29447') && allowedNumbers(endless).has('827'));
});

test('spoken form: times in seconds, the domain spelled out, no underscores', () => {
  assert.equal(spoken('burrito_was_here won in 0:44.05, 0.02 s ahead.'), 'burrito was here won in 44.05 seconds, 0.02 seconds ahead.');
  assert.equal(spoken('Play on outski.ch.'), 'Play on outski dot C H.');
  assert.equal(spoken('1:02.50 and 29,447 points'), '1 minute 2.5 and 29447 points');
});

test('captions for the apps: facts and hashtags', () => {
  assert.match(captionText(result), /burrito_was_here wins in 0:44\.05/);
  assert.match(captionText(result), /#outski/);
  assert.match(captionText(endless), /xX_Taxi_Xx wins with 29,447 points/);
});

test('voice timeline: sentences in order inside the video, sped up or shortened when too long', () => {
  const sec = (s: number) => new Float32Array(Math.round(s * RATE)).fill(0.2);
  const tl = timeline({ sentences: ['a', 'b', 'c'], audio: [sec(2), sec(3), sec(1.5)] }, ['A', 'B', 'C'], 16);
  assert.equal(tl.tempo, 1);
  assert.deepEqual(tl.captions.map(c => c.text), ['A', 'B', 'C']);
  assert.ok(tl.captions.every((c, i) => c.end > c.start && (!i || c.start >= tl.captions[i - 1].start)));
  assert.ok(tl.wav.length / RATE < 16);
  const long = timeline({ sentences: ['a', 'b', 'c', 'd'], audio: [sec(5), sec(5), sec(5), sec(3)] }, ['A', 'B', 'C', 'D'], 12);
  assert.ok(long.wav.length / RATE / long.tempo <= 12.01 && long.tempo <= 1.15, `${long.wav.length / RATE} s at ${long.tempo}`);
  assert.equal(long.captions[long.captions.length - 1].text, 'D', 'the call to action stays');
  const tied = timeline({ sentences: ['a', 'b', 'c'], audio: [sec(1), sec(1), sec(1)] }, ['A', 'B', 'C'], 18, [null, 6.2, 12.2]);
  assert.deepEqual(tied.captions.map(c => +c.start.toFixed(2)), [0.25, 6.2, 12.2], 'sentences wait for their part');
  const tooLate = timeline({ sentences: ['a', 'b'], audio: [sec(2), sec(4)] }, ['A', 'B'], 10, [null, 8]);
  assert.ok(tooLate.captions[1].start < 8 && tooLate.captions[1].start >= 2.4, 'earlier when it would not fit');
  const never = timeline({ sentences: ['a', 'b'], audio: [sec(2), sec(7)] }, ['A', 'B'], 10, [null, 9]);
  assert.ok(Math.abs(never.captions[1].start - 2.47) < 0.05, 'no waiting at all when even that does not fit');
  const t = trimSilence(Float32Array.from([0, 0, 0, ...new Array(RATE).fill(0.5), 0, 0]));
  assert.ok(t.length <= RATE + Math.round(0.08 * RATE) + 1);
});

test('wav file: 16 bit mono with the right length', () => {
  const f = path.join(os.tmpdir(), `outski-${process.pid}.wav`);
  writeWav(f, new Float32Array(RATE).fill(0.25));
  const b = fs.readFileSync(f); fs.rmSync(f);
  assert.equal(b.toString('ascii', 0, 4), 'RIFF');
  assert.equal(b.readUInt32LE(24), RATE);
  assert.equal(b.readUInt32LE(40), RATE * 2);
  assert.equal(b.readInt16LE(44), Math.round(0.25 * 32767));
});

test('traces from the backend are decoded like the game does', () => {
  const packed = { v: 1, hz: 20, seed: '2026-12-03/2', version: 20, mode: 'daily', n: 3, s: [[100, 50, -25], [0, 120, 130], [0, 0, 0], [0, 1, 1], [0, 0, 0], [0, 0, 0]], ev: [[50, 'jump', 1]] };
  const t = decodeTrace(gzipSync(JSON.stringify(packed)).toString('base64'));
  assert.deepEqual(t.s[0], [1, 1.5, 1.25]);
  assert.deepEqual(t.s[1], [0, 1.2, 2.5]);
  assert.equal(t.hz, 20);
});

test('board: real riders with traces plus the mocks they did not beat, ranked, top 100', async () => {
  const M = await mocks(), key = '2026-12-03', rows = M.mockRows('daily', key, 1);
  const trace = gzipSync(JSON.stringify({ v: 1, hz: 20, seed: '2026-12-03/2', mode: 'daily', n: 1, s: [[0], [0], [0], [0], [0], [0]], ev: [] })).toString('base64');
  const real = [
    { rank: 1, playerId: 'a', name: 'RealFast', value: rows[0].value - 500, isFake: false, trace: { runId: 'r1', seed: '2026-12-03/2', version: 20, suspect: null, data: trace } },
    { rank: 2, playerId: 'b', name: 'Shortcut', value: rows[5].value - 1, isFake: false, trace: { runId: 'r2', seed: '2026-12-03/2', version: 20, suspect: 'trace does not reach the finish', data: trace } },
  ];
  const b = await mergeBoard('daily', key, real);
  assert.equal(b[0].name, 'RealFast'); assert.equal(b[0].rank, 1); assert.ok(b[0].trace && !b[0].isFake);
  const sc = b.find(r => r.name === 'Shortcut')!;
  assert.ok(!sc.trace && !sc.isFake && sc.suspect, 'a suspect trace is not used (the rider gets a bot ride)');
  assert.equal(b.length, rows.length, 'two real riders overwrite two mocks (the board has as many riders as rode that day, max 100)');
  assert.ok(b.every((r, i) => r.rank === i + 1 && (!i || r.value >= b[i - 1].value)));
});

test('cli options', () => {
  assert.deepEqual(parseArgs(['--type', 'daily-teaser', '--date', '2026-12-04', '--dry-run']).type, 'daily-teaser');
  for (const t of ['race-recap', 'mountain-pov', 'room', 'room-race', 'room-duel', 'room-photo', 'endless-tricks']) assert.equal(parseArgs(['--type', t]).type, t);
  assert.throws(() => parseArgs(['--type', 'movie']));
  assert.throws(() => parseArgs(['--size', 'big']));
});
