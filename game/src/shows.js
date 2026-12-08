// ---------- the video shows (since 2026-12-08): new camera moves and the multiplayer videos ----------
// replay.js is the player (frame clock, riders, overlays); each show here plans its shots, places its riders and draws its
// cards. The first videos (daily-result, daily-teaser, endless-week) still live in replay.js and can still be rendered
// by hand, but the morning run uses these:
//   race-recap      yesterday's board: top-down over the pack, side dolly, bullet-time orbit, ground cam at the finish
//   mountain-pov    today's mountain from the helmet (POV), crane in, orbit on the biggest air, the challenge
//   room-race       multiplayer: a race room of 6, countdown, live standings, one rider crashes (everyone sees it)
//   room-duel       multiplayer: 1 v 1 split screen with the live gap in the middle
//   room-photo      multiplayer: 4 riders, the last seconds, a photo finish frozen on the line
//   endless-tricks  the week's endless top 3, each trick in bullet time
// The multiplayer videos are staged with bot riders on today's mountain (rooms are live and not recorded); the names
// are the made-up riders of mocks.js, never real players.
//
// New camera shots (shotCamera below): topdown, side, orbit, pov, crane, gate, ground, split (two views, one above the other).
import * as THREE from 'three';
import { clamp, ease, fmt, fmtTime, lerp, mulberry32, xmur3 } from './util.js';
import { FIN, height, laneHalf, laneX, makeWorld, piecesIn, setWorld, world } from './world.js';
import { poseAt, timeAtD } from './replay.js';

const TWO_PI = Math.PI * 2;
const endTime = tr => tr.n / tr.hz;
const V3 = (x, d, up) => new THREE.Vector3(x, height(x, d) + up, -d);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const gapText = s => (s < 0.995 ? s.toFixed(s < 0.01 ? 3 : 2) : s.toFixed(s < 9.95 ? 1 : 0)) + ' s';
const gapFact = s => s.toFixed(s < 0.01 ? 3 : 2) + ' s'; // 0.004 s, not 0.00 s

// ---------- poses: the trace, a start gate, the run-out after the finish, the fall after a crash ----------
// direction of travel at t (from the positions, not the skis: they spin in tricks)
function headingAt(tr, t) {
  const a = poseAt(tr, t - 0.25), b = poseAt(tr, t + 0.05);
  return Math.atan2(b.x - a.x, Math.max(0.3, b.d - a.d));
}
/** pose of a rider at replay time t, with what the trace does not have */
function pose(rd, t) {
  const tr = rd.trace, P = poseAt(tr, t);
  // the start gate: everyone side by side, onto their own line in the first seconds
  if (rd.gate) P.x += rd.gate * (1 - ease(clamp(t / 2.6, 0, 1)));
  if (!P.done) return P;
  if (rd.fall) return fallPose(rd, P.over);
  // over the line: carry on along the last heading and slow down (instead of stopping dead on the line)
  const k = 1.3, s = rd.out.v * (1 - Math.exp(-k * P.over)) / k;
  return { ...P, x: P.x + Math.sin(rd.out.hd) * s, d: P.d + Math.cos(rd.out.hd) * s, h: 0, pitch: 0, roll: 0 };
}
function runOut(rd) {
  const tr = rd.trace, j = tr.n - 1, i = Math.max(0, j - 3), dt = (j - i) / tr.hz || 1;
  const vx = (tr.s[0][j] - tr.s[0][i]) / dt, vd = (tr.s[1][j] - tr.s[1][i]) / dt;
  rd.out = { v: Math.min(30, Math.hypot(vx, vd)), hd: Math.atan2(vx, Math.max(0.3, vd)) };
}
// the fall like the game's (main.js startFall/updateFall): thrown up and sideways, tumbling, then sliding to a stop
// face down. Worked out once at 60 Hz; fallPose reads it.
function makeFall(rd) {
  const tr = rd.trace, j = tr.n - 1, rnd = mulberry32(xmur3('fall:' + rd.name)());
  const v0 = rd.out.v, md = rd.out.hd, side = tr.s[0][j] > 0 ? -1 : 1;
  const f = { x: tr.s[0][j], d: tr.s[1][j], y: Math.max(0, tr.s[2][j]), vx: side * (2.5 + v0 * 0.12) + Math.sin(md) * v0 * 0.2, vd: Math.cos(md) * v0 * 0.35,
    vy: 6 + v0 * 0.1, rx: 0, rz: 0, wx: -(7 + rnd() * 4), wz: side * (3 + rnd() * 3), landed: false, after: 0 };
  const yaw = -tr.s[3][j], out = [], h = 1 / 60;
  let landAt = null;
  for (let k = 0; k < 60 * 7; k++) {
    const ts = f.landed ? Math.min(1, 0.6 + f.after * 3) : 0.6, s = h * ts;
    f.vy -= 13.7 * s; f.x += f.vx * s; f.d += f.vd * s; f.y += f.vy * s;
    if (!f.landed) { f.rx += f.wx * s; f.rz += f.wz * s; }
    if (f.y <= 0 && f.vy < 0) { if (!f.landed) { f.landed = true; landAt = k * h; } f.y = 0; f.vy = 0; }
    if (f.landed) {
      f.after += h; const a = 1 - Math.exp(-s * 6);
      f.vx *= Math.exp(-s * 2.5); f.vd *= Math.exp(-s * 2.5);
      const near = (cur, tg) => tg + TWO_PI * Math.round((cur - tg) / TWO_PI);
      f.rx = lerp(f.rx, near(f.rx, -Math.PI / 2), a); f.rz = lerp(f.rz, near(f.rz, 0), a);
    }
    out.push([f.x, f.d, f.y, f.rx, f.rz, f.landed ? Math.min(1, f.after * 4) : 0, Math.hypot(f.vx, f.vd)]);
  }
  rd.fall = { samples: out, yaw, landAt };
}
function fallPose(rd, t) {
  const F = rd.fall, q = F.samples[clamp(Math.floor(t * 60), 0, F.samples.length - 1)];
  return { x: q[0], d: q[1], h: q[2], yaw: -F.yaw, pitch: 0, roll: 0, done: true, fall: { rx: q[3], rz: q[4], lie: q[5], v: q[6], landed: F.landAt !== null && t >= F.landAt } };
}

// ---------- room riders: shop outfits, coloured name tags ----------
const ROOM_SIZE = 8;
function roomLooks(env, riders, seed) {
  const items = slot => env.shop.items.filter(i => i.slot === slot);
  const rnd = mulberry32(xmur3('looks:' + seed)());
  const jackets = items('jacket').slice().sort(() => rnd() - 0.5); // every rider their own jacket colour
  riders.forEach((rd, i) => {
    const pick = slot => { const l = items(slot); return l[Math.floor(rnd() * l.length)].id; };
    const u = rnd(), ride = u < 0.62 ? 'ride-ski' : u < 0.9 ? 'ride-snowboard' : 'ride-sled';
    const jacket = jackets[i % jackets.length];
    rd.look = { ride, jacket: jacket.id, pants: pick('pants'), helmet: pick('helmet'), skis: pick('skis'), trail: 'trail-snow' };
    rd.color = jacket.color;
  });
}
function roomTag(name, color) {
  const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 512; c.height = 112;
  g.font = "800 58px 'Barlow Condensed', Arial, sans-serif";
  const label = name.toUpperCase(), w = Math.min(500, g.measureText(label).width + 74);
  g.fillStyle = 'rgba(16,32,47,.84)'; g.beginPath(); g.roundRect((512 - w) / 2, 12, w, 82, 16); g.fill();
  g.fillStyle = color; g.beginPath(); g.arc((512 - w) / 2 + 30, 53, 13, 0, TWO_PI); g.fill();
  g.fillStyle = '#fff'; g.textAlign = 'left'; g.fillText(label, (512 - w) / 2 + 54, 74, w - 70);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(1.9, 0.42, 1); s.position.set(0, 2.3, 0); s.renderOrder = 10; s.userData.base = [1.9, 0.42];
  return s;
}
function roomModels(env, R) {
  R.view = R.riders.map((rd, idx) => {
    const g = env.makeRiderModel(rd.look), tag = roomTag(rd.name, rd.color);
    g.add(tag); g.visible = true; env.scene.add(g);
    return { rd, idx, model: { group: g, body: g.children[0], tuck: 0, lean: 0, yawPrev: null, tag } };
  });
  R.models = R.view.map(v => v.model);
}

// ---------- moments ----------
// the biggest air of a rider between t0 and t1 near a lane (off the lanes the cameras end up in the forest): peak time
function biggestAir(rd, t0, t1) {
  const tr = rd.trace;
  let best = null;
  for (let j = Math.max(0, Math.floor(t0 * tr.hz)); j < Math.min(tr.n, t1 * tr.hz); j++) {
    const h = tr.s[2][j], x = tr.s[0][j], d = tr.s[1][j];
    if (h < 1.2 || ![0, 1].some(l => Math.abs(x - laneX(l, d)) < laneHalf(d) + 2)) continue;
    if (!best || h > best.h) best = { h, t: (j + 1) / tr.hz };
  }
  if (!best) return null;
  const trick = tr.ev.find(e => e[1] === 'award' && e[0] / 1000 > best.t && e[0] / 1000 < best.t + 2.5 && /flip|Roll|°|Big Air/.test(e[2]));
  return { ...best, trick: trick ? trick[2] : null };
}
// the trick with the most points near a lane, else its biggest air (like the first endless video)
function bestTrick(rd) {
  const tr = rd.trace, onLane = e => { const P = poseAt(tr, e[0] / 1000); return [0, 1].some(l => Math.abs(P.x - laneX(l, P.d)) < laneHalf(P.d) + 1.5); };
  const aw = tr.ev.filter(e => e[1] === 'award' && onLane(e));
  const best = aw.find(e => /flip|Roll|°/.test(e[2]) && /Double|Triple|\+/.test(e[2])) || aw.find(e => /flip|Roll|°/.test(e[2])) || aw.find(e => e[2] === 'Big Air') || aw[0];
  if (best) return { t: best[0] / 1000, label: best[2] };
  const air = biggestAir(rd, 2, endTime(tr) - 2);
  return air ? { t: air.t + 0.5, label: 'Big Air' } : { t: Math.min(endTime(tr) - 3, 30), label: '' };
}
const trickPeak = (rd, tb) => { const a = biggestAir(rd, tb - 2.6, tb + 0.1); return a ? a.t : tb - 0.5; };
// gap at the finish (or how far behind) of b to a, seconds
const finishGap = (a, b) => (b.value - a.value) / 1000;

// ---------- camera shots ----------
// Returns {pos, look, fov, smooth?} like replay.js's shots, or {views: [...]} for a split screen.
function shotCamera(sh, R, rt, u, env) {
  const P = sh.target != null ? pose(R.riders[sh.target], rt) : null;
  switch (sh.type) {
    case 'topdown': { // high above and a little behind the pack, looking steeply down, slowly sinking; higher when they spread
      const c = centreOf(R, sh.targets, rt), alt = Math.max((sh.alt || 22) * (1 - 0.15 * ease(u)), (c.w + 6) / 0.55, (c.l + 8) / 1.1);
      return { pos: new THREE.Vector3(c.x, height(c.x, c.d) + alt, -(c.d - alt * 0.45)), look: V3(c.x, c.d + 4, 0), fov: 55 };
    }
    case 'side': { // a dolly beside the rider(s), long lens; higher and closer where trees or banks are in the way
      if (sh.fallback) return shotCamera({ ...sh, type: sh.targets ? 'pack' : 'chase2' }, R, rt, u, env);
      const c = sh.targets ? centreOf(R, sh.targets, rt) : P, hd = sh.hd;
      const rx = Math.cos(hd), rdd = -Math.sin(hd), fx = Math.sin(hd), fd = Math.cos(hd);
      let dist = (sh.dist || 7.5) + (sh.targets ? spread(R, sh.targets, rt) * 0.8 : 0), up = sh.up || 1.5;
      let cx = c.x + rx * sh.side * dist + fx * 1.5, cd = c.d + rdd * sh.side * dist + fd * 1.5;
      if (!env.clearAt(cx, cd, 2.5) || !env.clearAt((cx + c.x) / 2, (cd + c.d) / 2, 2)) { // trees: up over them, nearer
        dist *= 0.6; up = Math.max(up, 11); cx = c.x + rx * sh.side * dist; cd = c.d + rdd * sh.side * dist;
      }
      return { pos: new THREE.Vector3(cx, sightHeight(cx, cd, c.x, c.d) + up + (c.h || 0) * 0.6, -cd),
        look: new THREE.Vector3(c.x + fx * 2.5, height(c.x, c.d) + (c.h || 0) + 0.9, -(c.d + fd * 2.5)), fov: sh.targets ? 46 : 40, smooth: 8 };
    }
    case 'orbit': { // bullet time: round the rider in the air, from the side to the front
      const a = sh.hd - Math.PI / 2 * sh.dir + Math.PI * sh.dir * (0.15 + 0.85 * ease(u)), r = 5.2;
      const gy = height(P.x, P.d) + P.h + 0.9, cx = P.x + Math.sin(a) * r, cd = P.d + Math.cos(a) * r;
      return { pos: new THREE.Vector3(cx, Math.max(gy + 0.6, height(cx, cd) + 0.8), -cd), look: new THREE.Vector3(P.x, gy, -P.d), fov: 50 };
    }
    case 'pov': { // the helmet camera: eye height, looking down the line, a little bob
      const hd = headingAt(R.riders[sh.target].trace, rt), fx = Math.sin(hd), fd = Math.cos(hd), y = height(P.x, P.d) + P.h + 1.55;
      const ax = P.x + fx * 16, ad = P.d + fd * 16;
      return { pos: new THREE.Vector3(P.x - fx * 0.15, y + 0.035 * Math.sin(rt * 19), -(P.d - fd * 0.15)),
        look: new THREE.Vector3(ax, Math.min(y - 1.2, height(ax, ad) + 0.8 + P.h * 0.5), -ad), fov: 84, smooth: 14 };
    }
    case 'crane': { // high over the start looking down the mountain, sinking in behind the rider
      const k = ease(u), hd = 0;
      const from = { pos: V3(P.x + 6, P.d - 26, 30), look: V3(P.x, P.d + 70, 0) }, to = { pos: V3(P.x, P.d - 5, 2.3), look: V3(P.x + Math.sin(hd) * 8, P.d + 8, 1) };
      return { pos: from.pos.clone().lerp(to.pos, k), look: from.look.clone().lerp(to.look, k), fov: lerp(62, 70, k) };
    }
    case 'gate': { // below the start gate, looking up at the riders lined up
      return { pos: V3(0.4, 19 - 3 * u, 3.6), look: V3(0, -1, 1.0), fov: 44 };
    }
    case 'ground': { // the finish line from the side at snow level, long lens: the photo finish camera
      const { x, side } = groundSpot(sh.x);
      return { pos: new THREE.Vector3(x, height(x, FIN + 0.8) + 0.5, -(FIN + 0.8)), look: new THREE.Vector3(sh.x, height(sh.x, FIN) + 0.95, -FIN), fov: 30, side };
    }
    case 'chase2': { // behind the rider on their own line (free: they just rode it), a little high
      const rd = R.riders[sh.target], hd = headingAt(rd.trace, rt), B = backOnLine(rd, rt, sh.back || 5.5), up = sh.up || 2.3;
      return { pos: new THREE.Vector3(B.x, Math.max(height(B.x, B.d) + up, height(P.x, P.d) + P.h + 1.4), -B.d),
        look: new THREE.Vector3(P.x + Math.sin(hd) * 9, height(P.x, P.d) + P.h + 0.9, -(P.d + Math.cos(hd) * 9)), fov: up > 4 ? 56 : 64, smooth: 7 };
    }
    case 'pack': { // behind the last of the group on its line, high enough to see them all
      const ids = sh.targets, ps = ids.map(i => ({ i, P: pose(R.riders[i], rt) })), last = ps.reduce((a, b) => (b.P.d < a.P.d ? b : a)), lead = ps.reduce((a, b) => (b.P.d > a.P.d ? b : a));
      const B = backOnLine(R.riders[last.i], rt, 7), L = lead.P;
      return { pos: new THREE.Vector3(B.x, height(B.x, B.d) + 4.5, -B.d), look: new THREE.Vector3((L.x + last.P.x) / 2, height(L.x, L.d) + 0.5, -(L.d + 6)), fov: 60, smooth: 6 };
    }
    case 'spot': { // a fixed camera beside the rider's line a little before where it happens, panning after them
      const c = sh.at;
      return { pos: new THREE.Vector3(c.x, height(c.x, c.d) + 4, -c.d), look: new THREE.Vector3(P.x, height(P.x, P.d) + P.h + 0.6, -P.d), fov: 50, smooth: 10 };
    }
    case 'finish': { // just past the line, low and to the side, looking back up at them coming in
      const { x } = groundSpot(sh.x, [6, 8, 4]);
      return { pos: new THREE.Vector3(x, height(x, FIN + 7) + 1.3, -(FIN + 7)), look: new THREE.Vector3(sh.x, height(sh.x, FIN - 4) + 1.1, -(FIN - 4)), fov: 42 };
    }
    case 'split': return { views: sh.views.map(v => ({ ...v, cam: shotCamera({ ...v, start: sh.start, dur: sh.dur }, R, rt, u, env) })) };
  }
  return null;
}
// the finish posts (chunks.js addFinish): the camera stands where none is between it and the riders
const POSTS = [-25.5, -6.5, 6.5, 25.5];
function groundSpot(x0, dists = [9, 7, 11, 5]) {
  let best = null;
  for (const dist of dists) for (const side of [1, -1]) {
    const x = x0 + side * dist;
    if (POSTS.some(p => p > Math.min(x, x0) - 0.6 && p < Math.max(x, x0) + 0.6)) continue;
    const behind = Math.min(40, ...POSTS.filter(p => (p - x0) * side < 0).map(p => Math.abs(p - x0))); // the post seen behind them
    if (!best || behind > best.behind + 0.5) best = { x, side, behind };
  }
  return best || { x: x0 + 9, side: 1 };
}
// the highest snow on the line between camera and rider (banks beside the piste would block the view)
function sightHeight(cx, cd, x, d) {
  let h = -Infinity;
  for (let k = 0; k <= 4; k++) h = Math.max(h, height(lerp(cx, x, k / 4), lerp(cd, d, k / 4)));
  return h;
}
// a point on a rider's line m metres before where they are at t
function backOnLine(rd, t, m) {
  const P = pose(rd, t);
  for (let b = 0.05; b < 2; b += 0.05) { const Q = pose(rd, t - b); if (Math.hypot(P.x - Q.x, P.d - Q.d) >= m) return Q; }
  return { ...P, d: P.d - m }; // standing at the start, or slow: straight back up the slope
}
// the riders around the one with most others within 10 m (the camera follows that group, not the gap between lanes)
function densest(R, rt, ids = R.riders.map((_, i) => i)) {
  const ps = ids.map(i => ({ i, P: pose(R.riders[i], rt) })).filter(q => !q.P.done);
  if (!ps.length) return ids;
  let best = [];
  for (const a of ps) { const g = ps.filter(b => Math.abs(b.P.x - a.P.x) < 10 && Math.abs(b.P.d - a.P.d) < 25).map(b => b.i); if (g.length > best.length || (g.length === best.length && g.includes(0))) best = g; }
  return best;
}
const spread = (R, ids, rt) => { const ps = ids.map(i => pose(R.riders[i], rt)); return Math.max(...ps.map(p => p.d)) - Math.min(...ps.map(p => p.d)); };
function centreOf(R, targets, rt) {
  const list = (targets || R.riders.map((_, i) => i)).map(i => ({ rd: R.riders[i], P: pose(R.riders[i], rt) }));
  const live = list.filter(q => !q.P.done || q.P.over < 1.5), use = live.length ? live : list;
  const x = use.reduce((s, q) => s + q.P.x, 0) / use.length, d = use.reduce((s, q) => s + q.P.d, 0) / use.length;
  const xs = use.map(q => q.P.x), ds = use.map(q => q.P.d);
  return { x, d, h: 0, w: Math.max(...xs) - Math.min(...xs), l: Math.max(...ds) - Math.min(...ds) };
}
// which side a dolly goes: the one with fewer trees along the way (chunks near the shot must be loaded)
function pickSide(sh, R, env) {
  const rt0 = sh.rt0, rt1 = sh.rt0 + sh.dur * (sh.rate || 1);
  let best = 1, bestN = -1;
  for (const s of [1, -1]) {
    let n = 0;
    for (let k = 0; k <= 6; k++) {
      const t = lerp(rt0, rt1, k / 6), c = sh.targets ? centreOf(R, sh.targets, t) : pose(R.riders[sh.target], t);
      if (env.clearAt(c.x + Math.cos(sh.hd) * s * (sh.dist || 7.5), c.d - Math.sin(sh.hd) * s * (sh.dist || 7.5), 2.5)) n++;
    }
    if (n > bestN) { bestN = n; best = s; }
  }
  if (bestN < 7) sh.fallback = true; // forest on both sides: the camera goes behind them instead
  return best;
}

// ---------- overlays ----------
const CSS = `
#rv .count{font:italic 800 calc(300*var(--u))/1 'Barlow Condensed',sans-serif;text-align:center;text-shadow:0 calc(8*var(--u)) calc(40*var(--u)) rgba(5,12,24,.6);animation:rvPop .5s ease-out both}
#rv .count.go{color:#ffd24a}
@keyframes rvPop{from{opacity:0;transform:scale(1.6)}}
#rv .tagline{display:inline-block;align-self:center;background:rgba(16,32,47,.84);border-radius:calc(40*var(--u));padding:calc(12*var(--u)) calc(30*var(--u));font:800 calc(40*var(--u))/1 'Barlow Condensed',sans-serif;letter-spacing:.14em;text-transform:uppercase}
#rv .tagline b{color:#ffd24a}
#rv .stand{align-self:flex-start;background:rgba(16,32,47,.78);border-radius:calc(22*var(--u));padding:calc(16*var(--u)) calc(24*var(--u));min-width:calc(330*var(--u))}
#rv .srow{display:grid;grid-template-columns:calc(40*var(--u)) calc(20*var(--u)) 1fr auto;gap:calc(12*var(--u));align-items:center;font:800 calc(46*var(--u))/1.3 'Barlow Condensed',sans-serif;text-transform:uppercase}
#rv .srow .dot,#rv .row .dot{width:calc(18*var(--u));height:calc(18*var(--u));border-radius:50%}
#rv .srow .nm{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;max-width:calc(300*var(--u))}
#rv .srow.out{opacity:.55}#rv .srow .st{color:#ff5a5f;font-size:.8em}
#rv .toast{align-self:center;background:#ff5a5f;border-radius:calc(20*var(--u));padding:calc(14*var(--u)) calc(30*var(--u));font:italic 800 calc(64*var(--u))/1 'Barlow Condensed',sans-serif;text-transform:uppercase;box-shadow:0 calc(10*var(--u)) calc(40*var(--u)) rgba(5,12,24,.4);animation:rvPop .4s ease-out both}
#rv .rrow{display:grid;grid-template-columns:calc(56*var(--u)) calc(22*var(--u)) 1fr auto;gap:calc(16*var(--u));align-items:center;font:800 calc(54*var(--u))/1.25 'Barlow Condensed',sans-serif}
#rv .rrow .nm{text-transform:uppercase;letter-spacing:.04em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#rv .rrow .vl{font-variant-numeric:tabular-nums}#rv .rrow.dnf .vl{color:#ff5a5f}
#rv .rrow .dot{width:calc(22*var(--u));height:calc(22*var(--u));border-radius:50%}
#rv .free{position:absolute;inset:0}
#rv .divider{position:absolute;left:0;right:0;top:calc(50% - 3*var(--u));height:calc(6*var(--u));background:#10202f}
#rv .gapchip{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);background:#10202f;border:calc(4*var(--u)) solid #ffd24a;border-radius:calc(40*var(--u));padding:calc(10*var(--u)) calc(28*var(--u));font:italic 800 calc(52*var(--u))/1 'Barlow Condensed',sans-serif;white-space:nowrap}
#rv .who2{position:absolute;left:calc(60*var(--u));display:flex;align-items:center;gap:calc(14*var(--u));background:rgba(16,32,47,.84);border-radius:calc(30*var(--u));padding:calc(10*var(--u)) calc(24*var(--u));font:800 calc(44*var(--u))/1 'Barlow Condensed',sans-serif;text-transform:uppercase;letter-spacing:.06em}
#rv .who2 .dot{width:calc(20*var(--u));height:calc(20*var(--u));border-radius:50%}
#rv .line{position:absolute;top:0;bottom:0;left:calc(50% - 3*var(--u));width:calc(6*var(--u));background:repeating-linear-gradient(#fff 0 calc(28*var(--u)),#ff5a5f calc(28*var(--u)) calc(56*var(--u)));opacity:.85}
#rv .photo{position:absolute;inset:0;box-shadow:inset 0 0 0 calc(14*var(--u)) #fff;animation:rvFlash .5s ease-out both}
@keyframes rvFlash{from{background:rgba(255,255,255,.9)}to{background:rgba(255,255,255,0)}}
`;
const dot = c => `<span class="dot" style="background:${esc(c)}"></span>`;
function resultsCard(R, title, cta) {
  const rows = R.riders.map((rd, i) => `<div class="rrow r${i + 1}${rd.value == null ? ' dnf' : ''}"><span class="rk">${rd.value == null ? '–' : i + 1}</span>${dot(rd.color)}<span class="nm">${esc(rd.name)}</span><span class="vl">${rd.value == null ? 'OUT' : i ? '+' + gapText(finishGap(R.riders[0], rd)) : fmtTime(rd.value)}</span></div>`).join('');
  return `<div class="card fade"><h2>${esc(title)}</h2>${rows}<div class="cta">${cta}</div></div>`;
}
// standings while racing: by distance, the finished ones by time, the crashed at the bottom
function standings(R, rt) {
  const st = R.riders.map((rd, i) => { const P = pose(rd, rt); return { rd, i, d: P.d, out: !!(rd.fall && P.done), fin: rd.value != null && rt >= rd.value / 1000 }; });
  st.sort((a, b) => (a.out - b.out) || (b.fin - a.fin) || (a.fin && b.fin ? a.rd.value - b.rd.value : b.d - a.d));
  return `<div class="stand">${st.map((s, k) => `<div class="srow${s.out ? ' out' : ''}"><span>${s.out ? '' : k + 1}</span>${dot(s.rd.color)}<span class="nm">${esc(s.rd.name)}</span><span class="st">${s.out ? 'OUT' : ''}</span></div>`).join('')}</div>`;
}
function countdown(rt) {
  if (rt < -2.1 || rt > 0.7) return null;
  const n = rt < -1.4 ? '3' : rt < -0.7 ? '2' : rt < 0 ? '1' : 'GO!';
  return { key: 'c' + n, html: `<div class="count${n === 'GO!' ? ' go' : ''}">${n}</div>` };
}

// ---------- the shows ----------
const SHOWS = {};

// yesterday's board, new cameras: top-down over the pack, side dolly, bullet time, the finish from the snow
SHOWS['race-recap'] = {
  setup(R, api) { api.loadWorld(R.mapSeed, true); for (const rd of R.riders) runOut(rd); api.buildRiders(R.riders); },
  plan(R) {
    const lead = R.riders[0], T = endTime(lead.trace), shots = [], highlights = [];
    const air = biggestAir(lead, 6, T - 5);
    let mid = T * 0.42;
    const piece = piecesIn(150, FIN - 150).find(p => p.type && Math.abs((timeAtD(lead.trace, p.a + p.len / 2) || 0) - (air ? air.t : -99)) > 5);
    if (piece) { mid = timeAtD(lead.trace, piece.a) || mid; highlights.push({ kind: 'piece', label: piece.type, t: mid }); }
    shots.push({ type: 'topdown', dur: 2.6, rt0: 0.2, rate: 1.4, hook: true, targets: densest(R, 2) });
    shots.push({ type: 'side', dur: 3, rt0: Math.max(4, mid - 1), rate: 1, target: 0, hd: headingAt(lead.trace, mid), label: piece ? piece.type : null });
    if (air) {
      highlights.push({ kind: 'air', label: air.trick || 'Big Air', t: air.t });
      shots.push({ type: 'orbit', dur: 3, rt0: air.t - 1.5 * 0.14, rate: 0.14, target: 0, hd: headingAt(lead.trace, air.t), dir: 1, label: air.trick || 'Big Air' });
    } else shots.push({ type: 'topdown', dur: 3, rt0: T * 0.65, rate: 1, targets: [0, 1, 2].filter(i => R.riders[i]), alt: 22 });
    if (R.riders[1] && finishGap(lead, R.riders[1]) < 1.5) shots.push({ type: 'pov', dur: 2.2, rt0: T - 5.2, rate: 1.1, target: 1, hide: 1, label: `${R.riders[1].name} chasing` });
    else shots.push({ type: 'side', dur: 2.2, rt0: T - 5, rate: 1.1, target: 0, hd: headingAt(lead.trace, T - 4) });
    const fx = pose(lead, T).x;
    shots.push({ type: 'finish', dur: 2.6, rt0: T - 1.2, rate: 0.5, x: fx, time: true });
    shots.push({ type: 'topdown', dur: 2.4, rt0: T + 0.3, rate: 0.6, targets: [0, 1, 2].filter(i => R.riders[i]), alt: 18, podium: true });
    return { shots, highlights };
  },
  overlay(sh, rt, R) {
    const a = R.riders[0], cta = esc(R.config.cta || 'outski.ch');
    if (sh.podium) return { key: 'podium', main: `<div class="card fade"><h2>Mountain #${esc(R.config.dayNum || '')} · Podium</h2>${R.riders.slice(0, 3).map(r => `<div class="row r${r.rank}"><span class="rk">${r.rank}</span><span class="nm">${esc(r.name)}</span><span class="vl">${fmtTime(r.value)}</span></div>`).join('')}<div class="cta">Beat it → <b>${cta}</b></div></div>` };
    if (sh.time && rt >= endTime(a.trace)) return { key: 'time', main: `<div class="time fade">${fmtTime(a.value)}</div><div class="who fade">${esc(a.name)}</div>` };
    if (sh.label && !sh.hook) return { key: 'l' + sh.label, main: `<div class="trick fade">${esc(sh.label)}</div>` };
    return null;
  },
  facts(R, world) {
    const [a, b] = R.riders;
    return { theme: world.theme.name, themeDesc: world.theme.desc, dayNum: R.config.dayNum, winner: a.name, winnerTime: fmtTime(a.value), winnerMs: a.value, second: b && b.name,
      gap: b ? gapFact(finishGap(a, b)) : null, podium: R.riders.slice(0, 3).map(r => ({ rank: r.rank, name: r.name, time: fmtTime(r.value) })), highlights: R.highlights.map(h => h.label) };
  },
};

// today's mountain from the helmet: crane in, POV, bullet time on the biggest air, the finish, the challenge
SHOWS['mountain-pov'] = {
  setup(R, api) { api.loadWorld(R.mapSeed, true); for (const rd of R.riders) runOut(rd); roomLooks(api.env, R.riders, R.config.seed); roomModels(api.env, R); for (const m of R.models) m.noTag = true; }, // the viewer is the rider: no name
  plan(R) {
    const rd = R.riders[0], T = endTime(rd.trace), shots = [], highlights = [];
    const pieces = piecesIn(120, FIN - 120).filter(p => p.type), pick = [];
    for (const p of pieces) if (pick.length < 2 && !pick.some(q => q.type === p.type)) pick.push(p);
    const air = biggestAir(rd, 5, T - 4);
    const mids = pick.map(p => ({ kind: 'piece', label: p.type, t: timeAtD(rd.trace, p.a + p.len * 0.3) })).filter(m => m.t && (!air || Math.abs(m.t - air.t) > 3));
    if (air) mids.push({ kind: 'air', label: air.trick || 'Big Air', t: air.t });
    mids.sort((a, b) => a.t - b.t);
    shots.push({ type: 'crane', dur: 2.6, rt0: -1.0, rate: 0.75, target: 0, intro: true, hook: true });
    const left = 16.4 - 2.6 - 4.4 - mids.reduce((s, m) => s + (m.kind === 'air' ? 2.8 : 2.2), 0);
    shots.push({ type: 'pov', dur: Math.max(2, left), rt0: 1.0, rate: 1.7, target: 0, hide: 0 });
    for (const m of mids) {
      highlights.push(m);
      if (m.kind === 'air') shots.push({ type: 'orbit', dur: 2.8, rt0: m.t - 1.4 * 0.14, rate: 0.14, target: 0, hd: headingAt(rd.trace, m.t), dir: -1, label: m.label });
      else shots.push({ type: 'pov', dur: 2.2, rt0: m.t - 2.2 * 1.25 * 0.7, rate: 1.25, target: 0, hide: 0, label: m.label });
    }
    const fx = pose(rd, T).x;
    shots.push({ type: 'finish', dur: 2.0, rt0: T - 1.2, rate: 0.6, x: fx });
    shots.push({ type: 'topdown', dur: 2.4, rt0: T + 0.2, rate: 0.5, targets: [0], alt: 12, challenge: true });
    return { shots, highlights };
  },
  overlay(sh, rt, R) {
    const cfg = R.config, cta = esc(cfg.cta || 'outski.ch'), w = world;
    if (sh.intro) return { key: 'intro', main: `<div class="big fade">Mountain #${esc(cfg.dayNum || '')}</div><div class="sub fade">${esc(w.theme.name)} · ${fmt(FIN)} m · first person</div>` };
    if (sh.label) return { key: 'p' + sh.label, main: `<div class="trick fade">${esc(sh.label)}</div>` };
    if (sh.challenge) {
      const b = cfg.best;
      return { key: 'challenge', main: `<div class="card fade">${b ? `<h2>Yesterday's best</h2><div class="row r1"><span class="rk">1</span><span class="nm">${esc(b.name)}</span><span class="vl">${fmtTime(b.value)}</span></div>` : ''}<div class="cta">Your run → <b>${cta}</b></div></div>` };
    }
    return null;
  },
  facts(R, world) {
    return { theme: world.theme.name, themeDesc: world.theme.desc, dayNum: R.config.dayNum, lengthM: FIN, highlights: R.highlights.map(h => h.label),
      yesterdayBest: R.config.best ? { name: R.config.best.name, time: fmtTime(R.config.best.value) } : null };
  },
};

// ---------- multiplayer ----------
function roomSetup(R, api) {
  api.loadWorld(R.mapSeed, true);
  const n = R.riders.length, rnd = mulberry32(xmur3('gate:' + R.config.seed)()), slots = R.riders.map((_, i) => i).sort(() => rnd() - 0.5);
  R.riders.forEach((rd, i) => { rd.gate = (slots[i] - (n - 1) / 2) * 2.4; runOut(rd); if (rd.value == null) makeFall(rd); });
  roomLooks(api.env, R.riders, R.config.seed);
  roomModels(api.env, R);
}
function roomFacts(R, world) {
  const fin = R.riders.filter(r => r.value != null), [a, b] = fin, out = R.riders.find(r => r.value == null);
  return { theme: world.theme.name, dayNum: R.config.dayNum, riderCount: R.riders.length, maxPlayers: ROOM_SIZE, winner: a.name, winnerTime: fmtTime(a.value), second: b ? b.name : null,
    gap: b ? gapFact(finishGap(a, b)) : null, crashed: out ? out.name : null, podium: fin.slice(0, 3).map((r, i) => ({ rank: i + 1, name: r.name, time: fmtTime(r.value) })) };
}
const roomTitle = R => `Race room · ${R.riders.length}/${ROOM_SIZE}`;
const roomCta = cta => `Race your friends → <b>${cta}</b>`;

// a room of 6 on today's mountain: the countdown, the pack, a crash everyone sees, the finish, the room's results
SHOWS['room-race'] = {
  setup: roomSetup,
  plan(R) {
    const lead = R.riders[0], T = endTime(lead.trace), shots = [], highlights = [], out = R.riders.findIndex(r => r.value == null);
    shots.push({ type: 'gate', dur: 2.7, rt0: -2.1, rate: 1, hook: true, count: true });
    shots.push({ type: 'topdown', dur: 2.6, rt0: 0.6, rate: 1.5, stand: true, targets: densest(R, 2.5) });
    const battle = { type: 'pack', dur: 2.8, rt0: T - 6.5, rate: 1, targets: [0, 1], stand: true }, mid = shots.length;
    if (out >= 0) {
      const tc = endTime(R.riders[out].trace);
      highlights.push({ kind: 'crash', label: `${R.riders[out].name} crashes`, t: tc });
      shots.push({ type: 'chase2', dur: 1.5, rt0: tc - 1.5, rate: 1, target: out, stand: true });
      // the fall from a drone just above (trees stand around crash spots: from the side they are in the way)
      shots.push({ type: 'topdown', dur: 2.3, rt0: tc - 0.2, rate: 0.5, targets: [out], alt: 11, crash: out });
    } else {
      const air = biggestAir(lead, 6, T - 6);
      if (air) shots.push({ type: 'orbit', dur: 3.8, rt0: air.t - 1.9 * 0.14, rate: 0.14, target: 0, hd: headingAt(lead.trace, air.t), dir: 1, label: air.trick || 'Big Air' });
      else shots.push({ type: 'topdown', dur: 3.8, rt0: T * 0.5, rate: 1.2, stand: true, targets: densest(R, T * 0.55) });
    }
    // the battle at the front, before or after the crash: the video never goes back in the race
    if (out >= 0 && endTime(R.riders[out].trace) > battle.rt0 + 1.5) shots.splice(mid, 0, battle); else shots.push(battle);
    const fx = (pose(lead, T).x + pose(R.riders[1], endTime(R.riders[1].trace)).x) / 2;
    shots.push({ type: 'finish', dur: 2.4, rt0: T - 1.1, rate: 0.55, x: fx });
    shots.push({ type: 'topdown', dur: 2.6, rt0: T + 0.8, rate: 0.7, targets: [0, 1, 2], alt: 20, results: true });
    return { shots, highlights };
  },
  overlay(sh, rt, R) {
    const cta = esc(R.config.cta || 'outski.ch');
    if (sh.results) return { key: 'results', main: resultsCard(R, roomTitle(R), roomCta(cta)) };
    if (sh.count) { const c = countdown(rt); return { key: 'g' + (c ? c.key : ''), main: (c ? c.html : '') + `<div class="tagline" style="margin-top:calc(30*var(--u))">${esc(roomTitle(R))}</div>` }; }
    if (sh.crash != null) { const rd = R.riders[sh.crash], P = pose(rd, rt); return P.done ? { key: 'out', main: `<div class="toast">${esc(rd.name)} is out</div>` } : null; }
    if (sh.label) return { key: 'l' + sh.label, main: `<div class="trick fade">${esc(sh.label)}</div>` };
    if (sh.stand && rt > 0.6) { const s = standings(R, rt); return { key: 's' + s, top: s }; }
    return null;
  },
  facts: roomFacts,
};

// 1 v 1, split screen: each rider in their own half, the live gap between them
SHOWS['room-duel'] = {
  setup: roomSetup,
  plan(R) {
    const [A, B] = R.riders, T = endTime(A.trace), shots = [];
    const both = (a, b, o) => ({ type: 'split', views: [{ ...a, y: 0, h: 0.5 }, { ...b, y: 0.5, h: 0.5 }], ...o });
    shots.push(both({ type: 'chase2', target: 0 }, { type: 'chase2', target: 1 }, { dur: 4.4, rt0: -1.4, rate: 1.3, hook: true, duel: true }));
    shots.push(both({ type: 'pov', target: 0, hide: 0 }, { type: 'pov', target: 1, hide: 1 }, { dur: 3.6, rt0: T * 0.38, rate: 1.4, duel: true }));
    const tm = T * 0.72;
    shots.push(both({ type: 'chase2', target: 0, back: 11, up: 7 }, { type: 'chase2', target: 1, back: 11, up: 7 }, { dur: 2.8, rt0: tm, rate: 1, duel: true }));
    const fx = (pose(A, T).x + pose(B, endTime(B.trace)).x) / 2;
    shots.push({ type: 'finish', dur: 2.9, rt0: T - 1.1, rate: 0.5, x: fx, line: true });
    shots.push({ type: 'topdown', dur: 2.3, rt0: T + 1, rate: 0.7, targets: [0, 1], alt: 16, results: true });
    return { shots, highlights: [{ kind: 'duel', label: `${A.name} vs ${B.name}`, t: T }] };
  },
  overlay(sh, rt, R) {
    const [A, B] = R.riders, cta = esc(R.config.cta || 'outski.ch');
    if (sh.results) return { key: 'results', main: resultsCard(R, '1 v 1 · Race room', roomCta(cta)) };
    if (sh.duel) {
      // the gap: how much later B gets to where A is now (negative: B leads)
      let chip = 'GO!';
      if (rt > 0.8) {
        const dA = pose(A, rt).d, dB = pose(B, rt).d, ahead = dA >= dB ? A : B, behind = ahead === A ? B : A;
        const tb = timeAtD(behind.trace, Math.max(pose(ahead, rt).d, 0)), g = tb == null ? 0 : Math.max(0, tb - rt);
        chip = `${dot(ahead.color)} +${gapText(Math.min(g, 9.9))}`;
      } else if (rt < 0) chip = rt < -0.9 ? '3' : rt < -0.45 ? '2' : '1';
      const html = `<div class="free"><div class="divider"></div><div class="who2" style="top:calc(230*var(--u))">${dot(A.color)}${esc(A.name)}</div><div class="who2" style="top:calc(50% + 40*var(--u))">${dot(B.color)}${esc(B.name)}</div><div class="gapchip">${chip}</div></div>`;
      return { key: 'd' + chip, free: html };
    }
    if (sh.line && rt >= endTime(A.trace)) return { key: 'line', main: `<div class="time fade">+${gapText(finishGap(A, B))}</div><div class="who fade">${esc(A.name)} takes it</div>` };
    return null;
  },
  facts: roomFacts,
};

// the last seconds of a 4-rider room, decided on the line: frozen at the photo finish
SHOWS['room-photo'] = {
  setup: roomSetup,
  plan(R) {
    const [A, B] = R.riders, T = timeAtD(A.trace, FIN) ?? endTime(A.trace), TB = timeAtD(B.trace, FIN) ?? endTime(B.trace), shots = [];
    shots.push({ type: 'topdown', dur: 2.6, rt0: T - 9.5, rate: 1.3, hook: true, targets: [0, 1] });
    shots.push({ type: 'pack', dur: 3.0, rt0: T - 6.2, rate: 1, targets: [0, 1], stand: true });
    shots.push({ type: 'pov', dur: 2.2, rt0: T - 3.0, rate: 0.95, target: 1, hide: 1, label: `${B.name}'s view` });
    const fx = (pose(A, T).x + pose(B, TB).x) / 2, side = fx > 0 ? -1 : 1;
    shots.push({ type: 'ground', dur: 2.8, rt0: T - 0.3, rate: 0.14, x: fx, side });
    shots.push({ type: 'ground', dur: 1.7, rt0: (T + TB) / 2, rate: 0, x: fx, side, photo: true });
    shots.push({ type: 'topdown', dur: 2.3, rt0: T + 1, rate: 0.7, targets: [0, 1, 2, 3].filter(i => R.riders[i]), alt: 18, results: true });
    return { shots, highlights: [{ kind: 'photo', label: 'Photo finish', t: T }] };
  },
  overlay(sh, rt, R) {
    const [A, B] = R.riders, cta = esc(R.config.cta || 'outski.ch');
    if (sh.results) return { key: 'results', main: resultsCard(R, roomTitle(R), roomCta(cta)) };
    if (sh.photo) return { key: 'photo', free: `<div class="free"><div class="photo"></div><div class="line"></div></div>`, main: `<div class="time fade">${gapText(finishGap(A, B))}</div><div class="who fade">Photo finish</div>` };
    if (sh.label) return { key: 'l' + sh.label, main: `<div class="trick fade">${esc(sh.label)}</div>` };
    if (sh.stand) { const s = standings(R, rt); return { key: 's' + s, top: s }; }
    return null;
  },
  facts: roomFacts,
};

// the endless top 3 of the week, each trick in bullet time (#3, #2, #1, each on their own map)
SHOWS['endless-tricks'] = {
  setup(R) { for (const rd of R.riders) runOut(rd); }, // the world and riders load per shot (sh.world)
  plan(R, api) {
    const shots = [], highlights = [];
    for (const k of R.riders.map((_, i) => i).sort((a, b) => R.riders[b].rank - R.riders[a].rank)) {
      const rd = R.riders[k], keep = world;
      setWorld(makeWorld(rd.trace.seed, false)); // its own map: the lanes of that map
      const m = bestTrick(rd), tp = trickPeak(rd, m.t);
      setWorld(keep);
      highlights.push({ kind: 'trick', rider: rd.name, label: m.label, t: m.t });
      shots.push({ type: 'side', dur: 2.0, rt0: Math.max(1, tp - 2.4), rate: 1, target: k, world: k, hd: headingAt(rd.trace, tp - 1), card: true });
      shots.push({ type: 'orbit', dur: 2.9, rt0: tp - 1.45 * 0.15, rate: 0.15, target: k, world: k, hd: headingAt(rd.trace, tp), dir: k % 2 ? 1 : -1, card: true, trick: m.label });
    }
    return { shots, highlights };
  },
  overlay(sh, rt, R) {
    const v = R.view && R.view[0], rd = v && v.rd, cta = esc(R.config.cta || 'outski.ch');
    if (!rd) return null;
    const dist = Math.round(Math.max(...rd.trace.s[1]));
    const card = `<div class="card fade"><h2>Week ${esc(String(R.config.week || '').split('-W')[1] || '')} · #${rd.rank}</h2><div class="row r${rd.rank}"><span class="rk">${rd.rank}</span><span class="nm">${esc(rd.name)}</span><span class="vl">${fmt(rd.value)}</span></div><div class="sub">${fmt(dist)} m${rd.rank === 1 ? ` · Beat it → <b>${cta}</b>` : ''}</div></div>`;
    return { key: 'e' + rd.rank + (sh.trick ? 't' : ''), top: card, main: sh.trick ? `<div class="trick fade">${esc(sh.trick)}</div>` : '' };
  },
  facts(R) {
    return { week: R.config.week, top3: R.riders.map(r => ({ rank: r.rank, name: r.name, points: r.value, distanceM: Math.round(Math.max(...r.trace.s[1])) })), tricks: R.highlights.map(h => ({ rider: h.rider, trick: h.label })) };
  },
};

export { SHOWS, CSS as SHOW_CSS, shotCamera as showCamera, pose as showPose, pickSide, centreOf, ROOM_SIZE };
