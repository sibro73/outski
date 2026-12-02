// Gameplay tests: builds a debug bundle, serves it locally and drives the game in headless Chrome.
// Run with `npm test` (needs Google Chrome installed, or CHROME_PATH pointing to a Chromium binary).
// The checks are properties that must hold on any map, so they run on several seeds.
import { chromium } from 'playwright-core';
import { execFileSync } from 'child_process';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'tests', '.out', 'debug.html');
execFileSync(process.execPath, ['build.mjs'], { cwd: root, env: { ...process.env, DEBUG: '1', OUT: out }, stdio: 'inherit' });

const server = http.createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(fs.readFileSync(out)); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/#debug`;

const launch = { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] };
const browser = await chromium.launch(process.env.CHROME_PATH ? { ...launch, executablePath: process.env.CHROME_PATH } : { ...launch, channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(e.message));
await page.addInitScript(() => localStorage.setItem('dd2:name', 'Tester'));
await page.goto(url);
await page.waitForFunction(() => window.__dd);

// page-side helpers
await page.evaluate(() => {
  const D = window.__dd;
  window.T = {
    // start a run and wait (in real frames) until it is playable
    async start(mode, seed) { D.start(mode, seed); for (let k = 0; k < 400 && D.phase !== 'play'; k++) await new Promise(r => setTimeout(r, 25)); D.ensure(); },
    place(o) { const s = D.st; Object.assign(s, { th: 0, md: 0, sv: 0, air: false, yOff: 0, vy: 0, gvy: 0, inv: 0, stun: 0, spin: 0, warn: 0 }, o); s.aD = s.d - 80; D.ensure(); },
    // ride along a safe lane with normal steering, returns hits
    followLane(lane, maxD) {
      const s = D.st; let bumps = 0, wasStun = false, maxErr = 0;
      // deer walk across the lanes on purpose: the bot hops over one that is about to cross in front of it
      const deerAhead = st => [...D.chunks.values()].some(c => c.animals.some(a => a.d - st.d > 0 && a.d - st.d < 2 + st.v * 0.35 && Math.abs(a.x - st.x) < 3));
      const ctl = st => { const look = st.d + 6 + st.v * 0.4, tx = D.laneX(lane, look), want = Math.atan2(tx - st.x, look - st.d); return { steer: st.air ? 0 : Math.max(-1, Math.min(1, (want - st.th) * 4)), tuck: true, jump: deerAhead(st) }; };
      s.x = D.laneX(lane, 0); D.movers(false); // the lane guarantee is about static obstacles
      for (let n = 0; n < 60 * 240 && D.phase === 'play' && !s.finished && s.d < maxD; n++) {
        if (n % 30 === 0) D.ensure();
        s.aD = Math.min(s.aD, s.d - 40);
        D.drive(1, ctl);
        if (s.stun > 0 && !wasStun) bumps++; wasStun = s.stun > 0;
        if (s.d > 40) maxErr = Math.max(maxErr, Math.abs(s.x - D.laneX(lane, s.d)));
      }
      D.movers(true);
      return { alive: D.phase === 'play' || s.finished, d: Math.round(s.d), bumps, crashes: s.crashN || 0, maxErr: +maxErr.toFixed(1) };
    },
    // all chunks' objects along the course
    scan(maxD, pick) { const s = D.st, seen = new Map(); D.god(); for (let d = 0; d < maxD; d += 60) { s.d = d; s.aD = d - 80; D.ensure(); for (const c of D.chunks.values()) for (const o of pick(c)) seen.set(o, o); } D.ungod(); return [...seen.values()]; },
    ride(n, inp = {}) { D.drive(n, () => ({ steer: 0, tuck: false, jump: false, ...inp })); },
  };
});
const ev = (fn, arg) => page.evaluate(fn, arg);

// find a map (seed) with something on it: pick(chunk) returns candidates
const findOn = (pick, maxD = 2200) => ev(async ([pickSrc, maxD]) => {
  const pick = new Function('c', 'return ' + pickSrc);
  for (const seed of ['test-alpha', 'test-bravo', 'test-charlie', 'test-delta', 'test-echo', 'test-foxtrot']) {
    await T.start('endless', seed);
    const found = T.scan(maxD, c => pick(c) || []);
    if (found.length) return { seed, found: found.map(o => ({ ...o, mesh: undefined, legs: undefined })) };
  }
  return null;
}, [pick.toString().replace(/^c => /, ''), maxD]);

let failed = 0;
async function test(name, fn) {
  const t0 = Date.now();
  try { const info = await fn(); console.log(`  ok   ${name}${info ? '  ' + info : ''}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

console.log('Daily Descent gameplay tests');

for (const seed of ['test-alpha', 'test-bravo', 'test-charlie']) {
  await test(`safe lanes are never blocked (daily map "${seed}")`, async () => {
    const res = [];
    for (const lane of [0, 1]) {
      await ev(seed => T.start('daily', seed), seed);
      const r = await ev(lane => T.followLane(lane, 1e9), lane);
      assert(r.alive && r.d >= 2200 && r.bumps === 0 && r.crashes === 0, `lane ${lane}: ${JSON.stringify(r)}`);
      res.push(r.maxErr);
    }
    return `max distance from lane centre ${res.join(' / ')} m`;
  });
}
await test('safe lanes are never blocked (endless map, 3000 m)', async () => {
  for (const lane of [0, 1]) {
    await ev(() => T.start('endless', 'test-endless'));
    const r = await ev(lane => T.followLane(lane, 3000), lane);
    assert(r.alive && r.d >= 3000 && r.bumps === 0 && r.crashes === 0, `lane ${lane}: ${JSON.stringify(r)}`);
  }
});

await test('a first hit only bounces you, even at full speed; houses at full speed end the run', async () => {
  await ev(() => T.start('daily', 'test-alpha'));
  const tree = await ev(() => {
    const trees = T.scan(2200, c => c.obs.filter(o => o.kind === 'tree' && Math.abs(o.x) < 26));
    const t = trees.find(o => o.d > 1750 && trees.every(p => p === o || Math.hypot(p.x - o.x, p.d - o.d) > 5));
    T.place({ x: t.x, d: t.d - 3, v: 29 }); let hit = false; __dd.drive(30, st => { if (st.stun > 0) hit = true; return { steer: 0, jump: false, flip: 0 }; });
    return { phase: __dd.phase, hit, warn: __dd.st.warn };
  });
  assert(tree.phase === 'play' && tree.hit && tree.warn > 0, `full-speed tree hit should bounce and warn ${JSON.stringify(tree)}`);
  await ev(() => T.start('daily', 'test-alpha'));
  const house = await ev(() => {
    const h = T.scan(2200, c => c.huts).find(h => !h.ride && h.d > 600);
    if (!h) return 'no house';
    T.place({ x: h.x, d: h.d - 9, v: 29 }); T.ride(60); return __dd.phase;
  });
  assert(house === 'over' || house === 'no house', 'full-speed hit on a house did not end the run');
});

await test('a fatal crash plays the slow-motion fall, then shows the result', async () => {
  await ev(() => T.start('daily', 'test-alpha'));
  const r = await ev(() => {
    const h = T.scan(2200, c => c.huts).find(h => !h.ride && h.d > 600);
    T.place({ x: h.x, d: h.d - 9, v: 29 }); const d0 = h.d - 9; T.ride(60);
    return { phase: __dd.phase, d0 };
  });
  assert(r.phase === 'over', 'the crash did not end the run');
  await page.waitForTimeout(400);
  const midFall = await ev(() => document.getElementById('over').hidden);
  await page.waitForFunction(() => !document.getElementById('over').hidden, null, { timeout: 40000 });
  const title = await ev(() => document.getElementById('overTitle').textContent);
  assert(midFall, 'the result covered the slow-motion fall');
  assert(/Crashed/.test(title), `unexpected result title ${title}`);
});

await test('after a bounce the next hit ends the run, the warning wears off after 5 s', async () => {
  await ev(() => T.start('daily', 'test-alpha'));
  const r = await ev(() => {
    const trees = T.scan(2200, c => c.obs.filter(o => o.kind === 'tree' && Math.abs(o.x) < 25));
    const lone = trees.filter(o => o.d > 300 && o.d < 800 && trees.every(p => p === o || Math.hypot(p.x - o.x, p.d - o.d) > 5));
    const hit = t => { T.place({ x: t.x, d: t.d - 3, v: 12, warn: __dd.st.warn }); T.ride(30); };
    hit(lone[0]); const first = { phase: __dd.phase, warn: __dd.st.warn };
    hit(lone[1]); const second = __dd.phase;
    return { first, second };
  });
  assert(r.first.phase === 'play' && r.first.warn > 4, `first hit should only bounce and warn ${JSON.stringify(r.first)}`);
  assert(r.second === 'over', 'second hit during the warning did not end the run');
  await ev(() => T.start('daily', 'test-alpha'));
  const later = await ev(() => {
    const trees = T.scan(2200, c => c.obs.filter(o => o.kind === 'tree' && Math.abs(o.x) < 25));
    const lone = trees.filter(o => o.d > 300 && o.d < 800 && trees.every(p => p === o || Math.hypot(p.x - o.x, p.d - o.d) > 5));
    T.place({ x: lone[0].x, d: lone[0].d - 3, v: 12 }); T.ride(30);
    __dd.god(); T.place({ x: 0, d: 200, v: 10, warn: __dd.st.warn }); __dd.drive(60 * 5.5, () => ({ steer: 0, tuck: false, jump: false })); __dd.ungod();
    T.place({ x: lone[1].x, d: lone[1].d - 3, v: 12, warn: __dd.st.warn }); T.ride(30);
    return __dd.phase;
  });
  assert(later === 'play', 'a hit 5 s after a bounce still ended the run');
});

await test('trees: a hop clears them, riding into them hits', async () => {
  await ev(() => T.start('daily', 'test-bravo'));
  const r = await ev(() => {
    const trees = T.scan(2200, c => c.obs.filter(o => o.kind === 'tree' && Math.abs(o.x) < 25));
    const t = trees.find(o => o.d > 400 && trees.every(p => p === o || Math.hypot(p.x - o.x, p.d - o.d) > 4));
    const run = hop => { T.place({ x: t.x, d: t.d - 3.2, v: 12 }); let hit = false; __dd.drive(40, st => ({ steer: 0, tuck: false, jump: hop && st.d < t.d - 3 })); hit = __dd.st.v < 11 || __dd.st.stun > 0; return hit; };
    return { hopHit: run(true), rideHit: run(false) };
  });
  assert(!r.hopHit, 'hop over a tree still hit it');
  assert(r.rideHit, 'riding into a tree did not hit it');
});

await test('flips: full front- and backflips score, half a flip crashes, holding ↓ into a jump does not flip', async () => {
  const f = await findOn(c => c.ramps.filter(r => r.size >= 1 && !r.lip), 3000);
  assert(f, 'no medium/big jump on any test map');
  const jump = mode => ev(([seed, r, mode]) => T.start('endless', seed).then(() => {
    __dd.god(); T.place({ x: r.x, d: r.d - r.len / 2 - 4, v: 24 }); __dd.ungod();
    const s = __dd.st, goal = mode === 'half' ? Math.PI : Math.PI * 2 - 0.05; let maxFlip = 0, crashed = false;
    __dd.drive(240, st => {
      maxFlip = Math.max(maxFlip, Math.abs(st.flip)); if (st.stun > 0) crashed = true;
      const dir = mode === 'back' ? -1 : 1, going = st.air && Math.abs(st.flip) < goal;
      if (mode === 'tuck') return { steer: 0, tuck: true, jump: false, flip: 1 }; // holds "down" from before the jump
      return { steer: 0, tuck: false, jump: false, flip: st.air && st.airT > 0.05 && going ? dir : 0 };
    });
    return { trick: s.lastTrick, flips: s.flips, crashed, maxFlip: +maxFlip.toFixed(2), phase: __dd.phase };
  }), [f.seed, f.found[0], mode]);
  const front = await jump('front'), back = await jump('back'), half = await jump('half'), tuck = await jump('tuck');
  assert(front.trick === 'Frontflip' && !front.crashed, `frontflip ${JSON.stringify(front)}`);
  assert(back.trick === 'Backflip' && !back.crashed, `backflip ${JSON.stringify(back)}`);
  assert(half.crashed, `half a flip landed cleanly ${JSON.stringify(half)}`);
  assert(tuck.maxFlip === 0 && !tuck.crashed, `tucking into the jump started a flip ${JSON.stringify(tuck)}`);
});

await test('one speed mode: you ride at the limit, steering costs at most 10%', async () => {
  await ev(() => T.start('daily', 'test-bravo'));
  const r = await ev(() => {
    __dd.god(); const s = __dd.st, out = {};
    T.place({ x: 0, d: 900, v: 10 }); __dd.drive(60 * 8, st => { st.boost = 0; return { steer: 0, jump: false, flip: 0 }; }); out.straight = s.v; out.limitStraight = 15 + 14 * Math.min(1, s.d / 1600); // no gate/trick boosts in this comparison
    T.place({ x: 0, d: 900, v: out.straight, th: 1.45, md: 1.45 }); __dd.drive(60 * 4, st => { st.th = st.md = 1.45; st.x = 0; st.boost = 0; return { steer: 0, jump: false, flip: 0 }; }); out.sideways = s.v;
    out.limitSideways = 15 + 14 * Math.min(1, s.d / 1600); // the limit grows with distance: compare each speed with the limit where it was measured
    return out;
  });
  assert(r.straight > r.limitStraight * 0.97, `not at the speed limit when riding straight ${JSON.stringify(r)}`);
  assert(r.sideways > r.limitSideways * 0.88, `steering slowed you down too much ${JSON.stringify(r)}`);
  return `straight ${(r.straight * 3.6).toFixed(0)} km/h, fully sideways ${(r.sideways * 3.6).toFixed(0)} km/h`;
});

await test('never two jumps next to each other', async () => {
  let minGap = Infinity;
  for (const seed of ['test-alpha', 'test-bravo', 'test-charlie']) {
    await ev(seed => T.start('endless', seed), seed);
    const g = await ev(() => { const r = T.scan(3000, c => c.ramps).sort((a, b) => a.d - b.d); let m = Infinity; for (let k = 1; k < r.length; k++) m = Math.min(m, Math.hypot(r[k].x - r[k - 1].x, r[k].d - r[k - 1].d)); return m; });
    minGap = Math.min(minGap, g);
  }
  assert(minGap >= 24, `two jumps only ${minGap.toFixed(1)} m apart`);
  return `closest two jumps ${minGap.toFixed(0)} m apart`;
});

await test('the same amount of obstacles along the whole run', async () => {
  const halves = [[0, 0], [0, 0]]; // [obstacles, forest+snow-field area samples] for 150-1150 m and 1150-2150 m
  for (const seed of ['test-alpha', 'test-bravo', 'test-charlie']) {
    await ev(seed => T.start('daily', seed), seed);
    const r = await ev(() => {
      const out = [[0, 0], [0, 0]], half = d => (d < 1150 ? 0 : 1), inRange = d => d >= 150 && d < 2150;
      const open = (x, d) => { const b = __dd.biome(x, d); return b === 'Forest' || b === 'Plains'; };
      for (const o of T.scan(2200, c => c.obs.filter(o => ['tree', 'rock', 'log', 'stump'].includes(o.kind) && Math.abs(o.x) < 28)))
        if (inRange(o.d) && open(o.x, o.d)) out[half(o.d)][0]++;
      for (let d = 150; d < 2150; d += 10) for (let x = -26; x <= 26; x += 4) if (open(x, d)) out[half(d)][1]++;
      return out;
    });
    for (const k of [0, 1]) { halves[k][0] += r[k][0]; halves[k][1] += r[k][1]; }
  }
  const early = halves[0][0] / halves[0][1], late = halves[1][0] / halves[1][1], ratio = late / early;
  assert(ratio > 0.75 && ratio < 1.33, `density changes along the run: early ${early.toFixed(3)}, late ${late.toFixed(3)} per sample`);
  return `late / early density ${ratio.toFixed(2)}`;
});

await test('snowmen are smashed: small slowdown, no bounce, no warning', async () => {
  const f = await findOn(c => c.obs.filter(o => o.kind === 'snowman'), 2200);
  assert(f, 'no snowman on any test map');
  const r = await ev(([seed, o]) => T.start('endless', seed).then(() => {
    T.place({ x: o.x, d: o.d - 3, v: 20 }); let stun = false; __dd.drive(30, st => { if (st.stun > 0) stun = true; return { steer: 0, jump: false, flip: 0 }; });
    const me = [...__dd.chunks.values()].flatMap(c => c.obs).find(p => p.kind === 'snowman' && Math.abs(p.x - o.x) < 0.01 && Math.abs(p.d - o.d) < 0.01);
    return { phase: __dd.phase, stun, warn: __dd.st.warn, smashed: me && me.smashed, v: __dd.st.v };
  }), [f.seed, f.found[0]]);
  assert(r.smashed && r.phase === 'play' && !r.stun && r.warn <= 0, `snowman did not behave ${JSON.stringify(r)}`);
});

await test('NPC skiers never ride inside a safe lane', async () => {
  const f = await findOn(c => c.animals.filter(a => a.kind === 'skier'), 3000);
  assert(f, 'no NPC skier on any test map');
  const worst = await ev(([seed, n]) => T.start('endless', seed).then(() => {
    __dd.god(); const s = __dd.st; let worst = Infinity;
    T.place({ x: 0, d: n.d0 - 95, v: 2 });
    const npc = [...__dd.chunks.values()].flatMap(c => c.animals).find(a => a.kind === 'skier' && Math.abs(a.x0 - n.x0) < 0.01);
    for (let k = 0; k < 60 * 12; k++) { __dd.drive(1, () => ({ steer: 0, jump: false, flip: 0 })); s.x = 0; s.v = 2; if (npc.trig) worst = Math.min(worst, ...[0, 1].map(l => Math.abs(npc.x - __dd.laneX(l, npc.d)) - 3.2)); }
    __dd.ungod(); return worst;
  }), [f.seed, f.found[0]]);
  assert(worst >= 0.9, `an NPC skier came ${(-worst).toFixed(1)} m into a lane`);
  return `closest to a lane edge ${worst.toFixed(1)} m`;
});

await test('coins: one line at most per 60 m, lines never overlap', async () => {
  const res = [];
  for (const seed of ['test-alpha', 'test-bravo', 'test-charlie']) {
    await ev(seed => T.start('daily', seed), seed);
    res.push(await ev(() => {
      const coins = T.scan(2200, c => c.coins.map(k => Object.assign(k, { chunk: c.i }))); // original objects, so each coin counts once
      let close = 0; // coins of different lines (chunks) closer than 2.5 m
      for (const a of coins) for (const b of coins) if (a.chunk < b.chunk && Math.hypot(a.x - b.x, a.d - b.d) < 2.5) close++;
      const perChunk = new Map(); for (const k of coins) perChunk.set(k.chunk, (perChunk.get(k.chunk) || 0) + 1);
      return { coins: coins.length, close, maxPerChunk: Math.max(...perChunk.values()) };
    }));
  }
  for (const r of res) { assert(r.close === 0, `coin lines overlap ${JSON.stringify(r)}`); assert(r.maxPerChunk <= 8, `more than one line in a chunk ${JSON.stringify(r)}`); }
  return res.map(r => `${r.coins} coins`).join(', ') + ' on 2.2 km';
});

await test('spinning on a jump barely changes your direction', async () => {
  const f = await findOn(c => c.ramps.filter(r => r.size >= 1 && !r.lip), 3000);
  assert(f, 'no medium/big jump on any test map');
  const r = await ev(([seed, rp]) => T.start('endless', seed).then(() => {
    __dd.god(); T.place({ x: rp.x, d: rp.d - rp.len / 2 - 4, v: 24 });
    let th0 = null, th1 = 0, spin = 0;
    __dd.drive(240, st => { if (st.air && th0 === null) th0 = st.th; if (st.air) { th1 = st.th; spin = st.spin; } return { steer: st.air ? 1 : 0, jump: false, flip: 0 }; });
    __dd.ungod(); return { turn: Math.abs(th1 - (th0 || 0)), spin };
  }), [f.seed, f.found[0]]);
  assert(r.spin > 3, `no spin happened ${JSON.stringify(r)}`);
  assert(r.turn < 0.2, `direction changed by ${(r.turn * 57.3).toFixed(0)} degrees while spinning`);
  return `${(r.spin / Math.PI * 180).toFixed(0)}° spin, direction changed by ${(r.turn * 57.3).toFixed(0)}°`;
});

await test('ice spikes on glaciers: small ones can be hopped, big ones hit', async () => {
  const f = await findOn(c => c.obs.filter(o => o.kind === 'icespike' && Math.abs(o.x) < 25), 3000);
  assert(f, 'no ice spikes on any test map');
  const small = f.found.find(o => o.h < 5), big = f.found.find(o => o.h >= 99);
  const run = (o, hop) => ev(([seed, o, hop]) => T.start('endless', seed).then(() => {
    T.place({ x: o.x, d: o.d - 3.2, v: 12 }); let hit = false;
    __dd.drive(40, st => { if (st.stun > 0) hit = true; return { steer: 0, jump: hop && st.d < o.d - 3, flip: 0 }; }); return hit;
  }), [f.seed, o, hop]);
  if (small) assert(!(await run(small, true)), 'hopping over a small ice spike field still hit it');
  if (big) assert(await run(big, false), 'riding into a big ice spike cluster did not hit it');
  return `${f.found.length} spike clusters on the map (${f.found.filter(o => o.h >= 99).length} big)`;
});

await test('hop has a cooldown', async () => {
  await ev(() => T.start('daily', 'test-alpha'));
  const hops = await ev(() => { __dd.god(); T.place({ x: 0, d: 50, v: 10 }); let n = 0, was = false; __dd.drive(300, st => { if (st.air && !was) n++; was = st.air; return { steer: 0, tuck: false, jump: true }; }); __dd.ungod(); return n; });
  assert(hops <= 3, `${hops} hops in 5 s`);
  return `${hops} hops in 5 s with jump held`;
});

await test('crevasses are fatal', async () => {
  await ev(() => T.start('daily', 'test-charlie'));
  const r = await ev(() => {
    let crevs = []; for (const seed of ['test-charlie']) crevs = T.scan(2200, c => c.crevs);
    if (!crevs.length) return { none: true };
    const c = crevs[0]; T.place({ x: c.x, d: c.d - 4, v: 10 }); T.ride(60); return { phase: __dd.phase, n: crevs.length };
  });
  assert(r.none || r.phase === 'over', 'rode through a crevasse');
  return r.none ? 'no crevasse on this map' : `${r.n} crevasses on the map`;
});

await test('houses: walls are solid, solid houses stop you, rideable roofs can be ridden over', async () => {
  await ev(() => T.start('daily', 'test-alpha'));
  // every scenario gets a fresh run, so a crash in one cannot stop the next
  const r = await ev(async () => {
    const huts = T.scan(2200, c => c.huts);
    const res = { houses: huts.length, rideable: huts.filter(h => h.ride).length };
    const fresh = async () => { await T.start('daily', 'test-alpha'); __dd.god(); T.scan(2200, () => []); __dd.ungod(); };
    const ride = huts.find(h => h.ride);
    if (ride) { await fresh(); T.place({ x: ride.x, d: ride.d - 9, v: 12 }); let onRoof = false; __dd.drive(120, st => { if (!st.air && st.yOff > 0.5) onRoof = true; return { steer: 0, jump: false }; }); res.rode = onRoof; res.alive = __dd.phase === 'play'; }
    // a solid house: riding straight at its uphill wall stops you
    const solid = huts.find(h => !h.ride);
    if (solid) { await fresh(); T.place({ x: solid.x, d: solid.d - 9, v: 12 }); let hit = false; __dd.drive(120, st => { if (st.stun > 0) hit = true; return { steer: 0, jump: false }; }); res.solidHit = hit || __dd.phase !== 'play'; }
    const h = huts[0], side = h.x > 0 ? -1 : 1; // approach the side wall from the middle of the slope
    await fresh(); T.place({ x: h.x - side * 6, d: h.d - 1, v: 8, th: side * 1.2, md: side * 1.2 }); let hit = false; __dd.drive(90, st => { if (st.stun > 0) hit = true; return { steer: 0, jump: false }; });
    res.wallHit = hit;
    return res;
  });
  assert(r.houses > 0, 'no houses');
  assert(r.wallHit, 'side wall did not stop you');
  assert(r.rode === undefined || (r.rode && r.alive), `could not ride over a rideable roof ${JSON.stringify(r)}`);
  assert(r.solidHit !== false, 'rode through the uphill wall of a solid house');
  return `${r.houses} houses, ${r.rideable} rideable`;
});

await test('avalanche only catches you when you are slow', async () => {
  await ev(() => T.start('daily', 'test-alpha'));
  const r = await ev(() => {
    __dd.god(); const s = __dd.st; T.place({ x: 0, d: 500, v: 20 }); s.aD = 420;
    __dd.drive(600, () => ({ steer: 0, tuck: true, jump: false })); const gap = s.d - s.aD;
    __dd.drive(60 * 25, st => { st.th = st.md = 1.45; st.x = 0; return { steer: 0, tuck: false, jump: false }; });
    return { gap: Math.round(gap), phase: __dd.phase };
  });
  assert(r.gap > 60, `avalanche too close while cruising (${r.gap} m)`);
  assert(r.phase === 'over', 'avalanche never caught a crawling rider');
});

await test('finishing: hockey stop, result screen, ghost saved and loaded', async () => {
  await ev(() => { localStorage.clear(); localStorage.setItem('dd2:name', 'Tester'); });
  await ev(() => T.start('daily'));
  const r = await ev(() => { __dd.god(); const s = __dd.st; for (let k = 0; k < 60 * 240 && !s.finished; k++) { if (k % 30 === 0) __dd.ensure(); s.aD = Math.min(s.aD, s.d - 40); __dd.step(1); } return { finished: s.finished, ms: s.finishMs }; });
  assert(r.finished, 'did not reach the finish');
  // after the line you brake to a stop, then the result shows
  await page.waitForFunction(() => !document.getElementById('over').hidden, null, { timeout: 30000 });
  const stop = await ev(() => ({ v: __dd.st.v, past: __dd.st.d - 2200, title: document.getElementById('overTitle').textContent }));
  assert(stop.v < 0.6 && stop.past < 80, `did not stop after the finish ${JSON.stringify(stop)}`);
  await ev(() => T.start('daily'));
  const g = await ev(() => __dd.ghost && __dd.ghost.ms);
  assert(g === r.ms, `ghost not loaded (${g} vs ${r.ms})`);
  return `finish ${(r.ms / 1000).toFixed(1)} s, stopped ${stop.past.toFixed(0)} m after the line`;
});

await test('map is mainly forest and snow fields, villages and glaciers are rare zones', async () => {
  const shares = [];
  for (const seed of ['test-alpha', 'test-bravo', 'test-charlie']) {
    await ev(seed => T.start('daily', seed), seed);
    shares.push(await ev(() => { const n = {}; let t = 0; for (let d = 0; d < 2200; d += 10) for (let x = -34; x <= 34; x += 4) { const b = __dd.biome(x, d); n[b] = (n[b] || 0) + 1; t++; } for (const k in n) n[k] = Math.round(n[k] / t * 100); return n; }));
  }
  for (const n of shares) assert((n.Forest || 0) + (n.Plains || 0) >= 70, `forest + snow fields only ${JSON.stringify(n)}`);
  assert(shares.some(n => n.Village) && shares.some(n => n.Glacier), `no village or no glacier on any map ${JSON.stringify(shares)}`);
  return shares.map(n => Object.entries(n).map(([k, v]) => `${k} ${v}%`).join(' ')).join(' | ');
});

await test('snow bridges hold when you are fast and collapse when you are slow', async () => {
  const f = await findOn(c => c.crevs.filter(k => k.bridge), 3000);
  assert(f, 'no snow bridge on any test map');
  const run = v => ev(([seed, k, v]) => T.start('endless', seed).then(() => {
    const t = k.bridge.t; T.place({ x: k.x + k.ca * t, d: k.d + k.sa * t - 3.5, v }); T.ride(50, { tuck: true }); return __dd.phase;
  }), [f.seed, f.found[0], v]);
  assert(await run(22) === 'play', 'fell through a snow bridge at speed');
  assert(await run(8) === 'over', 'slow ride over a snow bridge did not collapse it');
});

await test('slalom gates give a boost', async () => {
  const f = await findOn(c => c.gates, 3000);
  assert(f, 'no gates on any test map');
  const r = await ev(([seed, gt]) => T.start('endless', seed).then(() => { __dd.god(); T.place({ x: gt.x, d: gt.d - 2, v: 12 }); T.ride(20); return __dd.st.gates; }), [f.seed, f.found[0]]);
  assert(r >= 1, 'passing a gate did not count');
});

await test('creeks: the water stops you, the bridges get you across', async () => {
  const f = await findOn(c => (c.creek ? [c.creek] : []), 3000);
  assert(f, 'no creek on any test map');
  const run = onBridge => ev(([seed, k, onBridge]) => T.start('endless', seed).then(() => {
    const x = onBridge ? k.bridges[0] : (k.bridges.every(b => Math.abs(b - 0) > 5) ? 0 : 30);
    const cd = k.d + 2.2 * Math.sin(x * 0.15 + k.ph);
    T.place({ x, d: cd - 4, v: 14 }); let splashed = false; __dd.drive(40, st => { if (st.splash > 0) splashed = true; return { steer: 0, tuck: false, jump: false }; }); return splashed;
  }), [f.seed, f.found[0], onBridge]);
  assert(await run(false), 'riding into the creek did not splash');
  assert(!(await run(true)), 'crossing on a bridge splashed');
});

await test('mogul fields slow you down unless you ride straight', async () => {
  const f = await ev(async () => { for (const seed of ['test-alpha', 'test-bravo', 'test-charlie', 'test-delta']) { await T.start('endless', seed); for (let d = 150; d < 3000; d += 5) for (let x = -30; x <= 30; x += 3) if (__dd.mogulAt(x, d) > 0.9 && __dd.mogulAt(x, d + 8) > 0.9) return { seed, x, d }; } return null; });
  assert(f, 'no mogul field on any test map');
  const run = th => ev(([f, th]) => T.start('endless', f.seed).then(() => { __dd.god(); T.place({ x: f.x, d: f.d, v: 15, th, md: th }); T.ride(40); return __dd.st.v; }), [f, th]);
  const angled = await run(0.6), straight = await run(0);
  assert(straight > angled + 1, `riding straight did not help (${angled.toFixed(1)} vs ${straight.toFixed(1)} m/s)`);
  return `after 0.7 s: ${(angled * 3.6).toFixed(0)} km/h at an angle, ${(straight * 3.6).toFixed(0)} km/h straight`;
});

await test('logs: a hop clears them, riding into them hits', async () => {
  const f = await findOn(c => c.obs.filter(o => o.kind === 'log'), 3000);
  assert(f, 'no logs on any test map');
  const run = hop => ev(([seed, o, hop]) => T.start('endless', seed).then(() => {
    T.place({ x: o.x, d: o.d - 3.2, v: 12 }); let hit = false; __dd.drive(40, st => { if (st.stun > 0) hit = true; return { steer: 0, tuck: false, jump: hop && st.d < o.d - 3 }; }); return hit || __dd.phase !== 'play';
  }), [f.seed, f.found[0], hop]);
  assert(!(await run(true)), 'hop over a log still hit it');
  assert(await run(false), 'riding into a log did not hit it');
});

await test('every quality level renders (automatic quality steps down on slow devices)', async () => {
  await ev(() => T.start('daily', 'test-alpha'));
  for (const q of [3, 2, 1, 0]) { await ev(q => __dd.quality(q), q); await page.waitForTimeout(400); }
  const r = await ev(() => ({ calls: __dd.renderer.info.render.calls, q: __dd.quality(0) }));
  assert(r.calls > 0 && r.q === 0, `quality switching failed ${JSON.stringify(r)}`);
});

await test('no JavaScript errors', async () => { assert(pageErrors.length === 0, pageErrors.join('\n')); });

await browser.close();
server.close();
console.log(failed ? `\n${failed} test(s) failed` : '\nall tests passed');
process.exit(failed ? 1 : 0);
