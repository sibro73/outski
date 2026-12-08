// ---------- bot riders: the made-up riders of the leaderboard (mocks.js) ride the real mountain for the videos ----------
// simulateRider(engine, {seed, mapSeed, mode, target}) drives the game's own physics (engine = main.js simEngine) and
// returns a trace in the format of trace.js, so the videos can show real riders and bots the same way.
// - Same seed (date + rider name) = same ride: every decision comes from seeded RNGs and the physics is deterministic.
// - The bot follows one of the two safe lanes with a little wobble, switches lanes where they run side by side,
//   sometimes takes a kicker next to its lane, hops on rollers and cliffs, and does a 360 or a flip when the flight is
//   long enough.
// - No crashes: when one happens, the ride is ridden again exactly the same up to ~3 s before it (same RNG, same
//   physics), and from there with fresh decisions; at the same spot again it goes back further and rides plainer.
// - Daily: it must finish at its leaderboard time. The day's speed limit is scaled until the run lands
//   within 0.3 s of it (up to 6 passes), then the trace is stretched by that last bit so it ends exactly on time.
// - Endless: on its own map (seed from name + week) until its points are reached, then the avalanche gets it.
import { clamp, rngFor } from './util.js';
import { ICE, height, laneHalf, laneX, launchSec } from './world.js';
import { packTrace, unpackTrace } from './trace.js';

const PASSES = 6, TOLERANCE_S = 0.3, MAX_TRIES = 24, MAX_STEPS = 60 * 60 * 40; // 40 min of riding at most
const BACK_STEPS = 180; // 3 s
const TWO_PI = Math.PI * 2;

// endless map of a bot: from its name and the week, in the game's 'endless-<number>' form
const botEndlessSeed = (name, week) => 'endless-' + Math.floor(rngFor(`bot-map:${week}:${name}`)() * 1e9);

// seconds until a flight lands on the snow (ignores roofs and rocks, which are off the lanes)
function airTime(st, G) {
  const vx = st.v * Math.sin(st.md), vd = st.v * Math.cos(st.md);
  for (let t = 0.02; t < 4; t += 0.02) {
    if (st.yA + st.vyA * t - G * t * t / 2 <= height(st.x + vx * t, st.d + vd * t)) return t;
  }
  return 4;
}

// the controller: (st) => input for the next physics step. branches = [{from: step, key, plain}], sorted by from: from
// that step on, decisions come from the RNG of that branch (so a ride is the same as before up to its last branch).
function makeBot(engine, seed, branches = [{ from: 0, key: 'a', plain: false }]) {
  const rngs = branches.map(b => rngFor(`bot:${seed}:${b.key}`));
  let bi = 0;
  const r = () => rngs[bi]();
  const base = rngFor(`bot:${seed}:style`); // the rider's look on the slope stays the same in every branch
  const wobble = 0.2 + base() * 0.3, ph0 = base() * TWO_PI, ph1 = base() * TWO_PI, lane0 = base() < 0.5 ? 0 : 1, flair = base();
  let lane = lane0, crossing = false, kicker = null, trick = null, flight = false, hopSeg = -1;
  const seenRamps = new Set();
  const bot = st => {
    while (bi + 1 < branches.length && st.n >= branches[bi + 1].from) bi++;
    const plain = branches[bi].plain, d = st.d, hl = laneHalf(d), ice = st.surf === ICE;
    // lanes meet: maybe change to the other one (decided once per meeting), only where they run side by side (where
    // they cross at an angle the turn onto the other one is too sharp) and not on ice, where you drift
    const gap = Math.abs(laneX(0, d) - laneX(1, d));
    const parallel = Math.abs((laneX(0, d + 15) - laneX(0, d)) - (laneX(1, d + 15) - laneX(1, d))) < 1.5;
    if (gap < hl * 0.6) { if (!crossing) { crossing = true; if (r() < 0.5 && !ice && parallel) lane = 1 - lane; } } else if (gap > hl * 1.5) crossing = false;
    // a kicker close to the lane, 30-55 m ahead: maybe go for it
    if (!plain && !kicker && !st.air) {
      for (const c of engine.near()) for (const k of c.ramps) {
        if (seenRamps.has(k) || k.d - d < 30 || k.d - d > 55) continue;
        seenRamps.add(k);
        if (Math.abs(k.x - laneX(lane, k.d)) < 8 && r() < 0.3 + 0.3 * flair) kicker = k;
      }
    }
    if (kicker && !st.air && d > kicker.d + kicker.land * 0.7) kicker = null; // landed and rolled out: back to the lane
    // where to steer: the lane (with a slow wobble inside it) or the kicker. Rollers and cliffs throw you into the air
    // for up to ~1 s without steering: there, aim at where you will land.
    const flying = launchSec(d) || launchSec(d + st.v * 0.7);
    const look = 6 + st.v * (flying ? 0.9 : ice ? 0.7 : 0.4);
    let tx = laneX(lane, d + look) + (plain ? 0.3 : 1) * wobble * hl * (0.6 * Math.sin((d + look) * 0.021 + ph0) + 0.4 * Math.sin((d + look) * 0.047 + ph1));
    if (kicker) tx = d < kicker.d + kicker.len / 2 ? kicker.x : st.x + Math.sin(st.th) * look * 0.3; // after the lip: straight on
    // on ice the direction you move (md) lags behind the skis (th): aim the skis past the wanted direction so md gets there
    const want = Math.atan2(tx - st.x, look), aim = ice ? st.md + 2 * (want - st.md) : want;
    let steer = clamp((aim - st.th) * 4, -1, 1), jump = false, flip = 0;

    if (st.air) {
      if (!flight) { // a new flight: decide the trick once
        flight = true; trick = null;
        if (kicker && Math.abs(st.d - kicker.d - kicker.len / 2) < 3) bot.kickers++;
        if (st.rampAir && !plain) {
          const t = airTime(st, engine.G), u = r();
          if (t > 1.2 && u < 0.35) trick = { kind: 'front' };
          else if (t > 1.2 && u < 0.6) trick = { kind: 'back' };
          else if (t > 1.05 && u < 0.9) trick = { kind: 'spin', dir: r() < 0.5 ? -1 : 1 };
        }
      }
      // on trick flights left/right spins (off hills only after letting go once), so only steer on plain flights
      if (st.rampAir) steer = 0;
      if (trick && st.airT > 0.05) {
        if (trick.kind === 'spin' && Math.abs(st.spin) < TWO_PI - 0.12) steer = trick.dir;
        if (trick.kind === 'front' && st.flip < TWO_PI - 0.1) flip = 1;
        if (trick.kind === 'back' && st.flip > -(TWO_PI - 0.1)) { flip = -1; steer = 0; }
      }
    } else {
      flight = false;
      // hops: often on rollers and cliffs (trick time), now and then anywhere on the lane; never on the way to a kicker
      const seg = Math.floor(d / 25);
      if (seg !== hopSeg && !kicker && st.stun <= 0) {
        hopSeg = seg;
        if (r() < (launchSec(d) ? 0.45 : 0.06) && !plain) jump = true;
      }
    }
    return { steer, jump, flip };
  };
  bot.kickers = 0;
  return bot;
}

// one ride with the given branches; returns { ok, crashStep, … }
function ride(engine, seed, mode, mapSeed, branches, speed, target) {
  engine.start(mapSeed, mode === 'daily', speed);
  const st = engine.st, bot = makeBot(engine, seed, branches);
  const score = () => Math.floor(st.maxD) + st.bonus;
  for (let n = 0; n < MAX_STEPS && engine.phase === 'play'; n++) {
    if (n % 30 === 0) engine.ensure();
    if (mode === 'endless' && score() >= target) { engine.end('lawine'); break; }
    engine.step(bot(st));
    if ((st.crashN || 0) > 0) break; // a crash (also a bad landing): no need to ride on
  }
  const bad = st.tr.ev.find(e => e[1] === 'crash' || (e[1] === 'end' && e[2] !== 'finish' && e[2] !== 'lawine'));
  const ok = !bad && (mode === 'daily' ? st.finished : score() >= target);
  return { ok, crashStep: bad ? Math.round(bad[0] * 60 / 1000) : st.n, why: bad ? `${bad[1]} ${bad[2]} at ${Math.round(st.d)} m` : ok ? '' : 'did not get there',
    tr: st.tr, ms: st.finishMs, score: score(), kickers: bot.kickers, tricks: st.tr.ev.filter(e => e[1] === 'award').map(e => e[2]) };
}

// ride until there is a ride without a crash: back up before every crash and decide anew from there
function rideClean(engine, seed, mode, mapSeed, speed, target, log) {
  let branches = [{ from: 0, key: 'a', plain: false }], lastCrash = -1, repeats = 0;
  for (let k = 0; k < MAX_TRIES; k++) {
    const res = ride(engine, seed, mode, mapSeed, branches, speed, target);
    log.push({ speed: +speed.toFixed(4), branches: branches.length, ok: res.ok, s: mode === 'daily' ? res.ms / 1000 : res.score, why: res.why || undefined });
    if (res.ok) return { ...res, tries: k + 1 };
    // the same spot again (within 2 s): go back further and ride plainer
    repeats = Math.abs(res.crashStep - lastCrash) < 120 ? repeats + 1 : 0; lastCrash = res.crashStep;
    const from = Math.max(0, res.crashStep - BACK_STEPS * (1 + repeats));
    branches = [...branches.filter(b => b.from < from), { from, key: `b${k}`, plain: repeats >= 2 }];
  }
  return null;
}

// stretch a daily trace from its simulated time to exactly the target time
function retime(t, simS, targetS) {
  const k = simS / targetS, n = Math.floor(targetS * t.hz), last = t.n - 1;
  const s = t.s.map(ch => Array.from({ length: n }, (_, j) => {
    const u = clamp((j + 1) * k - 1, 0, last), i = Math.min(Math.floor(u), Math.max(0, last - 1)), f = u - i;
    return last < 1 ? ch[0] : ch[i] + (ch[i + 1] - ch[i]) * f;
  }));
  const ev = t.ev.map(e => [Math.round(e[0] / k), ...e.slice(1)]);
  return { ...t, n, s, ev };
}

function simulateRider(engine, { seed, mapSeed, mode = 'daily', target }) {
  const t0 = performance.now(), log = [];
  let best = null, speed = 1;
  try {
    for (let p = 0; p < (mode === 'daily' ? PASSES : 1); p++) {
      const res = rideClean(engine, seed, mode, mapSeed, speed, target, log);
      if (!res) break;
      const err = mode === 'daily' ? Math.abs(res.ms / 1000 - target) : 0;
      if (!best || err < best.err) best = { res, speed, err };
      if (err <= TOLERANCE_S) break;
      speed = clamp(speed * (res.ms / 1000) / target, 0.75, 1.35);
    }
  } finally {
    engine.stop();
  }
  if (!best) throw new Error(`bot ${seed} could not ride without a crash: ${JSON.stringify(log.slice(-6))}`);
  let trace = unpackTrace(packTrace(best.res.tr, { seed: mapSeed, mode }));
  if (mode === 'daily') trace = retime(trace, best.res.ms / 1000, target);
  return { ...trace, bot: true, ms: mode === 'daily' ? Math.round(target * 1000) : undefined, score: mode === 'endless' ? best.res.score : undefined,
    info: { speed: +best.speed.toFixed(4), simS: mode === 'daily' ? best.res.ms / 1000 : undefined, tricks: best.res.tricks, kickers: best.res.kickers,
      rides: log.length, ms: Math.round(performance.now() - t0), log } };
}

// a ride that ends in a real crash between minD and maxD metres (the multiplayer videos: "falls seen by all"): rides
// with fresh decisions and a little more speed until one crashes there; null when none does
function simulateCrash(engine, { seed, mapSeed, minD = 200, maxD = 700, speed = 1.08 }) {
  try {
    for (let k = 0; k < 16; k++) {
      const res = ride(engine, `${seed}:crash${k}`, 'daily', mapSeed, [{ from: 0, key: 'a', plain: false }], speed + 0.02 * (k % 4), 0);
      const d = engine.st.d;
      // a hit (crash Tree …) or a fatal end (end crash); not the crevasse or the avalanche: the body must stay in sight
      if (!res.ok && /^(crash|end crash)/.test(res.why) && d >= minD && d <= maxD) {
        const trace = unpackTrace(packTrace(res.tr, { seed: mapSeed, mode: 'daily' }));
        return { ...trace, bot: true, crash: { d: Math.round(d), label: res.why.replace(/ at \d+ m$/, '').replace(/^(end )?crash ?/, '') || 'Crash' } };
      }
    }
    return null;
  } finally {
    engine.stop();
  }
}

export { simulateRider, simulateCrash, botEndlessSeed, makeBot };
