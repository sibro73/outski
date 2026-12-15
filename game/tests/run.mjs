// Gameplay tests: builds a debug bundle, serves it locally and drives the game in headless Chrome.
// Run with `npm test` (needs Google Chrome installed, or CHROME_PATH pointing to a Chromium binary).
// The checks are properties that must hold on any map, so they run on several seeds.
import { chromium } from 'playwright-core';
import { execFileSync } from 'child_process';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIN = JSON.parse(fs.readFileSync(path.join(root, '..', 'rules.json'), 'utf8')).dailyFinishM; // daily course length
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
      const ctl = st => { const look = st.d + 6 + st.v * 0.4, tx = D.laneX(lane, look), want = Math.atan2(tx - st.x, look - st.d); return { steer: st.air && st.rampAir && (!st.soft || st.spinArm) ? 0 : Math.max(-1, Math.min(1, (want - (st.surf === 2 ? st.md : st.th)) * 4)), tuck: true, jump: deerAhead(st) }; }; // steer in plain air and on hill flights before a spin is armed, not on trick jumps (that would spin)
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
  if (process.env.ONLY && !process.env.ONLY.split("|").some(o => name.includes(o))) return; // ONLY=part-of-name runs just the matching tests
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
      assert(r.alive && r.d >= FIN && r.bumps === 0 && r.crashes === 0, `lane ${lane}: ${JSON.stringify(r)}`);
      res.push(r.maxErr);
    }
    return `max distance from lane centre ${res.join(' / ')} m`;
  });
}
// first in the suite, while the page has compiled little: a shader compiled mid-run freezes the game for 50-300 ms
await test('after the warm-up in the start screen, riding the daily of today compiles no new shaders', async () => {
  const r = await ev(async () => {
    const R = __dd.renderer, raf = () => new Promise(ok => requestAnimationFrame(ok));
    await __dd.warm(); await raf();
    const p0 = R.info.programs.length, at = [];
    await T.start('daily'); __dd.god(); await raf();
    while (__dd.st.d < 990 && __dd.phase === 'play') {
      const p = R.info.programs.length; __dd.st.aD = __dd.st.d - 60; __dd.step(20); await raf();
      if (R.info.programs.length > p) at.push(Math.round(__dd.st.d) + ' m');
    }
    __dd.ungod();
    return { at, d: Math.round(__dd.st.d), total: R.info.programs.length - p0 };
  });
  assert(r.d > 940 && !r.at.length && r.total === 0, `new shaders while riding ${JSON.stringify(r)}`);
  return `rode ${r.d} m`;
});

await test('safe lanes are never blocked (endless map, 3000 m)', async () => {
  for (const lane of [0, 1]) {
    await ev(() => T.start('endless', 'test-endless'));
    const r = await ev(lane => T.followLane(lane, 3000), lane);
    assert(r.alive && r.d >= 3000 && r.bumps === 0 && r.crashes === 0, `lane ${lane}: ${JSON.stringify(r)}`);
  }
});

await test('every hit ends the run, also at low speed', async () => {
  await ev(() => T.start('daily', 'test-alpha'));
  const r = await ev(() => {
    const trees = T.scan(2200, c => c.obs.filter(o => o.kind === 'tree' && Math.abs(o.x) < 25));
    const t = trees.find(o => o.d > 400 && trees.every(p => p === o || Math.hypot(p.x - o.x, p.d - o.d) > 5));
    T.place({ x: t.x, d: t.d - 3, v: 10 }); T.ride(40); return __dd.phase;
  });
  assert(r === 'over', 'a slow hit did not end the run');
});

await test('a fatal crash plays the slow-motion fall, then shows the result', async () => {
  await ev(() => T.start('daily', 'test-alpha'));
  const r = await ev(() => {
    const trees = T.scan(2200, c => c.obs.filter(o => o.kind === 'tree' && Math.abs(o.x) < 25));
    const t = trees.find(o => o.d > 200 && trees.every(p => p === o || Math.hypot(p.x - o.x, p.d - o.d) > 5));
    T.place({ x: t.x, d: t.d - 9, v: 20 }); const d0 = t.d - 9; T.ride(60);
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

await test('flips: full front- and backflips score, half a flip crashes, holding ↓ into a jump flips right away', async () => {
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
  assert(tuck.maxFlip > 2, `holding ↓ from before the jump should flip right away ${JSON.stringify(tuck)}`);
});

await test('one speed mode: you ride at the limit, steering costs at most 10%', async () => {
  await ev(() => T.start('endless', 'test-bravo')); // endless: no finish line in the way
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

await test('rocks, logs and stumps get denser further down', async () => {
  const halves = [[0, 0], [0, 0]]; // [obstacles, forest+snow-field area samples] for 150-1150 m and 1150-2150 m
  for (const seed of ['test-alpha', 'test-bravo', 'test-charlie']) {
    await ev(seed => T.start('daily', seed), seed);
    const r = await ev(() => {
      const out = [[0, 0], [0, 0]], half = d => (d < 1150 ? 0 : 1), inRange = d => d >= 150 && d < 2150;
      const open = (x, d) => { const b = __dd.biome(x, d); return b === 'Forest' || b === 'Plains'; };
      for (const o of T.scan(2200, c => c.obs.filter(o => ['rock', 'log', 'stump'].includes(o.kind) && !o.ridge && Math.abs(o.x) < 28)))
        if (inRange(o.d) && open(o.x, o.d)) out[half(o.d)][0]++;
      for (let d = 150; d < 2150; d += 10) for (let x = -26; x <= 26; x += 4) if (open(x, d)) out[half(d)][1]++;
      return out;
    });
    for (const k of [0, 1]) { halves[k][0] += r[k][0]; halves[k][1] += r[k][1]; }
  }
  const early = halves[0][0] / halves[0][1], late = halves[1][0] / halves[1][1], ratio = late / early;
  assert(ratio > 1.1 && ratio < 2.2, `density should grow along the run: early ${early.toFixed(3)}, late ${late.toFixed(3)} per sample`);
  return `late / early density ${ratio.toFixed(2)}`;
});

await test('snowmen are smashed: small slowdown, the run goes on', async () => {
  const f = await findOn(c => c.obs.filter(o => o.kind === 'snowman'), 2200);
  assert(f, 'no snowman on any test map');
  const r = await ev(([seed, o]) => T.start('endless', seed).then(() => {
    T.place({ x: o.x, d: o.d - 3, v: 20 }); let stun = false; __dd.drive(30, st => { if (st.stun > 0) stun = true; return { steer: 0, jump: false, flip: 0 }; });
    const me = [...__dd.chunks.values()].flatMap(c => c.obs).find(p => p.kind === 'snowman' && Math.abs(p.x - o.x) < 0.01 && Math.abs(p.d - o.d) < 0.01);
    return { phase: __dd.phase, stun, smashed: me && me.smashed, v: __dd.st.v };
  }), [f.seed, f.found[0]]);
  assert(r.smashed && r.phase === 'play' && !r.stun, `snowman did not behave ${JSON.stringify(r)}`);
});

await test('NPC skiers never ride inside a safe lane', async () => {
  const f = await findOn(c => c.animals.filter(a => a.kind === 'skier'), 3000);
  assert(f, 'no NPC skier on any test map');
  const worst = await ev(([seed, n]) => T.start('endless', seed).then(() => {
    __dd.god(); const s = __dd.st; let worst = Infinity;
    T.place({ x: 0, d: n.d0 - 95, v: 2 });
    const npc = [...__dd.chunks.values()].flatMap(c => c.animals).find(a => a.kind === 'skier' && Math.abs(a.x0 - n.x0) < 0.01);
    for (let k = 0; k < 60 * 12; k++) { __dd.drive(1, () => ({ steer: 0, jump: false, flip: 0 })); s.x = 0; s.v = 2; if (npc.trig) worst = Math.min(worst, ...[0, 1].map(l => Math.abs(npc.x - __dd.laneX(l, npc.d)) - __dd.laneHalf(npc.d))); }
    __dd.ungod(); return worst;
  }), [f.seed, f.found[0]]);
  assert(worst >= 0.9, `an NPC skier came ${(-worst).toFixed(1)} m into a lane`);
  return `closest to a lane edge ${worst.toFixed(1)} m`;
});

await test('NPC skiers move smoothly (no jumps across a lane)', async () => {
  const f = await findOn(c => c.animals.filter(a => a.kind === 'skier'), 3000);
  assert(f, 'no NPC skier on any test map');
  const r = await ev(([seed, list]) => (async () => {
    let jump = 0, lane = Infinity;
    for (const n of list) {
      await T.start('endless', seed); __dd.god(); const s = __dd.st;
      T.place({ x: 0, d: n.d0 - 95, v: 2 });
      const npc = [...__dd.chunks.values()].flatMap(c => c.animals).find(a => a.kind === 'skier' && Math.abs(a.x0 - n.x0) < 0.01 && Math.abs(a.d0 - n.d0) < 0.01);
      let px = null;
      for (let k = 0; k < 60 * 12; k++) {
        __dd.drive(1, () => ({ steer: 0, jump: false, flip: 0 })); s.x = 0; s.v = 2;
        if (!npc.trig) continue;
        if (px !== null) jump = Math.max(jump, Math.abs(npc.x - px));
        px = npc.x; lane = Math.min(lane, ...[0, 1].map(l => Math.abs(npc.x - __dd.laneX(l, npc.d)) - __dd.laneHalf(npc.d)));
      }
      __dd.ungod();
    }
    return { jump, lane, n: list.length };
  })(), [f.seed, f.found.slice(0, 12)]);
  assert(r.jump < 0.4, `an NPC skier jumped ${r.jump.toFixed(2)} m sideways in one step`);
  assert(r.lane >= 0.9, `an NPC skier came ${(-r.lane).toFixed(1)} m into a lane`);
  return `${r.n} skiers, biggest step ${r.jump.toFixed(2)} m, closest to a lane ${r.lane.toFixed(1)} m`;
});

await test('coins: one line at most per 60 m, lines never overlap', async () => {
  const res = [];
  for (const seed of ['test-alpha', 'test-bravo', 'test-charlie']) {
    await ev(seed => T.start('daily', seed), seed);
    res.push(await ev(() => {
      const coins = T.scan(2200, c => c.coins.filter(k => !k.kind).map(k => Object.assign(k, { chunk: c.i }))); // original objects, so each coin counts once; arcs over kickers and hollow-way banks are their own thing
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
    let landed = false, airT = 0; // only the first flight counts (another jump may follow)
    __dd.drive(240, st => { if (st.air && !landed) { if (th0 === null) th0 = st.th; th1 = st.th; airT += 1 / 60; spin = Math.max(spin, Math.abs(st.spin)); } else if (th0 !== null) landed = true; return { steer: st.air ? 1 : 0, jump: false, flip: 0 }; });
    __dd.ungod(); return { turn: Math.abs(th1 - (th0 || 0)) / Math.max(1, airT), spin }; // per second of air beyond the first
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
    __dd.drive(40, st => { if (st.stun > 0) hit = true; return { steer: 0, jump: hop && st.d < o.d - 3, flip: 0 }; }); return hit || __dd.phase !== 'play';
  }), [f.seed, o, hop]);
  if (small) assert(!(await run(small, true)), 'hopping over a small ice spike field still hit it');
  if (big) assert(await run(big, false), 'riding into a big ice spike cluster did not hit it');
  return `${f.found.length} spike clusters on the map (${f.found.filter(o => o.h >= 99).length} big)`;
});

await test('you can hop again as soon as you land', async () => {
  await ev(() => T.start('daily', 'test-alpha'));
  const r = await ev(() => { __dd.god(); T.place({ x: 0, d: 50, v: 10 }); let n = 0, was = false, gap = 99, t = 0, landT = null;
    __dd.drive(300, st => { t++; if (st.air && !was) { n++; if (landT !== null) gap = Math.min(gap, t - landT); } if (!st.air && was) landT = t; was = st.air; return { steer: 0, jump: true, flip: 0 }; });
    __dd.ungod(); return { n, gap }; });
  assert(r.n >= 5 && r.gap <= 2, `hops ${JSON.stringify(r)}`);
  return `${r.n} hops in 5 s, next hop ${r.gap} frame(s) after landing`;
});

await test('butt jiggle: a hop makes the glutes bounce, they settle again, the setting turns it off', async () => {
  await ev(() => T.start('daily', 'test-alpha'));
  const hop = () => ev(async () => {
    const raf = () => new Promise(ok => requestAnimationFrame(ok));
    __dd.god(); T.place({ x: 0, d: 50, v: 10 });
    for (let k = 0; k < 10; k++) await raf();
    __dd.drive(1, () => ({ steer: 0, jump: true, flip: 0 }));
    const seen = [];
    for (let k = 0; k < 60; k++) { await raf(); seen.push(__dd.jiggle.offset()); }
    __dd.ungod();
    return { peak: Math.max(...seen), late: Math.max(...seen.slice(-15)), glutes: __dd.scene.getObjectByName('glute') ? 1 : 0 };
  });
  const on = await hop();
  assert(on.glutes && on.peak > 0.01 && on.late < on.peak / 3, `with jiggle ${JSON.stringify(on)}`);
  await ev(() => __dd.jiggle.set(false));
  const off = await hop();
  const saved = await ev(() => localStorage.getItem('dd2:jiggle'));
  await ev(() => __dd.jiggle.set(true));
  assert(off.peak === 0 && saved === '0', `switched off ${JSON.stringify(off)}, saved ${saved}`);
  return `peak ${(on.peak * 100).toFixed(1)} cm, ${(on.late * 100).toFixed(1)} cm at the end`;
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

await test('houses: walls are deadly, rideable roofs can be ridden over', async () => {
  await ev(() => T.start('daily', 'test-alpha'));
  // every scenario gets a fresh run, so a crash in one cannot stop the next
  const r = await ev(async () => {
    const huts = T.scan(2200, c => c.huts);
    const res = { houses: huts.length, rideable: huts.filter(h => h.ride).length };
    const fresh = async () => { await T.start('daily', 'test-alpha'); __dd.god(); T.scan(2200, () => []); __dd.ungod(); __dd.movers(false); }; // no traffic: this is about the houses
    const ride = huts.find(h => h.ride);
    if (ride) { await fresh(); T.place({ x: ride.x, d: ride.d - 9, v: 12 }); let onRoof = false; __dd.drive(120, st => { if (!st.air && st.yOff > 0.5) onRoof = true; return { steer: 0, jump: false }; }); res.rode = onRoof; res.alive = __dd.phase === 'play'; }
    // a hop just before a rideable roof lands on it (the roof rises faster than the hop: it once was a wall from inside)
    res.earlyJumpDeaths = [];
    for (const h of huts.filter(q => q.ride).slice(0, 3)) for (const before of [1, 2, 4, 6, 8]) {
      const edge = h.d - 4.3 * h.s; await fresh(); T.place({ x: h.x, d: edge - 20, v: 20 }); let jumped = false;
      __dd.drive(150, st => { st.x = h.x; const j = !jumped && st.d >= edge - before; if (j) jumped = true; return { steer: 0, jump: j, flip: 0 }; });
      if (__dd.phase !== 'play' && __dd.st.d > edge - 1 && __dd.st.d < h.d + 4.3 * h.s + 1) res.earlyJumpDeaths.push(before); // at this house, not at the next thing downhill
    }
    // a solid house: riding straight at its uphill wall stops you
    const solid = huts.find(h => !h.ride);
    if (solid) { await fresh(); T.place({ x: solid.x, d: solid.d - 9, v: 12 }); let hit = false; __dd.drive(120, st => { if (st.stun > 0) hit = true; return { steer: 0, jump: false }; }); res.solidHit = hit || __dd.phase !== 'play'; }
    const h = huts[0], side = h.x > 0 ? -1 : 1; // approach the side wall from the middle of the slope
    await fresh(); T.place({ x: h.x - side * 6, d: h.d - 1, v: 8, th: side * 1.2, md: side * 1.2 }); __dd.drive(90, () => ({ steer: 0, jump: false }));
    res.wallHit = __dd.phase !== 'play';
    __dd.movers(true);
    return res;
  });
  assert(r.houses > 0, 'no houses');
  assert(r.wallHit, 'riding into a side wall did not end the run');
  assert(r.rode === undefined || (r.rode && r.alive), `could not ride over a rideable roof ${JSON.stringify(r)}`);
  assert(r.solidHit !== false, 'rode through the uphill wall of a solid house');
  assert(!r.earlyJumpDeaths.length, `hopping before a rideable roof crashed (jump ${r.earlyJumpDeaths.join(', ')} m before the edge)`);
  return `${r.houses} houses, ${r.rideable} rideable; hops 1-8 m before a rideable roof all land on it`;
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
  const stop = await ev(FIN => ({ v: __dd.st.v, past: __dd.st.d - FIN, title: document.getElementById('overTitle').textContent }), FIN);
  assert(stop.v < 0.6 && stop.past < 80, `did not stop after the finish ${JSON.stringify(stop)}`);
  await ev(() => T.start('daily'));
  const g = await ev(() => __dd.ghost && __dd.ghost.ms);
  assert(g === r.ms, `ghost not loaded (${g} vs ${r.ms})`);
  return `finish ${(r.ms / 1000).toFixed(1)} s, stopped ${stop.past.toFixed(0)} m after the line`;
});

await test('every daily has a village, forest and snow fields still make up most of the map', async () => {
  const shares = [];
  for (const seed of ['test-alpha', 'test-bravo', 'test-charlie', 'test-delta']) {
    await ev(seed => T.start('daily', seed), seed);
    shares.push(await ev(FIN => { const n = {}; let t = 0; for (let d = 0; d < FIN; d += 10) for (let x = -26; x <= 26; x += 4) { const b = __dd.biome(x, d); n[b] = (n[b] || 0) + 1; t++; } for (const k in n) n[k] = Math.round(n[k] / t * 100); return n; }, FIN));
  }
  for (const n of shares) {
    assert(n.Village > 0, `a daily without a village ${JSON.stringify(n)}`);
    assert((n.Forest || 0) + (n.Plains || 0) >= 50, `forest + snow fields only ${JSON.stringify(n)}`);
  }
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

await test('tutorial in the first run: slow motion and key hints, only once', async () => {
  await ev(() => { __dd.tutorial(true); });
  await ev(() => T.start('daily', 'test-alpha'));
  await page.waitForFunction(() => __dd.tut.cur === 'start' && !document.getElementById('tut').hidden, null, { timeout: 15000 });
  const slow = await ev(() => __dd.tut.timeScale);
  await page.keyboard.press('ArrowRight');
  assert(await ev(() => __dd.tut.cur === null && document.getElementById('tut').hidden), 'the start hint did not close with →');
  const normal = await ev(() => __dd.tut.timeScale);
  assert(slow <= 0.2 && normal === 1, `no slow motion while the hint was shown (${slow} vs ${normal})`);
  // a tree straight ahead
  await ev(() => {
    const trees = T.scan(650, c => c.obs.filter(o => o.kind === 'tree' && Math.abs(o.x) < 25));
    const huts = T.scan(700, c => c.huts.concat(c.crevs));
    const t = trees.find(o => o.d > 150 && trees.every(p => p === o || Math.hypot(p.x - o.x, p.d - o.d) > 5) && huts.every(h => Math.abs(h.d - o.d) > 50)); // no roof hint first
    __dd.god(); T.place({ x: t.x, d: t.d - 22, v: 12 }); __dd.ensure(); // scan() switches god mode off
  });
  await page.waitForFunction(() => __dd.tut.cur === 'tree', null, { timeout: 15000 }).catch(async e => { throw new Error('tree hint: ' + JSON.stringify(await ev(() => ({ tut: __dd.tut, d: __dd.st.d, x: __dd.st.x, phase: __dd.phase })))); });
  await page.keyboard.press('Space');
  assert(await ev(() => __dd.tut.cur === null), 'the tree hint did not close with Space');
  await ev(() => { __dd.ungod(); const s = __dd.st; s.aD = s.d; }); // end the run
  await page.waitForFunction(() => __dd.phase === 'over', null, { timeout: 15000 });
  const done = await ev(() => localStorage.getItem('dd2:tutorial'));
  await ev(() => T.start('daily', 'test-alpha'));
  const again = await ev(() => __dd.tut.on);
  await ev(() => { __dd.tutorial(false); });
  assert(done === 'done' && !again, `tutorial not finished after the first run (${done}, ${again})`);
  return `time scale ${slow} while a hint is shown`;
});

await test('180s, switch points and hill tricks: a 180 lands you backwards, riding backwards pays, hills allow tricks', async () => {
  await ev(() => T.start('endless', 'test-bravo'));
  const r = await ev(() => {
    const s = __dd.st, idle = () => ({ steer: 0, jump: false, flip: 0 }); __dd.god();
    // a 180 in the air (as off a kicker), landing straight backwards
    T.place({ x: 0, d: 400, v: 20 }); __dd.drive(1, idle);
    Object.assign(s, { air: true, rampAir: true, soft: false, spin: Math.PI, yOff: 1.5, yA: __dd.height(s.x, s.d) + 1.5, vyA: 0, airT: 0.8 });
    for (let n = 0; n < 120 && s.air; n++) __dd.drive(1, idle);
    const after180 = { sw: s.sw, phase: __dd.phase, stun: s.stun, trick: s.lastTrick };
    // ride backwards 4 s, then hop forward: the points are paid out
    const bonus0 = s.bonus, swAwards0 = s.swPts; __dd.drive(240, idle); const bonusDuring = s.bonus, swPts = s.swPts;
    for (let n = 0; n < 120 && s.sw; n++) __dd.drive(1, () => ({ steer: 0, jump: !s.air, flip: 0 })); // hop as soon as you are on the snow
    __dd.drive(60, idle);
    const paid = s.bonus - bonusDuring;
    // a hop on a hill (rollers) is a trick flight
    let hill = null; for (let d = 300; d < 3000 && !hill; d += 5) if (__dd.section(d) === 'Rollers' && __dd.section(d + 10) === 'Rollers') hill = d + 10;
    T.place({ x: __dd.laneX(0, hill), d: hill, v: 20 }); __dd.drive(1, () => ({ steer: 0, jump: true, flip: 0 }));
    const hillAir = { air: s.air, rampAir: s.rampAir, soft: s.soft };
    // without a hop, a hill that throws you up is plain air: no spinning
    T.place({ x: __dd.laneX(0, hill - 10), d: hill - 10, v: 26 }); let thrown = null;
    for (let n = 0; n < 60 * 4 && !thrown; n++) { __dd.drive(1, idle); if (s.air) thrown = { rampAir: s.rampAir }; }
    __dd.ungod();
    return { after180, swPts: Math.round(swPts - swAwards0), paid, hillAir, thrown, bestTrick: s.bestTrick };
  });
  assert(r.after180.sw && r.after180.phase === 'play' && r.after180.stun <= 0 && /180/.test(r.after180.trick), `a 180 should land you backwards ${JSON.stringify(r)}`);
  assert(r.swPts > 150 && r.paid >= r.swPts, `switch points should be collected backwards and paid when you turn forward ${JSON.stringify(r)}`);
  assert(r.hillAir.air && r.hillAir.rampAir && r.hillAir.soft, `a hop on a hill should allow tricks ${JSON.stringify(r)}`);
  assert(!r.thrown || !r.thrown.rampAir, `a hill throwing you up without a hop should not allow tricks ${JSON.stringify(r)}`);
  return `180 → ${r.after180.trick}; 4 s backwards paid ${r.paid} points`;
});

await test('tunnels: no step in the ground where a road leaves the slope, cars keep the road level into the portal', async () => {
  await ev(() => T.start('daily', 'test-alpha'));
  const r = await ev(() => {
    const cars = T.scan(1500, c => c.cars || []); if (!cars.length) return null;
    let step = 0;
    for (const cr of cars.slice(0, 40)) for (let x = 26; x < 34.5; x += 0.25) for (const s of [-1, 1]) step = Math.max(step, Math.abs(__dd.height(s * (x + 0.25), cr.d) - __dd.height(s * x, cr.d)));
    return { n: cars.length, step: +step.toFixed(2) };
  });
  assert(r, 'no village road on this map');
  assert(r.step < 0.2, `the road jumps in height beside the slope ${JSON.stringify(r)}`);
  return `${r.n} cars, biggest step along a road ${r.step} m per 25 cm`;
});

await test('rocks: ride over snowy rocks from uphill (also off-centre) and over small boulders without a hop', async () => {
  const res = [];
  for (const seed of ['test-alpha', 'test-bravo', 'test-charlie']) {
    await ev(seed => T.start('daily', seed), seed);
    res.push(...await ev(() => {
      const s = __dd.st, all = [];
      for (let d = 150; d < 900; d += 60) { Object.assign(s, { d, x: 0 }); __dd.ensure(); for (const c of __dd.chunks.values()) for (const o of c.obs) if (o.kind === 'rock' && o.top && !all.includes(o)) all.push(o); }
      const out = [];
      for (const o of all.slice(0, 6)) for (const off of o.drift ? [-0.6, 0, 0.6] : [0]) {
        const R = o.rad + 0.35;
        if (__dd.phase !== 'play') return out;
        T.place({ x: o.x + off * R, d: o.d - R - 2, v: 15 });
        let crashed = false;
        for (let n = 0; n < 90 && s.d < o.d + R + 0.5; n++) { __dd.drive(1, () => ({ steer: 0, jump: false, flip: 0 })); if (__dd.phase !== 'play') { crashed = true; break; } }
        const blame = crashed && [...__dd.chunks.values()].flatMap(c => c.obs).filter(q => Math.hypot(q.x - s.x, q.d - s.d) < (q.rad || 1) + 0.6).map(q => q === o ? 'this rock' : q.kind);
        out.push({ drift: !!o.drift, off, crashed, blame });
        if (crashed) return out;
      }
      return out;
    }));
  }
  const bad = res.filter(r => r.crashed && r.blame && r.blame.includes('this rock'));
  assert(res.filter(r => r.drift).length >= 3 && res.some(r => !r.drift), `too few rocks found ${JSON.stringify(res)}`);
  assert(!bad.length, `crashed riding over a rock ${JSON.stringify(bad)}`);
  return `${res.length} rides over rocks (${res.filter(r => !r.drift).length} small boulders), none crashed on the rock`;
});

await test('kickers: holding ↓ / ↑ from before the lip flips at once, a jump pressed on the kicker is an ollie (still a trick flight)', async () => {
  await ev(() => T.start('endless', 'test-alpha'));
  const r = await ev(() => {
    const s = __dd.st, k = T.scan(1500, c => c.ramps).find(q => q.size >= 1);
    const go = (inp, n0) => {
      __dd.god(); T.place({ x: k.x, d: k.d - k.len / 2 - 6, v: 20 });
      let air = null, n = 0;
      for (; n < 200; n++) { __dd.drive(1, () => inp(n)); if (s.air && !air) air = { rampAir: s.rampAir, vy: s.vyA }; if (air && s.airT > 0.3) break; }
      const out = { ...air, flip: +s.flip.toFixed(2) }; __dd.ungod(); return out;
    };
    const held = go(() => ({ steer: 0, jump: false, flip: 1 }));
    const plain = go(() => ({ steer: 0, jump: false, flip: 0 }));
    const ollie = go(n => ({ steer: 0, jump: s.d > k.d - k.len / 2 + 0.5 && !s.air && n % 4 === 0, flip: 0 }));
    return { held, plain, ollie };
  });
  assert(r.held.rampAir && r.held.flip > 0.5, `holding ↓ from before the lip should flip ${JSON.stringify(r)}`);
  assert(r.ollie.rampAir && r.ollie.vy > r.plain.vy + 1, `a jump on the kicker should be an ollie off the lip ${JSON.stringify(r)}`);
  return `flip after 0.3 s: ${r.held.flip} rad; take-off ${r.plain.vy.toFixed(1)} → ollie ${r.ollie.vy.toFixed(1)} m/s`;
});

await test('cars: you can land on the roof (Car Surf) and ride on it', async () => {
  const r = await ev(async () => {
    for (const seed of ['test-alpha', 'test-bravo', 'test-charlie', 'test-delta']) {
      await T.start('endless', seed); const s = __dd.st;
      let car = null;
      for (let d = 150; d < 1500 && !car; d += 40) { Object.assign(s, { d, x: 0 }); __dd.ensure(); for (const c of __dd.chunks.values()) { const cr = c.cars[0]; if (cr) { car = cr; break; } } }
      if (!car) continue;
      // stop the car in the middle of the road, fall onto the middle of its cab roof
      __dd.movers(true); car.sp = 0; car.off += (0 - __dd.carX(car, 0)) * car.dir; car.x = 0;
      let cx = 0; for (let x = -2; x <= 2; x += 0.1) if (car.top(x, car.d) > car.top(cx, car.d)) cx = x;
      __dd.ungod(); const bonus0 = s.bonus;
      T.place({ x: cx, d: car.d - 0.3, v: 2, air: true, rampAir: false, yOff: 2.6, yA: __dd.height(cx, car.d - 0.3) + 2.6, vyA: 0, airT: 0.3 });
      let onRoof = 0;
      for (let n = 0; n < 40 && __dd.phase === 'play'; n++) { __dd.drive(1, () => ({ steer: 0, jump: false, flip: 0 })); if (!s.air && s.yOff > 0.8) onRoof = Math.max(onRoof, s.yOff); }
      return { seed, carX: +car.x.toFixed(2), cx: +cx.toFixed(1), top: +car.top(cx, car.d).toFixed(2), onRoof: +onRoof.toFixed(2), phase: __dd.phase, bonus: s.bonus - bonus0, d: +(s.d - car.d).toFixed(2), y: +s.yOff.toFixed(2), why: __dd.st.crashN };
    }
    return null;
  });
  assert(r, 'no car found on 4 maps');
  assert(r.phase === 'play' && r.onRoof > 0.8 && r.bonus >= 150, `landing on a car roof should hold you and pay Car Surf ${JSON.stringify(r)}`);
  return `landed on the roof at ${r.onRoof} m (${r.seed}), +${r.bonus} points`;
});

await test('cars stream across village roads: riding into one is fatal, a hop clears it', async () => {
  await ev(() => T.start('daily', 'test-alpha'));
  // a car on the uphill lane of a road, and a moment when it is in the middle while the other lane is clear there
  const setup = () => ev(() => {
    const cars = T.scan(950, c => c.cars || []).sort((a, b) => a.d - b.d);
    for (const cr of cars.filter(c => c.dir > 0)) {
      const near = cars.filter(c => c !== cr && Math.abs(c.d - cr.d) < 0.5); // the rest of its lane
      for (let t = 5; t < 60; t += 0.01) {
        if (Math.abs(__dd.carX(cr, t + 0.45)) < 0.2 && near.every(o => Math.abs(__dd.carX(o, t + 0.45)) > 6)) return { d: cr.d, t };
      }
    }
    return null;
  });
  const run = async hop => {
    await ev(() => T.start('daily', 'test-alpha'));
    const p = await setup(); if (!p) return null;
    return ev(({ p, hop }) => {
      const s = __dd.st; T.place({ x: 0, d: p.d - 4.5, v: 10 }); s.t = p.t; __dd.movers(true);
      let n = 0;
      for (; n < 120 && __dd.phase === 'play' && s.d < p.d + 1.4; n++) /* just past this lane */ __dd.drive(1, () => ({ steer: 0, jump: hop && n === 2 })); // hop ~4 m before the car
      return { phase: __dd.phase, d: +(s.d - p.d).toFixed(1), y: +s.yOff.toFixed(2) };
    }, { p, hop });
  };
  const crash = await run(false), clear = await run(true);
  assert(crash, 'no car road on this map');
  assert(crash.phase === 'over', `riding into a car should end the run ${JSON.stringify(crash)}`);
  assert(clear.phase === 'play', `a hop should clear the car ${JSON.stringify(clear)}`);
  return `crash at ${crash.d} m, hop cleared it`;
});

await test('riding backwards: Space + Down turns you round, the camera stays behind, steering is inverted, Space turns you back', async () => {
  await ev(() => T.start('endless', 'test-bravo'));
  const r = await ev(() => {
    const s = __dd.st; __dd.god(); T.place({ x: 0, d: 60, v: 12 });
    __dd.drive(1, () => ({ steer: 0, jump: true, flip: 1 })); // Space + Down
    __dd.drive(60, () => ({ steer: 0, jump: false, flip: 0 }));
    const back = { sw: s.sw, swY: s.swY };
    const x0 = s.x; __dd.drive(20, () => ({ steer: 1, jump: false, flip: 0 })); // backwards → steers left (the camera still looks downhill)
    const reversed = s.x < x0;
    __dd.drive(40, () => ({ steer: 0, jump: false, flip: 0 }));
    __dd.drive(1, () => ({ steer: 0, jump: true, flip: 0 })); // Space alone
    __dd.drive(60, () => ({ steer: 0, jump: false, flip: 0 }));
    __dd.ungod();
    return { back, reversed, fwd: { sw: s.sw, swY: s.swY } };
  });
  assert(r.back.sw && Math.abs(r.back.swY - Math.PI) < 0.01, `not riding backwards ${JSON.stringify(r)}`);
  assert(r.reversed, 'steering should feel reversed while riding backwards (not mirrored to the screen)');
  assert(!r.fwd.sw && Math.abs(r.fwd.swY) < 0.01, `Space should turn you forward again ${JSON.stringify(r)}`);
});

await test('landing on a big rock catapults you up, and you can do a trick there', async () => {
  await ev(() => T.start('endless', 'test-bravo'));
  const r = await ev(() => {
    const rocks = T.scan(1500, c => c.obs.filter(o => o.kind === 'rock' && o.top && o.d > 150));
    const rk = rocks[0]; if (!rk) return null;
    __dd.god(); T.place({ x: rk.x, d: rk.d - 1, v: 4 }); Object.assign(__dd.st, { air: true, yOff: rk.top(rk.x, rk.d) + 1, vy: 0, airT: 0.5, rampAir: false });
    let launched = null;
    for (let n = 0; n < 120 && !launched; n++) { __dd.drive(1, () => ({ steer: 0, jump: false, flip: 0 })); const s = __dd.st; if (s.air && s.rampAir && s.vy > 5) launched = { vy: +s.vy.toFixed(1) }; }
    let top = 0; for (let n = 0; n < 120 && __dd.st.air; n++) { __dd.drive(1, () => ({ steer: 1, jump: false, flip: 0 })); top = Math.max(top, __dd.st.yOff); } // spin on the way
    __dd.ungod();
    return { n: rocks.length, launched, top: +top.toFixed(1), phase: __dd.phase };
  });
  assert(r, 'no big rock on this map');
  assert(r.launched, `landing on the rock did not catapult ${JSON.stringify(r)}`);
  assert(r.top > 2.5, `catapult too low ${JSON.stringify(r)}`);
  return `${r.n} big rocks on 1.5 km, catapult to ${r.top} m`;
});

await test('R restarts: mid-run (the run is booked) and on the result screen, straight into riding', async () => {
  await ev(() => T.start('endless', 'test-alpha'));
  await ev(() => { __dd.god(); __dd.drive(300, () => ({ steer: 0, jump: false, flip: 0 })); __dd.ungod(); });
  const before = await ev(() => ({ d: __dd.st.d, st: (window.__oldSt = __dd.st, 1) }));
  await page.keyboard.press('KeyR');
  const mid = await ev(() => ({ phase: __dd.phase, d: __dd.st.d, fresh: __dd.st !== window.__oldSt, oldSettled: window.__oldSt.settled }));
  await ev(() => { const s = __dd.st; T.place({ x: 0, d: 200, v: 20 }); s.aD = s.d + 1; __dd.drive(30, () => ({ steer: 0, jump: false, flip: 0 })); }); // the avalanche gets you
  await page.waitForTimeout(400);
  const over = await ev(() => __dd.phase);
  await page.keyboard.press('KeyR');
  const after = await ev(() => ({ phase: __dd.phase, d: __dd.st.d }));
  assert(before.d > 50 && mid.phase === 'play' && mid.fresh && mid.d < 5 && mid.oldSettled, `R mid-run should book the run and start a new one ${JSON.stringify({ before, mid })}`);
  assert(over === 'over' && after.phase === 'play' && after.d < 5, `R on the result screen should start a new run ${JSON.stringify({ over, after })}`);
});

await test('revive: after a crash an ad lets you keep going once, coins are booked once', async () => {
  await ev(() => document.getElementById('menuBtn').click()); // books earlier runs and shows the current coins
  await page.waitForTimeout(500);
  const coins0 = await ev(() => Number(localStorage.getItem('dd2:coins')) || 0); // offline mode: the booked coins
  await ev(() => T.start('endless', 'test-bravo'));
  const crashAt = () => ev(() => {
    const s = __dd.st, trees = T.scan(s.d + 400, c => c.obs.filter(o => o.kind === 'tree' && Math.abs(o.x) < 25 && o.d > s.d + 40));
    const t = trees.find(o => trees.every(p => p === o || Math.hypot(p.x - o.x, p.d - o.d) > 5));
    T.place({ x: t.x, d: t.d - 9, v: 20 }); s.inv = 0; T.ride(60); return __dd.phase;
  });
  assert(await crashAt() === 'over', 'no crash');
  await ev(() => { __dd.st.coins = 7; });
  await page.waitForFunction(() => !document.getElementById('over').hidden && !document.getElementById('revive').hidden, null, { timeout: 40000 });
  await page.keyboard.press('KeyC'); // watch the (test) ad
  await page.waitForFunction(() => document.getElementById('fakeAd'), null, { timeout: 5000 });
  await page.waitForFunction(() => __dd.phase === 'play', null, { timeout: 10000 });
  const r = await ev(() => { const s = __dd.st; return { revived: s.revived, settled: s.settled, lane: Math.min(Math.abs(s.x - __dd.laneX(0, s.d)), Math.abs(s.x - __dd.laneX(1, s.d))), inv: s.inv, gap: s.d - s.aD }; });
  assert(r.revived && !r.settled && r.lane < 0.5 && r.inv > 1.5 && r.gap >= 55, `revive did not put you back safely ${JSON.stringify(r)}`);
  assert(await crashAt() === 'over', 'no second crash');
  await page.waitForFunction(() => !document.getElementById('over').hidden, null, { timeout: 40000 }); // slow headless frames
  await page.waitForTimeout(300);
  const second = await ev(() => ({ offer: !document.getElementById('revive').hidden, settled: __dd.st.settled }));
  assert(!second.offer && second.settled, `only one revive per run ${JSON.stringify(second)}`);
  const crashCoins = await ev(() => __dd.st.coins);
  await ev(() => document.getElementById('menuBtn').click());
  await page.waitForTimeout(500);
  const coins1 = await ev(() => Number(localStorage.getItem('dd2:coins')) || 0);
  assert(coins1 - coins0 === crashCoins, `coins booked ${coins1 - coins0} times instead of ${crashCoins}`);
  return `revived on the safe lane; +${crashCoins} coins booked once`;
});

await test('crests: at speed any steep crest throws you up, slow you follow the snow; a late jump pops, an early one hops on landing', async () => {
  const res = [];
  for (const seed of ['test-alpha', 'test-bravo', 'test-charlie']) {
    await ev(seed => T.start('daily', seed), seed);
    res.push(await ev(() => {
      const s = __dd.st, steer = st => Math.max(-1, Math.min(1, (Math.atan2(__dd.laneX(0, st.d + 8) - st.x, 8) - st.th) * 4));
      // a whole run down lane 0 at full speed: crest flights outside rollers and cliffs
      __dd.god(); T.place({ x: __dd.laneX(0, 150), d: 150, v: 27 });
      let flights = 0, airT = 0, micro = 0, cur = null, best = null;
      for (let n = 0; n < 60 * 40 && s.d < 940; n++) {
        __dd.drive(1, st => ({ steer: st.air ? 0 : steer(st), jump: false, flip: 0 }));
        if (s.air && s.crest && cur === null && !['Rollers', 'Cliff'].includes(__dd.section(s.d))) cur = { d: s.d, t: 0 };
        if (cur && s.air) cur.t += 1 / 60;
        if (cur && !s.air) { flights++; airT += cur.t; if (cur.t < 0.15) micro++; if (!best || cur.t > best.t) best = { ...cur }; cur = null; }
      }
      // the longest of those spots again: slow you stay on the snow, fast you fly, a jump right after take-off pops higher
      const spot = best, at = (v, jumpAt) => {
        T.place({ x: __dd.laneX(0, spot.d - 12), d: spot.d - 12, v });
        let top = 0, air = 0, popped = false, k = -1;
        for (let n = 0; n < 60 * 3; n++) {
          __dd.drive(1, st => { if (st.air && k < 0) k = n; return { steer: st.air ? 0 : steer(st), jump: jumpAt !== undefined && k >= 0 && n === k + jumpAt, flip: 0 }; });
          if (s.air) { air += 1 / 60; top = Math.max(top, s.yOff); popped = popped || s.rampAir; }
          if (k >= 0 && !s.air && n > k + 5) break;
        }
        return { air: +air.toFixed(2), top: +top.toFixed(2), popped };
      };
      const r = spot ? { slow: at(7), fast: at(27), pop: at(27, 6) } : null;
      // an early jump: pressed 0.1 s before landing, you hop as soon as you touch the snow
      T.place({ x: __dd.laneX(0, 300), d: 300, v: 15 }); __dd.drive(1, () => ({ steer: 0, jump: true, flip: 0 }));
      let early = null;
      for (let n = 0; n < 120 && early === null; n++) {
        const left = s.air ? (s.yA - __dd.height(s.x, s.d)) : 0;
        const press = s.air && s.vyA < 0 && left < 0.1 * Math.abs(s.vyA) + 0.05;
        __dd.drive(1, () => ({ steer: 0, jump: press, flip: 0 }));
        if (s.landed && !s.air) { __dd.drive(2, () => ({ steer: 0, jump: false, flip: 0 })); early = s.air; }
      }
      __dd.ungod();
      return { flights, airT: +airT.toFixed(1), micro, spot: spot && { d: Math.round(spot.d), t: +spot.t.toFixed(2) }, ...r, early };
    }));
  }
  for (const r of res) {
    assert(r.micro === 0, `micro hops on small waves ${JSON.stringify(r)}`);
    assert(r.early === true, `a jump pressed just before landing should hop on landing ${JSON.stringify(r)}`);
    if (!r.spot) continue;
    assert(r.slow.air < 0.1, `slow you should follow the snow over a crest ${JSON.stringify(r)}`);
    assert(r.fast.air >= 0.15, `fast you should fly over a crest ${JSON.stringify(r)}`);
    assert(r.pop.popped && r.pop.top > r.fast.top + 0.5, `a jump right after take-off should pop higher and allow tricks ${JSON.stringify(r)}`);
  }
  assert(res.some(r => r.spot), `no crest flight outside rollers / cliffs on 3 maps ${JSON.stringify(res)}`);
  return res.map(r => `${r.flights} crest flights (${r.airT} s air)${r.spot ? `, longest ${r.spot.t} s at ${r.spot.d} m: slow ${r.slow.air} s, fast ${r.fast.air} s / ${r.fast.top} m, pop ${r.pop.top} m` : ''}`).join('; ');
});

await test('terrain sections: steep is faster than flat, rollers and cliffs throw you in the air', async () => {
  const found = {}, flights = [];
  for (const seed of ['test-alpha', 'test-bravo', 'test-charlie', 'test-delta', 'test-echo']) {
    await ev(seed => T.start('endless', seed), seed);
    const r = await ev(() => {
      const secs = {}; for (let d = 120; d < 1500; d += 5) { const s = __dd.section(d); if (!secs[s]) secs[s] = d; }
      const out = [];
      for (const kind of ['Rollers', 'Cliff']) {
        if (!secs[kind]) continue;
        __dd.god(); const s = __dd.st; T.place({ x: __dd.laneX(0, secs[kind] - 5), d: secs[kind] - 5, v: 20 });
        let air = 0, top = 0;
        for (let n = 0; n < 60 * 4; n++) { __dd.drive(1, st => ({ steer: Math.max(-1, Math.min(1, (Math.atan2(__dd.laneX(0, st.d + 8) - st.x, 8) - st.th) * 4)), jump: false, flip: 0 })); if (s.air) { air += 1 / 60; top = Math.max(top, s.yOff); } }
        __dd.ungod(); out.push({ kind, air: +air.toFixed(2), top: +top.toFixed(1), phase: __dd.phase });
      }
      return { secs, out };
    });
    Object.assign(found, r.secs); flights.push(...r.out);
  }
  for (const k of ['Steep', 'Flat', 'Rollers', 'Cliff', 'Gully']) assert(found[k], `no ${k} section on 5 maps ${JSON.stringify(found)}`);
  for (const f of flights) { assert(f.phase === 'play', `crashed riding a ${f.kind} section`); assert(f.air > 0.3, `no air in a ${f.kind} section ${JSON.stringify(f)}`); }
  // top speed on steep vs flat ground
  const sp = await ev(() => {
    const at = kind => { for (let d = 1000; d < 4000; d += 5) if (__dd.section(d) === kind && __dd.section(d + 60) === kind) return d; return null; };
    const run = d => { __dd.god(); T.place({ x: __dd.laneX(0, d), d, v: 25 }); for (let n = 0; n < 60 * 2; n++) __dd.drive(1, st => ({ steer: Math.max(-1, Math.min(1, (Math.atan2(__dd.laneX(0, st.d + 8) - st.x, 8) - st.th) * 4)), jump: false, flip: 0 })); __dd.ungod(); return __dd.st.v * 3.6; };
    const steep = at('Steep'), flat = at('Flat');
    return steep && flat ? { steep: Math.round(run(steep)), flat: Math.round(run(flat)) } : null;
  });
  assert(sp && sp.steep > sp.flat + 10, `steep should be clearly faster than flat ${JSON.stringify(sp)}`);
  return `air: ${flights.map(f => `${f.kind} ${f.air}s/${f.top}m`).join(', ')}; steep ${sp.steep} vs flat ${sp.flat} km/h`;
});

await test('highlights: a built scene every ~150 m, road jump clears the traffic, coin arcs over kickers', async () => {
  const types = new Set(); let minPer = 99, jumpGap = 999, road = null, arc = null;
  for (const seed of ['test-alpha', 'test-bravo', 'test-charlie', 'test-delta']) {
    await ev(seed => T.start('daily', seed), seed);
    const r = await ev(() => {
      const ps = __dd.pieces(0, 950), out = { n: ps.length, types: ps.map(p => p.type), gaps: [], road: null, arc: null };
      for (const p of ps) if (p.type === 'Jump line') for (let k = 1; k < p.ramps.length; k++) out.gaps.push(p.ramps[k].d - p.ramps[k - 1].d);
      const ride = (x, d, v, n, god) => { __dd.god(); T.place({ x, d, v }); if (!god) __dd.ungod(); __dd.st.inv = 0; const c0 = __dd.st.coins; for (let k = 0; k < n && __dd.phase === 'play'; k++) __dd.drive(1, () => ({ steer: 0, jump: false, flip: 0 })); const res = { phase: __dd.phase, coins: __dd.st.coins - c0, d: Math.round(__dd.st.d) }; __dd.ungod(); return res; };
      const rj = ps.find(p => p.type === 'Road jump');
      if (rj) { const k = rj.ramps[0]; out.road = { ...ride(k.x, k.d - 20, 22, 150), c: rj.c }; }
      // the best arc of the kickers (not the road jump just ridden: its coins are taken); arrive at the speed limit
      for (const p of ps.filter(q => q.ramps && q !== rj)) { const k = p.ramps[0], a = ride(k.x, k.d - 70, 17, 300, true); if (!out.arc || a.coins > out.arc.coins) out.arc = a; }
      return out;
    });
    r.types.forEach(t => types.add(t)); minPer = Math.min(minPer, r.n); if (r.gaps.length) jumpGap = Math.min(jumpGap, ...r.gaps);
    if (r.road && !road) road = r.road; if (r.arc && (!arc || r.arc.coins > arc.coins)) arc = r.arc;
  }
  assert(minPer >= 3, `only ${minPer} highlights on a daily`);
  assert(types.size >= 4, `not much variety: ${[...types]}`);
  assert(jumpGap >= 50, `kickers in a jump line only ${jumpGap} m apart`);
  assert(road && road.phase === 'play' && road.d > road.c + 5, `the road jump should carry you over the traffic ${JSON.stringify(road)}`);
  assert(arc && arc.coins >= 3, `coin arc over a kicker not reachable ${JSON.stringify(arc)}`);
  return `${minPer}+ per daily, ${[...types].join(', ')}; road jump ok; ${arc.coins} arc coins`;
});

await test('forks: a rock ridge splits the slope, the icy side is faster than the powder side', async () => {
  let res = null, count = 0;
  for (const seed of ['test-alpha', 'test-bravo', 'test-charlie', 'test-delta', 'test-echo', 'test-foxtrot']) {
    await ev(seed => T.start('endless', seed), seed);
    const r = await ev(() => {
      const forks = __dd.pieces(0, 2500).filter(p => p.type === 'Fork');
      if (!forks.length) return { n: 0 };
      const f = forks[0], mid = f.a + f.len / 2;
      // ride each side straight through, side by side with the ridge
      const ride = side => {
        __dd.god(); const s = __dd.st, x = f.xr + side * 7.5;
        T.place({ x, d: f.a + 2, v: 26 }); const t0 = s.t; // arrive at racing speed
        for (let n = 0; n < 600 && s.d < f.a + f.len - 4; n++) __dd.drive(1, () => ({ steer: 0, jump: false, flip: 0 }));
        __dd.ungod(); return { t: s.t - t0, kmh: Math.round(s.v * 3.6) };
      };
      const fast = ride(f.risky), safe = ride(-f.risky);
      // riding into the ridge is a crash
      __dd.movers(false); T.place({ x: f.xr, d: mid - 10, v: 14 }); __dd.st.inv = 0;
      for (let n = 0; n < 90 && __dd.phase === 'play'; n++) __dd.drive(1, () => ({ steer: 0, jump: false, flip: 0 }));
      const crash = __dd.phase === 'over'; __dd.movers(true);
      return { n: forks.length, fast, safe, crash };
    });
    count += r.n; if (r.n && !res) res = r;
  }
  assert(count >= 2, `only ${count} forks on 6 maps (2.5 km each)`);
  assert(res.crash, `riding into the ridge should end the run ${JSON.stringify(res)}`);
  assert(res.fast.t < res.safe.t - 0.3, `the icy side should be clearly faster ${JSON.stringify(res)}`);
  return `${count} forks; fast side ${res.fast.t.toFixed(2)} s vs safe ${res.safe.t.toFixed(2)} s`;
});

await test('theme of the day: seeded, shown in the menu, night has a headlamp, powder is slower, mixes differ', async () => {
  const r = await ev(async () => {
    const ids = new Set(), seedFor = {};
    for (let k = 0; k < 400; k++) { const id = __dd.themeOf('s' + k); ids.add(id); if (!seedFor[id]) seedFor[id] = 's' + k; }
    const same = __dd.themeOf('2026-12-02') === __dd.themeOf('2026-12-02');
    const menu = document.getElementById('dayLabel').textContent;
    await T.start('endless', seedFor.night); const lamp = __dd.headlamp;
    await T.start('endless', seedFor.bluebird); const noLamp = __dd.headlamp;
    const top = async seed => { await T.start('endless', seed); let d0 = 1200; while (d0 < 8000 && ![0, 40, 80, 120].every(o => __dd.section(d0 + o) === 'Normal')) d0 += 10; __dd.god(); T.place({ x: __dd.laneX(0, d0), d: d0, v: 20 }); for (let n = 0; n < 60 * 10; n++) __dd.drive(1, st => ({ steer: Math.max(-1, Math.min(1, (Math.atan2(__dd.laneX(0, st.d + 8) - st.x, 8) - st.th) * 4)), jump: false, flip: 0 })); __dd.ungod(); return __dd.st.v; };
    const villages = async seed => { await T.start('endless', seed); const seen = new Set(); for (let d = 0; d < 4000; d += 10) { const b = __dd.biome(0, d); if (b === 'Village' || b === 'Glacier') seen.add(b + Math.floor(d / 300)); } return [...seen].filter(x => x.startsWith('Village')).length; };
    return { ids: [...ids], same, menu, lamp, noLamp, powder: await top(seedFor.powder), normal: await top(seedFor.bluebird), vDay: await villages(seedFor.village), gDay: await villages(seedFor.glacier) };
  });
  assert(r.ids.length === 12 && r.same, `themes not all reachable or not stable ${JSON.stringify(r.ids)}`);
  assert(/Mountain #\d+ · \w/.test(r.menu), `menu does not name the theme: ${r.menu}`);
  assert(r.lamp > 0 && r.noLamp === 0, `headlamp only at night ${JSON.stringify(r)}`);
  assert(r.powder < r.normal - 1, `powder should be slower ${JSON.stringify(r)}`);
  assert(r.vDay > r.gDay, `village day should have more villages ${JSON.stringify(r)}`);
  return `${r.ids.length} themes; menu "${r.menu}"; powder ${Math.round(r.powder * 3.6)} vs ${Math.round(r.normal * 3.6)} km/h; villages ${r.vDay} vs ${r.gDay}`;
});

await test('mock leaderboard: new seeded riders, good but beatable, real results overwrite them', async () => {
  const r = await ev(async () => {
    const m1 = __dd.mocks('daily'), m2 = __dd.mocks('daily'), e = __dd.mocks('endless'), roster = __dd.roster('daily');
    const finalBest = Math.min(...roster.map(x => x.final));
    // a clean run on today's course: follow the lane at the limit, nothing in the way
    await T.start('daily', undefined); __dd.god(); __dd.movers(false);
    const s = __dd.st; s.x = __dd.laneX(0, 0);
    for (let n = 0; n < 60 * 120 && !s.finished && __dd.phase === 'play'; n++) { if (n % 30 === 0) __dd.ensure(); s.aD = Math.min(s.aD, s.d - 40); __dd.drive(1, st => ({ steer: Math.max(-1, Math.min(1, (Math.atan2(__dd.laneX(0, st.d + 8) - st.x, 8) - st.th) * 4)), jump: false, flip: 0 })); }
    __dd.ungod(); __dd.movers(true);
    const run = s.finishMs;
    // a real result just ahead of a mock (from the 4th on, where it is clearly faster than the mock above): the top
    // mocks can be packed within milliseconds at this time of day
    // (mocks taken right before merging: just after midnight UTC they arrive and improve within seconds)
    const m3 = __dd.mocks('daily');
    let k = 3; while (k < m3.length - 2 && m3[k].value - m3[k - 1].value < 3) k++;
    const merged = __dd.withMocks('daily', [{ name: 'RealRider', value: m3[k].value - 1, me: false }]);
    return { n: m1.length, all: roster.length, early: roster.filter(x => x.arrive < 0.05).length, same: JSON.stringify(m1) === JSON.stringify(m2), names: new Set(roster.map(x => x.name)).size, best: m1[0].value, finalBest: Math.round(finalBest), worst: m1[m1.length - 1].value, run,
      k, real: merged.findIndex(x => x.name === 'RealRider'), gone: !merged.some(x => x.name === m3[k].name), kept: merged.some(x => x.name === m3[k + 1].name), total: merged.length, n3: m3.length, eBest: e[0] && e[0].value };
  });
  assert(r.same && r.all === 100 && r.names === 100 && r.early >= 3 && r.n >= 5 && r.n <= 100, `mocks not stable, names repeat or nobody early ${JSON.stringify(r)}`);
  assert(r.run > 0 && r.run > r.finalBest && r.run < r.finalBest * 1.2, `by the evening the best mock should be clearly faster than a clean run without boosts, but in reach ${JSON.stringify(r)}`);
  assert(r.worst > r.best * 1.05, `mocks should spread out ${JSON.stringify(r)}`);
  assert(r.real === r.k && r.gone && r.kept && r.total === r.n3, `a better real result should replace the mock below it ${JSON.stringify(r)}`);
  return `${r.n} of ${r.all} mocks here now, ${(r.best / 1000).toFixed(2)}–${(r.worst / 1000).toFixed(2)} s (evening best ${(r.finalBest / 1000).toFixed(2)}), clean bot run ${(r.run / 1000).toFixed(2)} s; endless best now ${r.eBest}`;
});

await test('run trace: 20 Hz positions and events, small, decodes back to the run', async () => {
  await ev(() => T.start('daily'));
  const r = await ev(async FIN => {
    const D = __dd, s = D.st; D.god();
    for (let k = 0; k < 60 * 240 && !s.finished; k++) { if (k % 30 === 0) D.ensure(); s.aD = Math.min(s.aD, s.d - 40); D.step(1); if (k === 600) D.drive(1, () => ({ steer: 0, jump: true, flip: 0 })); }
    const b64 = await D.encodeTrace(), tr = await D.decodeTrace(b64), n = tr.n, last = n - 1, rec = s.rec;
    // the trace and the ghost record the same positions at the same rate (the ghost has one extra sample at t = 0)
    const g = rec.length / 4 - 1, dx = Math.abs(tr.s[0][last] - rec[g * 4]), dd = Math.abs(tr.s[1][last] - rec[g * 4 + 1]);
    return { bytes: Math.round(b64.length * 0.75), n, hz: tr.hz, seed: tr.seed, version: tr.version, mode: tr.mode, finishMs: s.finishMs, lastD: tr.s[1][last], dx, dd,
      types: [...new Set(tr.ev.map(e => e[1]))], end: tr.ev[tr.ev.length - 1], chans: tr.s.map(c => c.length) };
  }, FIN);
  assert(r.hz === 20 && r.mode === 'daily' && /^\d{4}-\d\d-\d\d\/\d+$/.test(r.seed) && r.chans.every(c => c === r.n), `trace header wrong ${JSON.stringify(r)}`);
  assert(Math.abs(r.n / 20 - r.finishMs / 1000) < 0.1, `trace length ${r.n / 20} s does not match the time ${r.finishMs} ms`);
  assert(r.lastD > FIN - 3 && r.dx < 0.011 && r.dd < 0.011, `trace does not end at the finish or differs from the ghost ${JSON.stringify(r)}`);
  assert(r.types.includes('jump') && r.types.includes('land') && r.end[1] === 'end' && r.end[2] === 'finish', `events missing ${JSON.stringify(r)}`);
  assert(r.bytes < 64 * 1024, `trace too big: ${r.bytes} bytes`);
  // a very long endless run still fits: 60 min of wobbly riding is sent at a lower rate
  const long = await ev(async () => {
    const L = __dd.traceLib, tr = L.newTrace(); let a = 1; const rnd = () => (a = (a * 16807) % 2147483647) / 2147483647;
    for (let j = 0; j < 60 * 60 * 20; j++) L.traceSample(tr, Math.sin(j / 37) * 20 + rnd() * 0.2, j * 1.4, (j % 90) / 30, Math.sin(j / 50) + rnd() * 0.05, 0, 0);
    const b64 = await L.encodeTrace(tr, { seed: 'endless-1', mode: 'endless' });
    return { bytes: b64 && Math.round(b64.length * 0.75), hz: b64 && (await L.decodeTrace(b64)).hz };
  });
  assert(long.bytes && long.bytes <= 64 * 1024 && long.hz < 20, `long trace not downsampled ${JSON.stringify(long)}`);
  return `${r.n} samples (${(r.n / 20).toFixed(1)} s), ${(r.bytes / 1024).toFixed(1)} KB, events: ${r.types.join(' ')}; 60-min endless trace at ${long.hz} Hz, ${(long.bytes / 1024).toFixed(0)} KB`;
});

await test('mocks.js runs in Node (no DOM, no three.js) and gives the same board as the game', async () => {
  const { build } = await import('esbuild');
  const outFile = path.join(root, 'tests', '.out', 'mocks.mjs');
  await build({ stdin: { contents: "export * from './src/mocks.js'; export { TODAY, WEEK } from './src/util.js';", resolveDir: root }, bundle: true, platform: 'node', format: 'esm', outfile: outFile, logLevel: 'error' });
  const M = await import(pathToFileURL(outFile).href + '?' + Date.now());
  const inGame = await ev(() => ({ daily: __dd.roster('daily'), endless: __dd.roster('endless'), clean: __dd.cleanRunTime() }));
  const daily = M.mockRoster('daily', M.TODAY), endless = M.mockRoster('endless', M.WEEK);
  // Node and Chrome are both V8 but may differ in the last bit of Math.pow: compare the board values (whole ms / points)
  const same = (a, b) => a.length === b.length && a.every((x, i) => x.name === b[i].name && x.arrive === b[i].arrive && x.grow === b[i].grow && Math.round(x.final) === Math.round(b[i].final));
  assert(same(daily, inGame.daily) && same(endless, inGame.endless) && Math.abs(M.cleanRunTime(M.TODAY) - inGame.clean) < 1e-9, 'Node and game disagree about the mock riders');
  // the board at the end of the day: every mock is there (late ones may still be a little off their final time)
  const final = M.mockRows('daily', M.TODAY, 1);
  const size = Math.min(100, M.dailyRiders(M.TODAY, 1));
  assert(final.length === size && final.every((r, i) => r.value >= Math.round(daily.find(x => x.name === r.name).final) && (!i || r.value >= final[i - 1].value)), 'end-of-day board incomplete or unsorted');
  const totals = [...Array(60)].map((_, i) => M.dailyRiders(new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10), 1));
  assert(Math.min(...totals) >= 1000 && Math.max(...totals) <= 10000 && Math.min(...totals) < 2000 && Math.max(...totals) > 6000 && new Set(totals).size > 50, `riders per day: ${totals}`);
  return `same 100 daily / 50 endless riders in Node, board ${size} today, ${Math.min(...totals)}–${Math.max(...totals)} riders a day, final best ${(final[0].value / 1000).toFixed(2)} s`;
});

await test('a finished run is submitted with its trace (REST backend)', async () => {
  // this page again, with a fake backend (a second page would render next to this one and slow both down a lot)
  let body = null;
  const RULES = JSON.parse(fs.readFileSync(path.join(root, '..', 'rules.json'), 'utf8'));
  const fake = route => {
    const u = new URL(route.request().url()), m = route.request().method(), json = o => route.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
    if (u.pathname === '/api/runs/version') return json({ version: RULES.version });
    if (u.pathname === '/api/players' && m === 'POST') return json({ token: 'tok', playerId: 'pid' });
    if (u.pathname === '/api/players/me') return json({ name: 'Tester', coins: 0, owned: [], loadout: {} });
    if (u.pathname === '/api/runs/start') return json({ runId: '00000000-0000-0000-0000-000000000001' });
    if (u.pathname === '/api/runs/daily') { body = JSON.parse(route.request().postData()); return json({ bestValue: body.value, rank: 1, total: 1, coins: 0 }); }
    if (u.pathname.startsWith('/api/leaderboard')) return json([]);
    return route.fulfill({ status: 404, body: '{}' });
  };
  await page.route('**/api/**', fake);
  try {
    await page.reload();
    await page.waitForFunction(() => window.__dd && document.getElementById('backendNote').textContent === 'Leaderboard live');
    await ev(() => __dd.start('daily'));
    await page.waitForFunction(() => __dd.phase === 'play');
    await ev(() => { const D = __dd, s = D.st; D.god(); for (let k = 0; k < 60 * 240 && !s.finished; k++) { if (k % 30 === 0) D.ensure(); s.aD = Math.min(s.aD, s.d - 40); D.step(1); } });
    for (let k = 0; k < 100 && !body; k++) await page.waitForTimeout(100);
    assert(body && typeof body.trace === 'string', `no trace in the submitted result ${JSON.stringify(body && { ...body, trace: typeof body.trace })}`);
    const tr = await ev(b64 => __dd.decodeTrace(b64).then(t => ({ n: t.n, hz: t.hz, seed: t.seed })), body.trace);
    assert(Math.abs(tr.n / tr.hz - body.value / 1000) < 0.1, `submitted trace does not match the time ${JSON.stringify(tr)} ${body.value}`);
    return `POST /api/runs/daily with ${(body.trace.length / 1024).toFixed(1)} KB trace (${tr.n} samples, map ${tr.seed})`;
  } finally {
    await page.unroute('**/api/**', fake);
    await page.reload(); await page.waitForFunction(() => window.__dd); // offline again for the tests below
  }
});

await test('friends: code, requests, friends leaderboard (REST backend)', async () => {
  const RULES = JSON.parse(fs.readFileSync(path.join(root, '..', 'rules.json'), 'utf8'));
  const st = { friends: [], incoming: [{ playerId: 'p2', name: 'Ben' }], outgoing: [], sent: null };
  const view = () => ({ code: 'ABC234', friends: st.friends, incoming: st.incoming, outgoing: st.outgoing });
  const fake = route => {
    const u = new URL(route.request().url()), m = route.request().method(), json = o => route.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
    if (u.pathname === '/api/runs/version') return json({ version: RULES.version });
    if (u.pathname === '/api/players/me') return json({ name: 'Tester', coins: 0, owned: [], loadout: {} });
    if (u.pathname === '/api/friends' && m === 'GET') return json(view());
    if (u.pathname === '/api/friends' && m === 'POST') { st.sent = JSON.parse(route.request().postData()).code; st.outgoing = [{ playerId: 'p3', name: 'Cleo' }]; return json(view()); }
    if (u.pathname === '/api/friends/p2/accept' && m === 'POST') { st.friends = [{ playerId: 'p2', name: 'Ben' }]; st.incoming = []; return json(view()); }
    if (u.pathname === '/api/friends/leaderboard/daily') return json(st.friends.length ? [{ playerId: 'p2', name: 'Ben', value: 48000 }, { playerId: 'pid', name: 'Tester', value: 52000 }] : [{ playerId: 'pid', name: 'Tester', value: 52000 }]);
    if (u.pathname.startsWith('/api/friends/leaderboard') || u.pathname.startsWith('/api/leaderboard')) return json([]);
    return route.fulfill({ status: 404, body: '{}' });
  };
  await page.route('**/api/**', fake);
  try {
    await ev(() => { localStorage.setItem('dd2:token', 'tok'); localStorage.setItem('dd2:pid', 'pid'); });
    await page.reload();
    await page.waitForFunction(() => window.__dd && document.getElementById('backendNote').textContent === 'Leaderboard live');
    await page.waitForFunction(() => !document.getElementById('friendBadge').hidden);
    const badge = await ev(() => document.getElementById('friendBadge').textContent);
    assert(badge === '1', `badge should count the request, got ${badge}`);
    // the panel: code, the request, accept it, send one
    await ev(() => document.getElementById('scopeFriends').click());
    await ev(() => document.querySelector('#lbList .lnk').click()); // "Add friends" while you have none
    await page.waitForFunction(() => document.getElementById('myCode').textContent === 'ABC234');
    await ev(() => [...document.querySelectorAll('#incomingList .act')].find(b => b.textContent === 'Accept').click());
    await page.waitForFunction(() => document.getElementById('friendsList').textContent.includes('Ben'));
    await ev(() => { document.getElementById('friendCodeInput').value = 'xyz789'; document.getElementById('addFriendForm').requestSubmit(); });
    await page.waitForFunction(() => document.getElementById('outgoingList').textContent.includes('Cleo'));
    assert(st.sent === 'xyz789', `the code was not sent: ${st.sent}`);
    const msg = await ev(() => document.getElementById('friendsMsg').textContent);
    // back to the board: only you and your friends, no mock riders
    await ev(() => document.getElementById('friendsBack').click());
    await page.waitForFunction(() => document.getElementById('lbList').textContent.includes('Ben'));
    const rows = await ev(() => [...document.querySelectorAll('#lbList li:not(.empty) .nm')].map(e => e.textContent));
    assert(rows.length === 2 && rows[0] === 'Ben' && rows[1] === 'Tester (you)', `friends board ${JSON.stringify(rows)}`);
    return `badge 1, accepted Ben, sent a request ("${msg}"), board ${rows.join(' / ')}`;
  } finally {
    await page.unroute('**/api/**', fake);
    await ev(() => { localStorage.removeItem('dd2:token'); localStorage.removeItem('dd2:pid'); });
    await page.reload(); await page.waitForFunction(() => window.__dd); // offline again for the tests below
  }
});

await test('race rooms: lobby, countdown, the same map, the others drawn, result to the room (fake server)', async () => {
  const RULES = JSON.parse(fs.readFileSync(path.join(root, '..', 'rules.json'), 'utf8'));
  const fake = route => {
    const u = new URL(route.request().url()), json = o => route.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
    if (u.pathname === '/api/runs/version') return json({ version: RULES.version });
    if (u.pathname === '/api/players/me') return json({ name: 'Tester', coins: 0, owned: [], loadout: {} });
    if (u.pathname === '/api/friends') return json({ code: 'ABC234', friends: [], incoming: [], outgoing: [] });
    if (u.pathname.startsWith('/api/friends/leaderboard') || u.pathname.startsWith('/api/leaderboard')) return json([]);
    return route.fulfill({ status: 404, body: '{}' });
  };
  // the room server: answers like RoomSocket, with Ben as the second rider
  const got = [];
  let sock = null;
  const ben = { id: 'p2', name: 'Ben', look: { jacket: 'jacket-yellow', ride: 'ride-snowboard' }, connected: true, out: false };
  const room = (state, extra = {}) => ({ t: 'room', code: 'TEST22', mode: 'endless', host: 'pid', state, round: state === 'lobby' ? 0 : 1, you: 'pid',
    players: [{ id: 'pid', name: 'Tester', look: {}, status: state === 'race' ? 'racing' : 'lobby', connected: true, out: false }, { ...ben, status: state === 'race' ? 'racing' : 'lobby' }], results: [], ...extra });
  const wsRoute = ws => {
    sock = ws;
    ws.onMessage(raw => {
      const m = JSON.parse(raw); got.push(m);
      const send = o => ws.send(JSON.stringify(o));
      if (m.t === 'hello') send({ t: 'hello', you: 'pid' });
      if (m.t === 'create') send(room('lobby'));
      if (m.t === 'start') { send({ t: 'go', round: 1, mode: 'endless', seed: 'endless-12345', inMs: 400 }); send(room('race')); }
    });
  };
  await page.route('**/api/**', fake);
  await page.routeWebSocket('**/ws/rooms', wsRoute);
  try {
    await ev(() => { localStorage.setItem('dd2:token', 'tok'); localStorage.setItem('dd2:pid', 'pid'); });
    await page.reload();
    await page.waitForFunction(() => window.__dd && document.getElementById('backendNote').textContent === 'Leaderboard live');
    await ev(() => document.getElementById('roomBtn').click());
    await ev(() => document.getElementById('newEndless').click());
    await page.waitForFunction(() => document.getElementById('roomCode').textContent === 'TEST22');
    const lobby = await ev(() => document.getElementById('roomPlayers').textContent);
    assert(/Tester \(you\)/.test(lobby) && /Ben.*\+ Friend.*Kick/.test(lobby), `lobby ${lobby}`);
    await ev(() => document.getElementById('roomGo').click());
    await page.waitForFunction(() => !document.getElementById('countdown').hidden);
    await page.waitForFunction(() => __dd.phase === 'play', null, { timeout: 20000 });
    const run = await ev(() => ({ seed: __dd.st.seed, mode: __dd.mode, tut: __dd.tut.on }));
    assert(run.seed === 'endless-12345' && run.mode === 'endless' && !run.tut, `room run ${JSON.stringify(run)}`);
    // Ben rides 20 m ahead: drawn on our slope, in his outfit, with a name tag
    // drawn by the frame loop: on a slow machine (SwiftShader on CI) that takes a few frames, so Ben keeps sending
    let drawn = false;
    for (let k = 0; k < 80 && !drawn; k++) {
      const d = await ev(() => __dd.st.d); sock.send(JSON.stringify({ t: 'pos', id: 'p2', x: 1, d: d + 20, y: 0, r: 0 }));
      await page.waitForTimeout(80);
      drawn = await ev(() => { let n = 0; __dd.scene.traverse(o => { if (o.isSprite && o.parent && o.parent.visible && o.parent !== __dd.scene) n++; }); return n === 1; });
    }
    assert(drawn, 'Ben is not drawn');
    assert(got.some(m => m.t === 'pos' && typeof m.d === 'number'), 'our position was not sent');
    // caught by the avalanche: the points go to the room, no revive, back to the room from the result screen
    await ev(() => { __dd.ungod(); __dd.st.aD = __dd.st.d; });
    await page.waitForFunction(() => __dd.phase === 'over');
    for (let k = 0; k < 30 && !got.some(m => m.t === 'done'); k++) await page.waitForTimeout(50);
    const done = got.find(m => m.t === 'done');
    assert(done && done.out === true && typeof done.value === 'number', `done ${JSON.stringify(done)}`);
    // watch the race: follow Ben, the result screen comes back with Esc
    await page.waitForFunction(() => !document.getElementById('over').hidden && !document.getElementById('watchBtn').hidden, null, { timeout: 40000 }); // 1.5 s of game time: long with SwiftShader on CI
    await ev(() => document.getElementById('watchBtn').click());
    const watching = await ev(() => ({ bar: !document.getElementById('specBar').hidden, name: document.getElementById('specName').textContent, over: !document.getElementById('over').hidden }));
    assert(watching.bar && watching.name === 'Ben' && !watching.over, `watching ${JSON.stringify(watching)}`);
    await page.keyboard.press('Escape');
    assert(await ev(() => document.getElementById('specBar').hidden && !document.getElementById('over').hidden), 'Esc did not end watching');
    // watching again when everyone is in: straight back to the scoreboard, no Back needed
    await ev(() => document.getElementById('watchBtn').click());
    assert(await ev(() => !document.getElementById('specBar').hidden), 'watching again');
    sock.send(JSON.stringify(room('results', { results: [{ ...ben, value: 999999, status: 'lobby' }, { id: 'pid', name: 'Tester', value: done.value, out: true }] })));
    await page.waitForFunction(() => document.getElementById('overRoomList').textContent.includes('Ben'));
    assert(await ev(() => document.getElementById('specBar').hidden && !document.getElementById('over').hidden), 'still watching after everyone finished');
    const over = await ev(() => ({ again: document.getElementById('again').textContent, revive: document.getElementById('revive').hidden }));
    assert(over.again === 'Back to the room' && over.revive, `result screen ${JSON.stringify(over)}`);
    // the host can start the next race from here; reactions go to the room (key 2) and come in from the others
    assert(await ev(() => !document.getElementById('rematch').hidden), 'no Race again for the host');
    await page.keyboard.press('Digit2');
    for (let k = 0; k < 20 && !got.some(m => m.t === 'emote'); k++) await page.waitForTimeout(50);
    assert(got.some(m => m.t === 'emote' && m.e === 1), 'the reaction was not sent');
    sock.send(JSON.stringify({ t: 'emote', id: 'p2', e: 3 }));
    await page.waitForFunction(() => /Ben.*🔥/.test(document.getElementById('emoteFeed').textContent));
    await ev(() => document.getElementById('rematch').click());
    for (let k = 0; k < 20 && !got.some(m => m.t === 'start'); k++) await page.waitForTimeout(50);
    assert(got.filter(m => m.t === 'start').length === 2, 'Race again did not start a race');
    sock.send(JSON.stringify(room('results', { results: [{ ...ben, value: 999999, status: 'lobby' }, { id: 'pid', name: 'Tester', value: done.value, out: true }] })));
    await ev(() => document.getElementById('again').click());
    await page.waitForFunction(() => !document.getElementById('roomPanel').hidden);
    assert(await ev(() => !document.getElementById('roomResults')), 'the lobby shows the last race again'); // results only after the race
    return `lobby, countdown, map ${run.seed}, Ben drawn, sent ${done.value} points, watched Ben, back to the scoreboard when all were in, reactions, race again, back in the room`;
  } finally {
    await page.unroute('**/api/**', fake);
    await ev(() => { localStorage.removeItem('dd2:token'); localStorage.removeItem('dd2:pid'); });
    await page.reload(); await page.waitForFunction(() => window.__dd); // offline again for the tests below
  }
});

await test('daily quests and badges: the line on the start screen, the panel, finished quests and a new badge after a run (fake server)', async () => {
  const RULES = JSON.parse(fs.readFileSync(path.join(root, '..', 'rules.json'), 'utf8'));
  let submitted = null, flips = 20;
  const quests = () => ({ day: '2026-12-09', endsInMs: 5 * 3600000 + 12 * 60000, bonus: 75, bonusDone: false, quests: [
    { id: 'flips2', text: 'Land 2 flips in one run', target: 2, progress: submitted ? 2 : 1, reward: 40, done: !!submitted },
    { id: 'coins150', text: 'Collect 150 coins today', target: 150, progress: 60, reward: 40, done: false },
    { id: 'runs5', text: 'Play 5 runs today', target: 5, progress: 2, reward: 30, done: false }] });
  const fake = route => {
    const u = new URL(route.request().url()), json = o => route.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
    if (u.pathname === '/api/runs/version') return json({ version: RULES.version });
    if (u.pathname === '/api/players/me') return json({ name: 'Tester', coins: 0, owned: [], loadout: {} });
    if (u.pathname === '/api/friends') return json({ code: 'ABC234', friends: [], incoming: [], outgoing: [] });
    if (u.pathname === '/api/quests') return json(quests());
    if (u.pathname === '/api/runs/start') return json({ runId: '00000000-0000-0000-0000-000000000001' });
    if (u.pathname === '/api/runs/endless') { submitted = JSON.parse(route.request().postData()); flips = 30; return json({ best: 5, rank: 1, total: 1, coins: 40, quests: [{ id: 'flips2', text: 'Land 2 flips in one run', reward: 40 }] }); }
    if (u.pathname === '/api/friends/pid/stats') return json({ stats: { playerId: 'pid', name: 'Tester', played: 12, died: 3, dailies: 1, streak: 1, flips, roomRaces: 0, roomWins: 0, friends: 0, questsDone: 1 }, look: {} });
    if (u.pathname.startsWith('/api/friends/leaderboard') || u.pathname.startsWith('/api/leaderboard')) return json([]);
    return route.fulfill({ status: 404, body: '{}' });
  };
  await page.route('**/api/**', fake);
  try {
    await ev(() => { localStorage.setItem('dd2:token', 'tok'); localStorage.setItem('dd2:pid', 'pid'); localStorage.setItem('dd2:name', 'Tester'); localStorage.removeItem('dd2:badges'); });
    await page.reload();
    await page.waitForFunction(() => window.__dd && !document.getElementById('questBtn').hidden);
    assert(await ev(() => document.getElementById('questCount').textContent) === '0 / 3', 'quest line');
    await ev(() => document.getElementById('questBtn').click());
    await page.waitForFunction(() => document.getElementById('questList').children.length === 4);
    const panel = await ev(() => document.getElementById('questPanel').textContent);
    assert(/Land 2 flips in one run/.test(panel) && /1 \/ 2/.test(panel) && /\+75 coins/.test(panel) && /New quests in 5 h 12 min/.test(panel), `panel ${panel}`);
    await ev(() => document.getElementById('questBack').click());
    // the badges seen so far are remembered once (no pop-up for what you already had)
    await ev(() => __dd.start('endless')); await page.waitForFunction(() => __dd.phase === 'play');
    await ev(() => { __dd.god(); if (__dd.tut.cur) document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX' })); });
    await page.waitForFunction(() => __dd.st.t > 0.4, null, { timeout: 30000 }); // a bit of a run, so it has a trace (slow on CI)
    await ev(() => localStorage.setItem('dd2:badges', JSON.stringify({ flipper: 0, rider: 1 })));
    await ev(() => { __dd.ungod(); __dd.st.revived = true; __dd.st.aD = __dd.st.d; });
    await page.waitForFunction(() => __dd.phase === 'over');
    await page.waitForFunction(() => !document.getElementById('overQuest').hidden, null, { timeout: 20000 });
    const over = await ev(() => document.getElementById('overQuest').textContent);
    assert(/Quest: Land 2 flips in one run · \+40 coins/.test(over) && /New badge: Flipper · Bronze/.test(over) && !/Rider/.test(over), `result ${over}`);
    await page.waitForFunction(() => !document.getElementById('over').hidden, null, { timeout: 20000 });
    const icon = await ev(() => { const s = document.querySelector('#overQuest .nb svg'); return s && Math.round(s.getBoundingClientRect().width); });
    assert(icon && icon <= 40, `the new badge shows its drawn icon, small next to its text: ${icon} px wide`);
    assert(submitted && submitted.trace, 'the trace goes with the run');
    await page.waitForFunction(() => document.getElementById('questCount').textContent === '1 / 3');
    // your own card: all badges, with what the next tier needs
    await ev(() => __dd && document.getElementById('menuBtn').click());
    await ev(() => document.getElementById('friendsBtn').click());
    await page.waitForFunction(() => !document.getElementById('myStats').hidden);
    await ev(() => document.getElementById('myStats').click());
    await page.waitForFunction(() => document.getElementById('fcBadges').children.length >= 9);
    const card = await ev(() => document.getElementById('fcBadges').textContent);
    assert(/FlipperBronze · 30 \/ 250/.test(card) && /RiderBronze · 12 \/ 100/.test(card) && /ChampionLocked/.test(card), `badges ${card}`);
    // drawn icons (no emoji): one per badge, the frame tells the tier
    const icons = await ev(() => [...document.querySelectorAll('#fcBadges .badge')].map(d => d.className + ':' + d.querySelectorAll('i svg polygon').length));
    assert(icons.length === 9 && icons.every(x => /:2$/.test(x)), `badge icons ${icons}`);
    return `quest line, panel, quest +40 and Flipper bronze after a run, ${await ev(() => document.getElementById('fcBadges').children.length)} badges on the card`;
  } finally {
    await page.unroute('**/api/**', fake);
    await ev(() => { for (const k of ['dd2:token', 'dd2:pid', 'dd2:badges']) localStorage.removeItem(k); });
    await page.reload(); await page.waitForFunction(() => window.__dd);
  }
});

await test('quick race: no host powers, it starts by itself, computer riders ride their runs (fake server)', async () => {
  const RULES = JSON.parse(fs.readFileSync(path.join(root, '..', 'rules.json'), 'utf8'));
  const fake = route => {
    const u = new URL(route.request().url()), json = o => route.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
    if (u.pathname === '/api/runs/version') return json({ version: RULES.version });
    if (u.pathname === '/api/players/me') return json({ name: 'Tester', coins: 0, owned: [], loadout: {} });
    if (u.pathname === '/api/friends') return json({ code: 'ABC234', friends: [], incoming: [], outgoing: [] });
    if (u.pathname.startsWith('/api/friends/leaderboard') || u.pathname.startsWith('/api/leaderboard')) return json([]);
    return route.fulfill({ status: 404, body: '{}' });
  };
  const got = [];
  let sock = null;
  const me = { id: 'pid', name: 'Tester', look: {}, connected: true, out: false }, ana = { id: 'p2', name: 'Ana', look: {}, connected: true, out: false };
  const bot = { id: 'b1', name: 'SnowFox42', look: { jacket: 'jacket-yellow' }, connected: true, out: false };
  const room = (state, players, extra = {}) => ({ t: 'room', code: 'QUICK2', mode: 'daily', host: 'pid', pub: true, state, round: state === 'lobby' ? 0 : 1, you: 'pid', players, results: [], ...extra });
  await page.route('**/api/**', fake);
  await page.routeWebSocket('**/ws/rooms', ws => {
    sock = ws;
    ws.onMessage(raw => {
      const m = JSON.parse(raw); got.push(m);
      if (m.t === 'hello') ws.send(JSON.stringify({ t: 'hello', you: 'pid' }));
      if (m.t === 'quick') ws.send(JSON.stringify(room('lobby', [{ ...me, status: 'lobby' }, { ...ana, status: 'lobby' }], { startsIn: 9000 })));
    });
  });
  try {
    await ev(() => { localStorage.setItem('dd2:token', 'tok'); localStorage.setItem('dd2:pid', 'pid'); });
    await page.reload();
    await page.waitForFunction(() => window.__dd && document.getElementById('backendNote').textContent === 'Leaderboard live');
    await ev(() => document.getElementById('roomBtn').click());
    await ev(() => document.getElementById('quickRace').click());
    await page.waitForFunction(() => document.getElementById('roomCode').textContent === 'QUICK2');
    assert(got.some(m => m.t === 'quick'), 'no quick message');
    await page.waitForFunction(() => /starts in \d s/.test(document.getElementById('roomMsg').textContent));
    const lobby = await ev(() => ({ list: document.getElementById('roomPlayers').textContent, go: document.getElementById('roomGo').hidden, chip: document.getElementById('roomMode').textContent }));
    assert(lobby.go && lobby.chip === 'Quick race' && !/Kick|Friend/.test(lobby.list), `lobby ${JSON.stringify(lobby)}`);
    // a run for the computer rider: straight down, 12 m/s
    const trace = await ev(async () => {
      const L = __dd.traceLib, tr = L.newTrace();
      for (let j = 0; j < 20 * 60; j++) L.traceSample(tr, 0.5, 12 * (j + 1) / 20, 0, 0, 0, 0);
      return L.encodeTrace(tr, { seed: 'daily', mode: 'daily' });
    });
    sock.send(JSON.stringify({ t: 'go', round: 1, mode: 'daily', inMs: 300, bots: [{ id: 'b1', trace }] }));
    sock.send(JSON.stringify(room('race', [{ ...me, status: 'racing' }, { ...ana, status: 'racing' }, { ...bot, status: 'racing' }])));
    await page.waitForFunction(() => __dd.phase === 'play', null, { timeout: 8000 });
    await ev(() => __dd.god());
    let seen = null;
    for (let k = 0; k < 80 && !seen; k++) {
      await page.waitForTimeout(100);
      seen = await ev(() => { let g = null; __dd.scene.traverse(o => { if (o.isSprite && o.parent && o.parent.visible && o.parent !== __dd.scene && o.parent.position.z < -2) g = -o.parent.position.z; }); return g; });
    }
    assert(seen, `the computer rider is not drawn ${JSON.stringify(await ev(() => ({ room: __dd.room, phase: __dd.phase, d: __dd.st.d })))}`);
    await page.waitForTimeout(1500);
    const later = await ev(() => { let g = null; __dd.scene.traverse(o => { if (o.isSprite && o.parent && o.parent.visible && o.parent !== __dd.scene && o.parent.position.z < -2) g = -o.parent.position.z; }); return g; });
    assert(later > seen + 8, `the computer rider does not ride: ${seen} → ${later}`);
    return `lobby without host powers, start countdown, computer rider ${seen.toFixed(0)} → ${later.toFixed(0)} m`;
  } finally {
    await page.unroute('**/api/**', fake);
    await ev(() => { localStorage.removeItem('dd2:token'); localStorage.removeItem('dd2:pid'); });
    await page.reload(); await page.waitForFunction(() => window.__dd);
  }
});

await test('new highlights: funpark rails to grind, couloir walls, frozen falls; old dailies keep their maps', async () => {
  // today's daily (before NEW_PIECES_FROM) has none of them
  await ev(() => __dd.start('daily')); await page.waitForFunction(() => __dd.phase === 'play');
  const old = await ev(() => __dd.pieces(0, 950).map(p => p.type));
  assert(!old.some(t => ['Funpark', 'Couloir', 'Frozen falls'].includes(t)), `today's daily changed: ${old}`);
  // endless maps: find each new highlight
  const found = {};
  for (let k = 1; k <= 60 && Object.keys(found).length < 3; k++) {
    const seed = 'endless-' + (1000 + k);
    await ev(s => __dd.start('endless', s), seed); await page.waitForFunction(() => __dd.phase === 'play');
    const list = await ev(() => __dd.pieces(0, 7000));
    for (const p of list) if (['Funpark', 'Couloir', 'Frozen falls'].includes(p.type) && !found[p.type]) found[p.type] = { seed, ...p };
  }
  assert(found.Funpark && found.Couloir && found['Frozen falls'], `not all found: ${Object.keys(found)}`);
  // couloir: rock walls beside the lane, faster inside
  const c = found.Couloir;
  await ev(s => __dd.start('endless', s), c.seed); await page.waitForFunction(() => __dd.phase === 'play');
  const wall = await ev(p => { const d = p.a + p.len / 2, lx = __dd.laneX(p.k, d), hw = __dd.laneHalf(d); return Math.min(__dd.height(lx - hw - 9, d), __dd.height(lx + hw + 9, d)) - __dd.height(lx, d); }, c);
  assert(wall > 2.5, `couloir walls only ${wall} m`);
  // funpark: hop onto a rail, grind it to the end, get paid
  const f = found.Funpark;
  await ev(s => __dd.start('endless', s), f.seed); await page.waitForFunction(() => __dd.phase === 'play');
  const grind = await ev(p => {
    __dd.god();
    const rail = (() => { const st = __dd.st; st.d = p.a + 40; __dd.ensure(); for (const ch of __dd.chunks.values()) for (const o of ch.obs) if (o.kind === 'rail') return o; return null; })();
    if (!rail) return { err: 'no rail' };
    const st = __dd.st; st.x = rail.x; st.d = rail.d - rail.hd + 0.5; st.th = 0; st.md = 0; st.v = 14; st.air = false; st.yOff = rail.h; st.aD = st.d - 80;
    __dd.ensure();
    let on = 0;
    for (let k = 0; k < 240 && __dd.phase === 'play'; k++) { __dd.drive(1, () => ({ steer: 0, tuck: false, jump: false })); if (st.grind) on++; }
    return { on, ev: st.tr.ev.filter(e => e[1] === 'award').map(e => e[2]), phase: __dd.phase };
  }, f);
  assert(!grind.err && grind.on > 20 && grind.ev.some(l => /^Rail Grind \d+ m$/.test(l)), `grind ${JSON.stringify(grind)}`);
  await ev(() => __dd.ungod());
  return `old daily unchanged; found ${Object.entries(found).map(([t, p]) => `${t} (${p.seed})`).join(', ')}; walls ${wall.toFixed(1)} m; ${grind.ev.find(l => /Rail/.test(l))}`;
});

await test('quest and season popups in a run, and the corner cards on the start screen (fake server)', async () => {
  const RULES = JSON.parse(fs.readFileSync(path.join(root, '..', 'rules.json'), 'utf8'));
  const tiers = [...Array(30)].map((_, i) => ({ n: i + 1, free: { coins: 40, item: i === 6 ? 'beanie-frost' : null }, premium: { coins: 80, item: null } }));
  const quests = { day: '2026-12-09', endsInMs: 3600000, bonus: 75, bonusDone: false, quests: [
    { id: 'coins150', text: 'Collect 150 coins today', target: 150, progress: 149, reward: 40, done: false },
    { id: 'flips2', text: 'Land 2 flips in one run', target: 2, progress: 0, reward: 40, done: false },
    { id: 'runs5', text: 'Play 5 runs today', target: 5, progress: 5, reward: 30, done: true }] };
  const season = { season: '2026-12', name: 'Winter Lights', endsInMs: 3 * 86400000, xp: 1395, xpPerTier: 200, tier: 6, premium: false, claimedFree: 6, claimedPremium: 0, tiers, buyEnabled: false, passChfCents: 290, packs: [] };
  const fake = route => {
    const u = new URL(route.request().url()), json = o => route.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
    if (u.pathname === '/api/runs/version') return json({ version: RULES.version });
    if (u.pathname === '/api/players/me') return json({ name: 'Tester', coins: 0, owned: [], loadout: {} });
    if (u.pathname === '/api/friends') return json({ code: 'ABC234', friends: [], incoming: [], outgoing: [] });
    if (u.pathname === '/api/quests') return json(quests);
    if (u.pathname === '/api/season') return json(season);
    if (u.pathname === '/api/runs/start') return json({ runId: '00000000-0000-0000-0000-000000000001' });
    if (u.pathname.startsWith('/api/friends/leaderboard') || u.pathname.startsWith('/api/leaderboard')) return json([]);
    return route.fulfill({ status: 404, body: '{}' });
  };
  await page.route('**/api/**', fake);
  try {
    await ev(() => { localStorage.setItem('dd2:token', 'tok'); localStorage.setItem('dd2:pid', 'pid'); localStorage.setItem('dd2:name', 'Tester'); });
    await page.reload();
    await page.waitForFunction(() => window.__dd && !document.getElementById('questBtn').hidden && !document.getElementById('seasonBtn').hidden);
    // small cards in the bottom corners: quests left, season right, each with a bar
    const cards = await ev(() => {
      const q = document.getElementById('questBtn').getBoundingClientRect(), s = document.getElementById('seasonBtn').getBoundingClientRect();
      return { q: [q.left, innerHeight - q.bottom], s: [innerWidth - s.right, innerHeight - s.bottom], qt: document.getElementById('questCount').textContent, st: document.getElementById('seasonTier').textContent,
        pips: [...document.getElementById('questPips').children].map(i => i.style.getPropertyValue('--p')), mini: document.getElementById('seasonMini').style.getPropertyValue('--p'),
        icons: document.querySelectorAll('#questIcon svg, #seasonIcon svg').length };
    });
    assert(cards.q[0] < 40 && cards.q[1] < 40 && cards.s[0] < 40 && cards.s[1] < 40, `corners ${JSON.stringify(cards)}`);
    assert(cards.qt === '1 / 3' && cards.st === 'Tier 6' && cards.pips.join() === '99%,0%,100%' && cards.mini === '98%' && cards.icons === 2, `cards ${JSON.stringify(cards)}`);
    await ev(() => document.getElementById('questBtn').click());
    await page.waitForFunction(() => !document.getElementById('questPanel').hidden);
    await ev(() => document.getElementById('questBack').click());
    // a run: the +10 XP every run gets takes the season to tier 7, one more coin finishes the quest
    await ev(() => __dd.start('endless')); await page.waitForFunction(() => __dd.phase === 'play');
    await ev(() => { __dd.god(); if (__dd.tut.cur) document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX' })); });
    await page.waitForFunction(() => __dd.achv.count >= 1, null, { timeout: 20000 });
    assert(await ev(() => __dd.achv.shown && /Season tier 7.*Frost/i.test(__dd.achv.text)), `season popup ${await ev(() => __dd.achv.text)}`);
    await ev(() => { __dd.st.coins += 1; });
    await page.waitForFunction(() => __dd.achv.count >= 2, null, { timeout: 20000 });
    await page.waitForFunction(() => /Quest complete.*Collect 150 coins today.*\+40/.test(__dd.achv.text), null, { timeout: 15000 });
    // the same quest and tier never pop up twice (the next run starts from the same data)
    await ev(() => __dd.start('endless')); await page.waitForFunction(() => __dd.phase === 'play');
    await ev(() => { __dd.st.coins += 5; });
    await page.waitForTimeout(800);
    const n = await ev(() => __dd.achv.count);
    assert(n === 2, `popups ${n}`);
    return 'corner cards, season tier 7 at the start, coin quest done, no repeats';
  } finally {
    await page.unroute('**/api/**', fake);
    await ev(() => { __dd.ungod(); for (const k of ['dd2:token', 'dd2:pid']) localStorage.removeItem(k); });
    await page.reload(); await page.waitForFunction(() => window.__dd);
  }
});

await test('account: save progress with an email, log in by code (this rider merged in) or link, log out (fake server)', async () => {
  const RULES = JSON.parse(fs.readFileSync(path.join(root, '..', 'rules.json'), 'utf8'));
  const links = [], verified = [], codes = [];
  let email = null, loggedOut = 0;
  const fake = route => {
    const u = new URL(route.request().url()), json = (o, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(o) });
    const tok = route.request().headers()['x-player-token'];
    if (u.pathname === '/api/runs/version') return json({ version: RULES.version });
    if (u.pathname === '/api/auth') return json({ enabled: true });
    if (u.pathname === '/api/auth/link') { const b = JSON.parse(route.request().postData()); links.push({ ...b, tok }); return b.email === 'nobody@example.ch' ? json({ message: 'No rider has this email yet' }, 404) : json({ sent: true }, 202); }
    if (u.pathname === '/api/auth/verify' && JSON.parse(route.request().postData()).code) {
      const b = JSON.parse(route.request().postData()); codes.push(`${b.email}:${b.code}:${tok}`);
      if (b.code !== '424242') return json({ message: 'That code is not right – check the latest mail' }, 400);
      email = 'ada@example.ch'; return json({ playerId: 'pid-ada', token: 'tok-ada', name: 'Ada', email, merged: true });
    }
    if (u.pathname === '/api/auth/verify') { const b = JSON.parse(route.request().postData()); verified.push(b.token); if (b.token !== 'good-link') return json({ message: 'This login link has expired or was already used – ask for a new one' }, 410); email = 'ada@example.ch'; return json({ playerId: 'pid-ada', token: 'tok-ada', name: 'Ada', email }); }
    if (u.pathname === '/api/auth/logout') { loggedOut++; return route.fulfill({ status: 204, body: '' }); }
    if (u.pathname === '/api/players/me') return json(tok === 'tok-ada' ? { playerId: 'pid-ada', name: 'Ada', coins: 4200, owned: [], loadout: {}, email, emailLogin: true } : { playerId: 'pid', name: 'Tester', coins: 10, owned: [], loadout: {}, email: null, emailLogin: true });
    if (u.pathname === '/api/friends') return json({ code: 'ABC234', friends: [], incoming: [], outgoing: [] });
    if (u.pathname.startsWith('/api/friends/leaderboard') || u.pathname.startsWith('/api/leaderboard')) return json([]);
    return route.fulfill({ status: 404, body: '{}' });
  };
  await page.route('**/api/**', fake);
  try {
    await ev(() => { localStorage.setItem('dd2:token', 'tok'); localStorage.setItem('dd2:pid', 'pid'); localStorage.setItem('dd2:name', 'Tester'); });
    await page.reload();
    await page.waitForFunction(() => window.__dd && !document.getElementById('accountBtn').hidden);
    assert(await ev(() => document.getElementById('accountBtn').textContent) === 'Save progress / log in', 'settings entry');
    await ev(() => document.getElementById('accountBtn').click());
    await page.waitForFunction(() => !document.getElementById('accountPanel').hidden);
    await page.fill('#accountEmail', 'no-email');
    await ev(() => document.getElementById('accountSend').click());
    assert(/does not look like an email/.test(await ev(() => document.getElementById('accountMsg').textContent)) && links.length === 0, 'checked before sending');
    await page.fill('#accountEmail', 'Ada@Example.ch');
    await ev(() => document.getElementById('accountSend').click());
    await page.waitForFunction(() => /Check your inbox/.test(document.getElementById('accountMsg').textContent));
    assert(links[0].email === 'Ada@Example.ch' && links[0].tok === 'tok', `link asked for this rider ${JSON.stringify(links)}`);
    await page.fill('#accountEmail', 'nobody@example.ch');
    await ev(() => document.getElementById('accountSend').click());
    await page.waitForFunction(() => /No rider has this email/.test(document.getElementById('accountMsg').textContent));
    // the code from the mail, typed in here: this device's rider comes along
    assert(!(await ev(() => document.getElementById('accountCodeForm').hidden)), 'code field after sending');
    await page.fill('#accountCode', '12');
    await ev(() => document.getElementById('accountVerify').click());
    assert(/6 digits/.test(await ev(() => document.getElementById('accountMsg').textContent)) && codes.length === 0, 'checked before sending');
    await page.fill('#accountCode', '999 999');
    await ev(() => document.getElementById('accountVerify').click());
    await page.waitForFunction(() => /code is not right/.test(document.getElementById('accountMsg').textContent));
    await page.fill('#accountCode', '424 242');
    await ev(() => document.getElementById('accountVerify').click());
    await page.waitForFunction(() => localStorage.getItem('dd2:token') === 'tok-ada' && /What you rode on this device was added/.test(document.getElementById('toastText').textContent));
    assert(codes.join() === 'Ada@Example.ch:999999:tok,Ada@Example.ch:424242:tok', `codes ${codes}`);
    // back to the first rider to try the link
    await ev(() => { localStorage.setItem('dd2:token', 'tok'); localStorage.setItem('dd2:pid', 'pid'); }); email = null;
    // the link from the mail, opened here: this device becomes Ada, the link leaves the address bar
    await page.goto(url.replace('/#debug', '/?login=good-link#debug'));
    await page.waitForFunction(() => window.__dd && localStorage.getItem('dd2:token') === 'tok-ada');
    await page.waitForFunction(() => /Welcome back, Ada/.test(document.getElementById('toastText').textContent));
    assert(!/login=/.test(await ev(() => location.href)), 'the link is gone from the address bar');
    await page.waitForFunction(() => document.getElementById('accountBtn').textContent === 'Account · saved' && document.getElementById('coinTotal').textContent === '4,200');
    await ev(() => document.getElementById('accountBtn').click());
    const saved = await ev(() => ({ sub: document.getElementById('accountSub').textContent, form: document.getElementById('accountForm').hidden, out: document.getElementById('accountLogout').hidden }));
    assert(/ada@example\.ch/.test(saved.sub) && saved.form && !saved.out, `saved ${JSON.stringify(saved)}`);
    // an old link: a message, nothing changes
    await page.goto(url.replace('/#debug', '/?login=old-link#debug'));
    await page.waitForFunction(() => /expired/.test(document.getElementById('toastText').textContent));
    assert(await ev(() => localStorage.getItem('dd2:token')) === 'tok-ada', 'still Ada');
    // log out: this device forgets the rider
    await ev(() => document.getElementById('accountBtn').click());
    await ev(() => document.getElementById('accountLogout').click());
    await page.waitForFunction(() => window.__dd && !localStorage.getItem('dd2:token'));
    assert(loggedOut === 1 && verified.join() === 'good-link,old-link', `logout ${loggedOut} ${verified}`);
    return 'code asked, wrong code refused, logged in by code with merge, link opened, old link refused, logged out';
  } finally {
    await page.unroute('**/api/**', fake);
    await ev(() => { for (const k of ['dd2:token', 'dd2:pid', 'dd2:name']) localStorage.removeItem(k); });
    await page.goto(url); await page.waitForFunction(() => window.__dd);
  }
});

await test('page addresses: /shop opens the shop, pages put their address in the bar, the back button closes them', async () => {
  const path = () => ev(() => location.pathname);
  try {
    await page.goto(url.replace('/#debug', '/shop#debug'));
    await page.waitForFunction(() => window.__dd && !document.getElementById('shopView').hidden);
    assert(await path() === '/shop', 'opened at /shop');
    await ev(() => document.getElementById('shopBack').click());
    await page.waitForFunction(() => location.pathname === '/' && document.getElementById('shopView').hidden);
    await ev(() => document.getElementById('questBtn').click());
    await page.waitForFunction(() => location.pathname === '/quests' && /#debug$/.test(location.href));
    await page.goBack();
    await page.waitForFunction(() => location.pathname === '/' && document.getElementById('questPanel').hidden && !document.getElementById('menu').hidden);
    await page.goForward();
    await page.waitForFunction(() => location.pathname === '/quests' && !document.getElementById('questPanel').hidden);
    // from one page straight to another: the address follows; its back button: the start screen and '/'
    await ev(() => document.getElementById('questBack').click());
    await page.waitForFunction(() => location.pathname === '/');
    await ev(() => document.getElementById('gear').click());
    await page.waitForFunction(() => location.pathname === '/settings');
    await ev(() => document.getElementById('seasonBtn').click());
    await page.waitForFunction(() => location.pathname === '/season' && document.getElementById('settings').hidden);
    await ev(() => document.getElementById('seasonBack').click());
    await page.waitForFunction(() => location.pathname === '/');
    // a page that is not there (no email login without a server): back to '/'
    await page.goto(url.replace('/#debug', '/account#debug'));
    await page.waitForFunction(() => window.__dd && location.pathname === '/');
    assert(await ev(() => document.getElementById('accountPanel').hidden), 'no account page without a server');
    return 'opened from the address, address follows the pages, back and forward work';
  } finally {
    await page.goto(url); await page.waitForFunction(() => window.__dd);
  }
});

await test('season pass: the line, the tiers, claiming, packs, paying and coming back from the payment page (fake server)', async () => {
  const RULES = JSON.parse(fs.readFileSync(path.join(root, '..', 'rules.json'), 'utf8'));
  const posts = [];
  const tiers = [...Array(30)].map((_, i) => ({ n: i + 1, free: { coins: 40, item: i === 5 ? 'beanie-frost' : null }, premium: { coins: 80, item: i === 0 ? 'jacket-aurora' : null } }));
  let claimed = 0;
  const season = () => ({ season: '2026-12', name: 'Winter Lights', endsInMs: 3 * 86400000, xp: 1250, xpPerTier: 200, tier: 6, premium: false, claimedFree: claimed, claimedPremium: 0, tiers,
    buyEnabled: true, passChfCents: 290, packs: [{ id: 'pack-retro', name: 'Retro 80s', items: ['jacket-retro', 'pants-retro'], coins: 800, chfCents: 190, owned: false }] });
  const fake = route => {
    const u = new URL(route.request().url()), json = o => route.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
    if (u.pathname === '/api/runs/version') return json({ version: RULES.version });
    if (u.pathname === '/api/players/me') return json({ name: 'Tester', coins: 900, owned: claimed ? ['beanie-frost'] : [], loadout: {} });
    if (u.pathname === '/api/friends') return json({ code: 'ABC234', friends: [], incoming: [], outgoing: [] });
    if (u.pathname === '/api/season') return json(season());
    if (u.pathname === '/api/season/claim') { posts.push('claim'); claimed = 6; return json({ ...season(), got: [] }); }
    if (u.pathname === '/api/pay/checkout') { posts.push(JSON.parse(route.request().postData())); return json({ url: new URL('/?pay=ok#debug', route.request().frame().url()).href }); } // Stripe would send the player back here
    if (u.pathname.startsWith('/api/friends/leaderboard') || u.pathname.startsWith('/api/leaderboard')) return json([]);
    return route.fulfill({ status: 404, body: '{}' });
  };
  await page.route('**/api/**', fake);
  try {
    await ev(() => { localStorage.setItem('dd2:token', 'tok'); localStorage.setItem('dd2:pid', 'pid'); });
    await page.reload();
    await page.waitForFunction(() => window.__dd && !document.getElementById('seasonBtn').hidden);
    assert(await ev(() => document.getElementById('seasonTier').textContent) === '6 to claim', 'season line');
    await ev(() => document.getElementById('seasonBtn').click());
    await page.waitForFunction(() => document.getElementById('seasonTrack').children.length === 30);
    const panel = await ev(() => ({ claim: document.getElementById('seasonClaim').textContent, buy: document.getElementById('seasonBuy').textContent, buyHidden: document.getElementById('seasonBuy').hidden,
      xp: document.getElementById('seasonXp').textContent, packs: document.getElementById('packList').textContent, first: document.getElementById('seasonTrack').children[0].textContent }));
    assert(panel.claim === 'Claim 6 rewards' && !panel.buyHidden && panel.buy === 'Premium · CHF 2.90' && /Tier 6 · 50 \/ 200/.test(panel.xp) && /Retro 80s.*800 coins.*CHF 1\.90/.test(panel.packs) && /Aurora/.test(panel.first), `panel ${JSON.stringify(panel)}`);
    // the reached but unclaimed fields glow (free track only, no premium); tapping one claims
    assert(await ev(() => document.querySelectorAll('#seasonTrack .rw.ready').length) === 6, 'six glowing fields');
    assert(await ev(() => document.querySelectorAll('#seasonTrack .rw.prem.ready').length) === 0, 'locked premium does not glow');
    // a pack opens a preview: you in its items, turning, and the list; again closes it
    await ev(() => document.querySelector('#packList .pn').click());
    await page.waitForFunction(() => __dd.packPreview() && __dd.packPreview().live);
    const pp = await ev(() => __dd.packPreview());
    assert(pp.items.length === 2 && /Retro/i.test(pp.items.join()) && pp.canvas, `pack preview ${JSON.stringify(pp)}`);
    await ev(() => document.querySelector('#packList .pn').click());
    assert(await ev(() => !__dd.packPreview()), 'the preview closes again');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await ev(() => document.querySelector('#seasonTrack .rw.ready').click());
    await page.waitForFunction(() => document.getElementById('seasonClaim').textContent === 'Nothing to claim');
    assert(await ev(() => document.querySelectorAll('#seasonTrack .rw.ready').length) === 0, 'nothing glows after claiming');
    // the shop shows a season item only once you have it
    assert(posts.includes('claim'), 'no claim sent');
    // premium: off to the payment page (here: straight back, as after paying)
    await Promise.all([page.waitForNavigation(), ev(() => document.getElementById('seasonBuy').click())]);
    await page.waitForFunction(() => window.__dd && !document.getElementById('seasonPanel').hidden && /Thank you/.test(document.getElementById('seasonMsg').textContent));
    assert(posts.some(p => p.kind === 'pass'), 'no checkout for the pass');
    assert(await ev(() => !/pay=/.test(location.search)), 'the pay parameter stays in the address');
    return `line "6 to claim", 30 tiers, claimed, packs, checkout, back with a thank-you`;
  } finally {
    await page.unroute('**/api/**', fake);
    await ev(() => { localStorage.removeItem('dd2:token'); localStorage.removeItem('dd2:pid'); });
    await page.goto(url); await page.waitForFunction(() => window.__dd);
  }
});

await test('pause: Esc freezes the run, P / Resume go on, the II button, Main menu ends the run', async () => {
  await ev(() => __dd.start('daily'));
  await page.waitForFunction(() => __dd.phase === 'play');
  await ev(() => { __dd.god(); if (__dd.tut.cur) document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX' })); });
  await page.waitForFunction(() => __dd.st.t > 0.05, null, { timeout: 20000 }); // riding (slow on CI)
  await page.keyboard.press('Escape');
  const t0 = await ev(() => ({ t: __dd.st.t, d: __dd.st.d, panel: !document.getElementById('pausePanel').hidden }));
  await page.waitForTimeout(700);
  const t1 = await ev(() => ({ t: __dd.st.t, d: __dd.st.d }));
  assert(t0.panel, 'Esc did not open the pause menu');
  assert(t1.t === t0.t && t1.d === t0.d, `the run moved while paused ${JSON.stringify([t0, t1])}`);
  await page.keyboard.press('KeyP');
  await page.waitForFunction(t => __dd.st.t > t, t1.t, { timeout: 20000 }).catch(() => {});
  const t2 = await ev(() => ({ t: __dd.st.t, panel: !document.getElementById('pausePanel').hidden }));
  assert(!t2.panel && t2.t > t1.t, `P did not resume ${JSON.stringify(t2)}`);
  await ev(() => document.getElementById('pauseBtn').click());
  assert(await ev(() => !document.getElementById('pausePanel').hidden), 'the II button did not pause');
  await ev(() => document.getElementById('resumeBtn').click());
  assert(await ev(() => document.getElementById('pausePanel').hidden), 'Resume did not close the menu');
  await page.keyboard.press('Escape');
  await ev(() => document.getElementById('pauseMenu').click());
  await page.waitForFunction(() => __dd.phase === 'menu' && !document.getElementById('menu').hidden);
  await ev(() => __dd.ungod());
  return `frozen at ${t0.t.toFixed(2)} s for 0.7 s, then on to ${t2.t.toFixed(2)} s; back in the menu`;
});

await test('pop-ups: a friend request and a room invite; a friend card with stats (REST backend)', async () => {
  const RULES = JSON.parse(fs.readFileSync(path.join(root, '..', 'rules.json'), 'utf8'));
  const st = { friends: [{ playerId: 'p3', name: 'Cleo' }], incoming: [{ playerId: 'p2', name: 'Ben' }], invites: [], accepted: false, statsAsked: false };
  const view = () => ({ code: 'ABC234', friends: st.friends, incoming: st.incoming, outgoing: [] });
  const fake = route => {
    const u = new URL(route.request().url()), m = route.request().method(), json = o => route.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
    if (u.pathname === '/api/runs/version') return json({ version: RULES.version });
    if (u.pathname === '/api/players/me') return json({ name: 'Tester', coins: 0, owned: [], loadout: {} });
    if (u.pathname === '/api/friends' && m === 'GET') return json(view());
    if (u.pathname === '/api/friends/p2/accept') { st.accepted = true; st.friends = [...st.friends, { playerId: 'p2', name: 'Ben' }]; st.incoming = []; return json(view()); }
    if (u.pathname === '/api/invites') return json(st.invites);
    if (u.pathname === '/api/friends/p3/stats') { st.statsAsked = true; return json({ stats: { playerId: 'p3', name: 'Cleo', since: '2026-11-02T10:00:00Z', todayMs: 46123, todayRank: 4, weekScore: 12345, bestDailyMs: 44000, bestEndless: 20000, dailies: 12, streak: 3, played: 40, died: 10, roomRaces: 7, roomWins: 3 }, look: { jacket: 'jacket-yellow', ride: 'ride-snowboard' } }); }
    if (u.pathname.startsWith('/api/friends/leaderboard') || u.pathname.startsWith('/api/leaderboard')) return json([]);
    return route.fulfill({ status: 404, body: '{}' });
  };
  await page.route('**/api/**', fake);
  try {
    await ev(() => { localStorage.setItem('dd2:token', 'tok'); localStorage.setItem('dd2:pid', 'pid'); });
    await page.reload();
    await page.waitForFunction(() => window.__dd && document.getElementById('backendNote').textContent === 'Leaderboard live');
    // the friend request pops up; Accept makes you friends
    await ev(() => __dd.pollNotes());
    await page.waitForFunction(() => !document.getElementById('toast').hidden);
    const t1 = await ev(() => document.getElementById('toastText').textContent);
    assert(/Ben wants to be your friend/i.test(t1), `toast ${t1}`);
    await ev(() => document.getElementById('toastYes').click());
    for (let k = 0; k < 30 && !st.accepted; k++) await page.waitForTimeout(50);
    assert(st.accepted, 'Accept did not accept');
    // a room invite pops up next
    st.invites = [{ code: 'ROOM22', mode: 'daily', from: 'Cleo', at: Date.now() }];
    await page.waitForTimeout(2800); // the confirmation note goes away first
    await ev(() => __dd.pollNotes());
    await page.waitForFunction(() => /invites you/.test(document.getElementById('toastText').textContent) && !document.getElementById('toast').hidden);
    const t2 = await ev(() => document.getElementById('toastText').textContent);
    assert(/Cleo invites you to a Daily race/i.test(t2), `toast ${t2}`);
    await ev(() => document.getElementById('toastNo').click());
    // the friend card: stats and the turning figure
    await ev(() => document.getElementById('friendsBtn').click());
    await page.waitForFunction(() => document.getElementById('friendsList').textContent.includes('Cleo'));
    await ev(() => [...document.querySelectorAll('#friendsList li')].find(li => li.textContent.includes('Cleo')).querySelector('.act').click());
    await page.waitForFunction(() => document.getElementById('fcStats').children.length >= 11);
    const cardText = await ev(() => document.getElementById('fcStats').textContent);
    assert(st.statsAsked && /0:46\.12/.test(cardText) && /#4/.test(cardText) && /3 🔥/.test(cardText) && /Snowboard/.test(cardText) && /Runs played40/.test(cardText) && /Died10 ?25%/.test(cardText) && /3 won · 4 lost/.test(cardText), `card ${cardText}`);
    await ev(() => document.getElementById('friendsBack').click());
    return `request accepted from the pop-up, invite shown ("${t2}"), card: ${cardText.slice(0, 60)} …`;
  } finally {
    await page.unroute('**/api/**', fake);
    await ev(() => { localStorage.removeItem('dd2:token'); localStorage.removeItem('dd2:pid'); });
    await page.goto(url); // back to the start screen (a reload at /friends would open it again) await page.waitForFunction(() => window.__dd);
  }
});

await test('hills: a hop with ↑ / W does not start a backflip by itself; let go and press ↑ again and it does', async () => {
  const r = await ev(async () => {
    const D = __dd;
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const place = o => { Object.assign(D.st, { th: 0, md: 0, sv: 0, air: false, yOff: 0, vy: 0, gvy: 0, inv: 0, stun: 0, spin: 0, warn: 0 }, o); D.st.aD = D.st.d - 80; D.ensure(); };
    for (const seed of ['test-alpha', 'test-bravo', 'test-charlie', 'test-delta']) {
      D.start('endless', seed); for (let k = 0; k < 400 && D.phase !== 'play'; k++) await wait(25); D.ensure(); D.god(); // (T is gone after the reloads of the tests above)
      let hill = null;
      for (let d = 60; d < 2500 && hill === null; d += 5) if (D.section(d) === 'Rollers' || D.section(d) === 'Cliff') hill = d;
      if (hill === null) continue;
      place({ x: D.laneX(0, hill + 2), d: hill + 2, v: 14 });
      // hop with ↑ (it is the jump key too) and keep holding it
      D.drive(1, () => ({ steer: 0, jump: true, flip: -1, upKey: true }));
      if (!D.st.air || !D.st.rampAir) { D.ungod(); continue; }
      D.drive(18, () => ({ steer: 0, jump: false, flip: -1, upKey: true }));
      const held = D.st.flip;
      // let go, press ↑ again: now it flips
      D.drive(1, () => ({ steer: 0, jump: false, flip: 0, upKey: false }));
      D.drive(10, () => ({ steer: 0, jump: false, flip: -1, upKey: true }));
      const pressed = D.st.flip, air = D.st.air;
      D.ungod();
      return { seed, held, pressed, air };
    }
    return null;
  });
  assert(r, 'no hill to hop on');
  assert(Math.abs(r.held) < 1e-6, `holding the ↑ that hopped started a backflip (${r.held.toFixed(2)} rad)`);
  assert(r.pressed < -0.3 || !r.air, `pressing ↑ again did not flip (${r.pressed.toFixed(2)} rad)`);
  return `held ↑ after the hop: no flip; pressed again: ${r.pressed.toFixed(2)} rad (${r.seed})`;
});

await test('bot riders: same ride for the same seed, on their leaderboard time, no crash, tricks', async () => {
  const r = await ev(FIN => {
    const D = __dd, ro = D.roster('daily').slice().sort((a, b) => a.final - b.final), map = D.dailySeed;
    const out = [];
    for (const x of [ro[0], ro[30], ro[59]]) {
      const t = D.simulateRider({ seed: 'test:' + x.name, mapSeed: map, mode: 'daily', target: x.final / 1000 });
      out.push({ name: x.name, target: x.final / 1000, n: t.n, hz: t.hz, lastD: t.s[1][t.n - 1], bad: t.ev.filter(e => e[1] === 'crash' || (e[1] === 'end' && e[2] !== 'finish')).length,
        end: t.ev[t.ev.length - 1], tricks: t.info.tricks.filter(k => /flip|°/.test(k)).length, speed: t.info.speed, rides: t.info.rides, ms: t.info.ms, simS: t.info.simS });
    }
    const a = D.simulateRider({ seed: 'test:' + ro[0].name, mapSeed: map, mode: 'daily', target: ro[0].final / 1000 });
    const b = D.simulateRider({ seed: 'test:' + ro[0].name, mapSeed: map, mode: 'daily', target: ro[0].final / 1000 });
    const same = JSON.stringify([a.s, a.ev]) === JSON.stringify([b.s, b.ev]);
    const e = D.simulateRider({ seed: 'test:endless', mapSeed: D.botEndlessSeed('Testbot', '2026-W49'), mode: 'endless', target: 4000 });
    return { out, same, endless: { score: e.score, seed: e.seed, bad: e.ev.filter(q => q[1] === 'crash' || (q[1] === 'end' && q[2] !== 'lawine')).length, end: e.ev[e.ev.length - 1] }, phase: D.phase };
  }, FIN);
  assert(r.same, 'the same bot seed rode differently');
  for (const o of r.out) {
    assert(o.hz === 20 && Math.abs(o.n / 20 - o.target) < 0.06 && o.lastD > FIN - 3, `bot not on time or not at the finish ${JSON.stringify(o)}`);
    assert(o.bad === 0 && o.end[1] === 'end' && o.end[2] === 'finish', `bot crashed ${JSON.stringify(o)}`);
    assert(Math.abs(o.simS - o.target) < 1.6 && o.speed > 0.75 && o.speed < 1.35, `speed factor did not converge ${JSON.stringify(o)}`);
  }
  assert(r.endless.score >= 4000 && r.endless.bad === 0 && r.endless.end[2] === 'lawine' && /^endless-\d+$/.test(r.endless.seed), `endless bot ${JSON.stringify(r.endless)}`);
  assert(r.phase === 'menu', `the game is not back in the menu after simulating (${r.phase})`);
  return r.out.map(o => `${o.name} ${o.target.toFixed(2)} s (x${o.speed}, ${o.rides} rides, ${o.tricks} tricks, ${o.ms} ms)`).join('; ') + `; endless ${r.endless.score} pts`;
});

await test('shop: try on, buy and wear an item (offline mode)', async () => {
  await ev(() => document.getElementById('menuBtn').click()); await page.waitForTimeout(300); // book the last run before resetting the coins
  await ev(() => { localStorage.clear(); localStorage.setItem('dd2:name', 'Tester'); localStorage.setItem('dd2:coins', '500'); });
  await page.reload(); await page.waitForFunction(() => window.__dd && document.getElementById('coinTotal').textContent === '500');
  await page.click('#shopBtn');
  await page.click('#shopSlots button:has-text("Jacket")');
  await page.click('#shopGrid .item:has-text("Pine Green")');
  const tryOn = await ev(() => __dd.look.jacket);
  assert(tryOn === '2f9e44', `try-on did not dress the preview (${tryOn})`);
  await page.click('#shopAction');
  await page.waitForFunction(() => document.querySelector('#shopGrid .item[aria-pressed=true] .eq'));
  const r = await ev(() => ({ coins: localStorage.getItem('dd2:coins'), loadout: JSON.parse(localStorage.getItem('dd2:loadout')), shown: document.getElementById('coinTotal').textContent }));
  assert(r.coins === '440' && r.loadout.jacket === 'jacket-green' && r.shown === '440', `purchase not stored ${JSON.stringify(r)}`);
  await page.click('#shopGroups button:has-text("Effects")');
  await page.click('#shopGrid .item:has-text("Rainbow")');
  assert(await ev(() => document.getElementById('shopAction').disabled), 'could start buying an item that costs more than you have');
  // rarity on the ring and in the bar; filters
  const rar = await ev(() => ({ bar: document.querySelector('#shopName .rar').textContent, ring: getComputedStyle(document.querySelector('#shopGrid .item[aria-pressed=true] .sw')).getPropertyValue('--rc') }));
  assert(rar.bar === 'Epic' && rar.ring.trim() === '#c06bff', `rarity ${JSON.stringify(rar)}`);
  await page.click('#shopGroups button:has-text("Clothes")');
  assert(await ev(() => document.querySelector('#shopSlots button[aria-pressed=true]').textContent) === 'Jacket', 'the group remembers the jacket tab');
  await page.click('#shopFilter button:has-text("Owned")');
  const ownedJ = await ev(() => [...document.querySelectorAll('#shopGrid .item .nm')].map(e => e.textContent));
  assert(ownedJ.length === 3 && ownedJ.includes('Pine Green'), `owned filter ${ownedJ}`);
  await page.click('#shopFilter button:has-text("Can buy")');
  const canBuy = await ev(() => [...document.querySelectorAll('#shopGrid .item .pr')].map(e => Number(e.lastChild.textContent.replace(/[^\d]/g, ''))));
  assert(canBuy.length && canBuy.every(p => p <= 440), `can-buy filter ${canBuy}`);
  await page.click('#shopFilter button:has-text("All")');
  // today's deals (offline: the same pick as the server), cheaper than in the catalog
  await page.click('#shopGroups button:has-text("Deals")');
  const deals = await ev(() => [...document.querySelectorAll('#shopGrid .item')].map(e => ({ tag: e.querySelector('.tag').textContent, was: e.querySelector('.pr s') && e.querySelector('.pr s').textContent })));
  assert(deals.length === 4 && deals.every(d => /^−\d\d%$/.test(d.tag) && d.was), `deals ${JSON.stringify(deals)}`);
  // looks: save what you wear, change, put it back on
  await page.click('#shopGroups button:has-text("Looks")');
  await page.click('#shopGrid .look:nth-child(1) button:has-text("Save")');
  await page.click('#shopGroups button:has-text("Clothes")');
  await page.click('#shopGrid .item:has-text("Race Red")'); await page.click('#shopAction');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('dd2:loadout')).jacket === 'jacket-red');
  await page.click('#shopGroups button:has-text("Looks")');
  await page.click('#shopGrid .look:nth-child(1) button:has-text("Wear")');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('dd2:loadout')).jacket === 'jacket-green');
  // drag turns the rider
  const box = await page.locator('#stage canvas').boundingBox();
  await page.mouse.move(box.x + 150, box.y + 300); await page.mouse.down(); await page.mouse.move(box.x + 260, box.y + 300, { steps: 5 }); await page.mouse.up();
  await page.click('#shopBack');
  assert(await ev(() => __dd.look.jacket) === '2f9e44', 'the bought jacket is not worn after leaving the shop');
  return 'bought Pine Green for 60, 440 coins left; rarity, filters, 4 deals, a saved look worn again';
});

await test('shop gear: goggles, gloves, back, poles, patterns and a whole set that glitters; other riders dressed the same way', async () => {
  const set = ['jacket-galaxy', 'pants-galaxy', 'helmet-galaxy', 'skis-galaxy', 'goggles-galaxy', 'gloves-galaxy', 'cape-galaxy'];
  await ev(s => { localStorage.setItem('dd2:owned', JSON.stringify([...s, 'poles-candy', 'goggles-mirror-gold', 'backpack-red'])); localStorage.setItem('dd2:loadout', JSON.stringify({ jacket: 'jacket-galaxy', pants: 'pants-galaxy', helmet: 'helmet-galaxy', skis: 'skis-galaxy', goggles: 'goggles-galaxy', gloves: 'gloves-galaxy', back: 'cape-galaxy', poles: 'poles-candy' })); }, set);
  await page.reload(); await page.waitForFunction(() => window.__dd && __dd.look.back === 'cape');
  const a = await ev(() => __dd.look);
  assert(a.jacketMap && a.jacket === 'ffffff' && a.mirror && a.glitter === 'c9a8ff', `galaxy set ${JSON.stringify(a)}`);
  // one piece off: no glitter; the shop tells how far the set is
  await page.click('#shopBtn'); await page.click('#shopGroups button:has-text("Clothes")'); await page.click('#shopSlots button:has-text("Back")');
  await page.click('#shopGrid .item:has-text("Red Backpack")');
  const b = await ev(() => ({ look: __dd.look, msg: document.getElementById('shopMsg').textContent }));
  assert(b.look.back === 'backpack' && !b.look.glitter, `try-on ${JSON.stringify(b.look)}`);
  await page.click('#shopGrid .item:has-text("Galaxy Cape")');
  assert(/Galaxy set complete/.test(await ev(() => document.getElementById('shopMsg').textContent)), 'set message');
  // poles only with skis
  await page.click('#shopGroups button:has-text("Gear")');
  assert(await ev(() => [...document.querySelectorAll('#shopSlots button')].some(x => x.textContent === 'Poles')), 'poles tab with skis');
  await page.click('#shopSlots button:has-text("Ride")'); await page.click('#shopGrid .item:has-text("Snowboard")');
  assert(await ev(() => ![...document.querySelectorAll('#shopSlots button')].some(x => x.textContent === 'Poles')), 'no poles on a board');
  // somebody else in the same gear (rooms, friend cards): own materials with the patterns, the cape on
  const other = await ev(() => __dd.riderLook({ jacket: 'jacket-flames', back: 'scarf-rainbow', gloves: 'gloves-red' }));
  assert(other.back === 'scarf' && other.maps >= 2, `other rider ${JSON.stringify(other)}`);
  await page.click('#shopBack');
  return `galaxy set glitters, ${b.look.back} try-on, set message, poles only with skis, other rider in ${other.back}`;
});

await test('shop effects: landing, finish and crash bursts, played in the shop; name tags in every frame', async () => {
  const SHOP = JSON.parse(fs.readFileSync(path.join(root, '..', 'shop.json'), 'utf8'));
  const fx = SHOP.items.filter(i => i.fx && i.fx !== 'none'), tags = SHOP.items.filter(i => i.slot === 'tag');
  const counts = {};
  for (const i of fx) { counts[i.id] = await ev(id => { __dd.fx.clear(); __dd.fx.burst(id); return new Promise(ok => { const t0 = performance.now(), look = () => __dd.fx.live() || performance.now() - t0 > 3000 ? ok(__dd.fx.live()) : setTimeout(look, 50); look(); }); }, i.id); } // fireworks go up a frame later
  const dead = Object.entries(counts).filter(([, n]) => !n);
  assert(!dead.length, `bursts without particles: ${JSON.stringify(dead)}`);
  for (const t of tags) assert(await ev(id => __dd.fx.tag('Tester', id), t.id) > 1000, `tag ${t.id}`);
  // in the shop the effect you look at plays by itself, the name tag floats over your rider
  await ev(() => __dd.fx.clear());
  await page.click('#shopBtn'); await page.click('#shopGroups button:has-text("Effects")'); await page.click('#shopSlots button:has-text("Finish")');
  const before = await ev(() => __dd.fx.bursts);
  await page.click('#shopGrid .item:has-text("Confetti")');
  await page.waitForFunction(n => __dd.fx.bursts > n, before, { timeout: 15000 }); // (counted: on a slow machine the confetti may be gone by the next look)
  await page.click('#shopSlots button:has-text("Name tag")');
  await page.waitForFunction(() => __dd.fx.shopTag);
  await page.click('#shopSlots button:has-text("Trail")');
  await page.waitForFunction(() => !__dd.fx.shopTag, null, { timeout: 5000 }); // the next frame hides it
  await page.click('#shopBack');
  return `${fx.length} effects burst, ${tags.length} name tags drawn, confetti plays in the shop, tag shown on its tab`;
});

await test('results, about, imprint and privacy links: start screen, settings and shop; hidden in the replay view', async () => {
  const links = await ev(() => ['legalHome', 'legalSettings', 'legalShop'].map(id => {
    const el = document.getElementById(id);
    return el && [...el.querySelectorAll('a')].map(a => a.getAttribute('href')).join(' ') + (el.querySelector('.privacySettings') ? ' +settings' : '');
  }));
  for (const l of links) assert(l === '/daily /about /impressum /datenschutz /terms +settings', `legal links missing: ${JSON.stringify(links)}`);
  assert(await ev(() => getComputedStyle(document.getElementById('legalHome')).display !== 'none'), 'legal links hidden on the start screen');
  // last test that uses the game page: reload it as the replay view for the videos
  await page.goto(url.replace('/#debug', '/?replay=1#debug'));
  await page.waitForFunction(() => window.__dd);
  const shown = await ev(() => [...document.querySelectorAll('.legal')].some(el => getComputedStyle(el).display !== 'none'));
  assert(!shown, 'legal links visible in the replay view');
});

// ---------- replay / render mode for the videos (?replay=1): the last tests, they reload the page in that mode ----------
await test('replay mode: no game loop, plans all three videos, renders the same frames on every page load', async () => {
  const replayUrl = url.replace('/#debug', '/?replay=1#debug');
  // one video per page load (the chunk instance pools live on between inits): a fresh page, 6 bots, a 2 s excerpt
  let loads = 0;
  const excerpt = async () => {
    await page.goto(replayUrl.replace('#', `&load=${++loads}#`)); // a new URL: the same one with a hash would not reload
    await page.waitForFunction(() => window.__outskiRender && window.__dd);
    return ev(async () => {
      const R = __outskiRender, D = __dd, map = D.dailySeed;
      const ro = D.roster('daily').slice().sort((a, b) => a.final - b.final).slice(0, 6);
      window.riders = ro.map((x, i) => ({ rank: i + 1, name: x.name, value: Math.round(x.final), trace: R.simulateRider({ seed: 't:' + x.name, mapSeed: map, mode: 'daily', target: Math.round(x.final) / 1000 }) }));
      const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(16); };
      const info = await R.init({ video: 'daily-result', seed: 'test', mapSeed: map, dayNum: 3, riders });
      const out = [];
      while (R.getFrame().t < info.shots[2].start - 0.3) R.step(250); // fast forward (still a frame per step)
      for (let f = 0; f < 60; f++) { R.step(); if (f % 15 === 0) out.push(hash(D.renderer.domElement.toDataURL('image/png'))); }
      return { info, out, menuHidden: document.getElementById('menu').hidden, phase: D.phase };
    });
  };
  const a = await excerpt(), b = await excerpt();
  assert(a.menuHidden && a.phase === 'replay', `replay mode shows the menu or runs the game (${a.phase})`);
  assert(a.out.length === 4 && a.out.join() === b.out.join(), `frames differ between two page loads: ${a.out.join()} vs ${b.out.join()}`);
  // the same page goes on: the rest of the daily-result, then the teaser and the endless week
  const r = await ev(async () => {
    const R = __outskiRender, D = __dd, info = R.getFrame();
    while (!R.getFrame().done) R.step(250);
    const podium = document.getElementById('rv').textContent, names = window.riders.slice(0, 3).map(x => x.name);
    const teaser = await R.init({ video: 'daily-teaser', seed: 'test', mapSeed: D.dailySeed, dayNum: 4, best: { name: names[0], value: window.riders[0].value } });
    const ero = D.roster('endless').slice(0, 3);
    const eriders = ero.map((x, i) => ({ rank: i + 1, name: x.name, value: 3000 + 500 * (3 - i), trace: R.simulateRider({ seed: 'te:' + x.name, mapSeed: R.botEndlessSeed(x.name, '2026-W49'), mode: 'endless', target: 3000 + 500 * (3 - i) }) }));
    const endless = await R.init({ video: 'endless-week', seed: 'test', week: '2026-W49', riders: eriders });
    for (let f = 0; f < 30; f++) R.step();
    return { podium, names, teaser, endless, endlessCard: document.getElementById('rv').textContent };
  });
  const types = a.info.shots.map(s => s.type);
  assert(a.info.duration >= 14 && a.info.duration <= 18 && types[0] === 'start' && types.includes('finish'), `daily-result plan ${JSON.stringify(a.info.shots)}`);
  assert(r.names.every(n => r.podium.toUpperCase().includes(n.toUpperCase())) && /outski\.ch/.test(r.podium), `podium card ${r.podium}`);
  assert(a.info.facts.winner === r.names[0] && a.info.facts.podium.length === 3, `facts ${JSON.stringify(a.info.facts)}`);
  assert(r.teaser.duration === 12 && r.teaser.shots.every(s => s.type === 'drone'), `teaser plan ${JSON.stringify(r.teaser)}`);
  assert(r.endless.duration === 18 && r.endless.shots.length === 3 && /#3/.test(r.endlessCard), `endless plan ${JSON.stringify(r.endless.shots)} ${r.endlessCard}`);
  return `daily ${a.info.duration} s (${types.join(' ')}), highlights: ${a.info.facts.highlights.join(', ') || '–'}; same frames on two page loads (${a.out.join(' ')})`;
});

await test('no JavaScript errors', async () => { assert(pageErrors.length === 0, pageErrors.join('\n')); });

await browser.close();
server.close();
console.log(failed ? `\n${failed} test(s) failed` : '\nall tests passed');
process.exit(failed ? 1 : 0);
