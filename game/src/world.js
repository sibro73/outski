import { clamp, rngFor, xmur3 } from './util.js';
import RULES from '../../rules.json';
// ---------- world shape ----------
// PLAY = half width of the drivable slope, EDGE = half width of the generated terrain (walls beyond PLAY)
const S = 0.32, L = 60, PLAY = 28, EDGE = 70, STEP = 1 / 60, FIN = RULES.dailyFinishM;
let world;
const setWorld = w => { world = w; };
// ---------- theme of the day: light, weather and the mix of the mountain, from the seed (same for everyone) ----------
// palette: index into render.js PALETTES; village: share of villages among the zones; zoneGap: spacing of zones;
// lakes: frozen lakes; traffic: gap between cars; speed: snow speed (powder is slower)
const BASE = { village: 0.65, zoneGap: 1, lakes: 1, traffic: 1, speed: 1, snowTrees: false, night: false };
const THEMES = [
  { id: 'bluebird', name: 'Bluebird Day', desc: 'Clear sky, sharp shadows, every line visible.', palette: 0, w: 2 },
  { id: 'snowfall', name: 'Snowfall', desc: 'Grey sky and flakes in the air.', palette: 1, w: 1, snowTrees: true },
  { id: 'golden', name: 'Golden Hour', desc: 'Low sun, long shadows, glowing peaks.', palette: 2, w: 2 },
  { id: 'fog', name: 'Fog Day', desc: 'You see only a few trees ahead – trust the lanes.', palette: 3, w: 1 },
  { id: 'night', name: 'Night Run', desc: 'Dark slopes, lamps in the villages and your headlamp.', palette: 4, w: 2, night: true },
  { id: 'sunrise', name: 'Sunrise', desc: 'First light: pink peaks and long shadows.', palette: 6, w: 2 },
  { id: 'dusk', name: 'Blue Hour', desc: 'The sun is gone, the sky glows, the lamps come on.', palette: 7, w: 2, night: true },
  { id: 'nightsnow', name: 'Night Snowfall', desc: 'Flakes in your headlamp, the villages glow.', palette: 8, w: 1, night: true, snowTrees: true },
  { id: 'powder', name: 'Powder Day', desc: 'Deep fresh snow: a bit slower, a lot of spray.', palette: 1, w: 1, speed: 0.93, snowTrees: true },
  { id: 'ice', name: 'Ice Day', desc: 'Crisp and cold: frozen lakes and fewer villages.', palette: 5, w: 1, village: 0.3, lakes: 2.5 },
  { id: 'village', name: 'Village Day', desc: 'One village after the other and busy roads.', palette: 2, w: 1, village: 0.95, zoneGap: 0.8, traffic: 0.75 },
  { id: 'glacier', name: 'Glacier Day', desc: 'Ice, crevasses and seracs.', palette: 5, w: 1, village: 0.12 },
].map(t => ({ ...BASE, ...t }));
function pickTheme(seed) {
  const r = rngFor('theme:' + seed)(), total = THEMES.reduce((s, t) => s + t.w, 0);
  let x = r * total;
  for (const t of THEMES) { x -= t.w; if (x < 0) return t; }
  return THEMES[0];
}
function makeWorld(seed, finite) {
  const r = rngFor('world:' + seed);
  return { seed, finite, theme: pickTheme(seed), p: [...Array(16)].map(() => r() * Math.PI * 2), bs: xmur3('biome:' + seed)() | 0, palette: Math.floor(r() * 3),
    zones: [], zoneRng: rngFor('zones:' + seed), secs: [], secRng: rngFor('sections:' + seed), pieces: [], pieceRng: rngFor('pieces:' + seed), lifts: [], liftRng: rngFor('lifts:' + seed), cells: new Map() };
}
function ihash(a, b, s) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ s;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

// ---------- slope profile along the run: sections with their own character ----------
// normal, steep (faster), flat (slower), rollers (waves that throw you up at speed), cliff (a drop line across the
// slope with a steeper landing below), gully (U-shaped: the sides rise like a halfpipe). Villages, glaciers, the start
// and the finish stay normal so houses, roads and crevasses sit in an even slope. Generated in order like the zones.
const NORMAL = 0, STEEP = 1, FLAT = 2, ROLLERS = 3, CLIFF = 4, GULLY = 5, SEC_NAMES = ['Normal', 'Steep', 'Flat', 'Rollers', 'Cliff', 'Gully'];
const SEC_SLOPE = [S, 0.46, 0.2, S, S, S], SEC_T = 14; // slope per type; slopes blend over SEC_T metres
const SEC_START = 120;
function secList(upTo) {
  const w = world, L2 = w.secs, r = w.secRng;
  while (!L2.length || L2[L2.length - 1].b < upTo) {
    const prev = L2[L2.length - 1], a = prev ? prev.b : SEC_START, len = 45 + r() * 55;
    const u = r(), diff = difficulty(a);
    let type = u < 0.24 ? NORMAL : u < 0.44 ? STEEP : u < 0.58 ? FLAT : u < 0.76 ? ROLLERS : u < 0.88 ? CLIFF : GULLY;
    if (prev && prev.type === type) type = NORMAL;
    const b = a + len, zs = zoneList(b + 60).filter(z => z.a < b + 25 && z.b > a - 25);
    if (zs.some(z => z.type === VILLAGE) || (w.finite && b > FIN - 80)) type = NORMAL; // houses and roads need the even slope
    else if (zs.length && type > FLAT) type = STEEP; // glaciers: steep or flat is fine, no rollers / cliffs / gullies
    const sPrev = prev ? prev.s : S, s = SEC_SLOPE[type], T = Math.min(SEC_T, len);
    const p0 = prev ? secP(prev, prev.b) : SEC_START * S;
    const sec = { a, b, type, s, sPrev, T, p0, amp: 0.55 + 0.3 * Math.min(1, diff), wl: 16 + r() * 6, ph: r() * 6,
      drop: 1.8 + r() * 1.2 + 0.6 * Math.min(1, diff), edge: a + 18 + r() * 10, depth: 3.5 + r() * 1.5 };
    L2.push(sec);
  }
  return L2;
}
// height lost along the run from 0 to d inside section c (slope blending in from the previous section)
function secP(c, d) {
  const u = d - c.a;
  const p = u < c.T ? c.p0 + c.sPrev * u + (c.s - c.sPrev) * u * u / (2 * c.T) : c.p0 + (c.sPrev + c.s) * c.T / 2 + c.s * (u - c.T);
  return c.type === CLIFF ? p + cliffDrop(c, d) : p; // the drop stays in the profile, the next sections start lower
}
// cliff: the edge face (2 m), then a steeper landing slope for 12 m
const cliffDrop = (c, d) => c.drop * smooth((d - c.edge) / 2) + 0.08 * c.drop * clamp(d - c.edge - 2, 0, 12);
function secAt(d) {
  if (d < SEC_START) return null;
  const list = secList(d + 1);
  let lo = 0, hi = list.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (list[m].a <= d) lo = m; else hi = m - 1; }
  return list[lo];
}
const profile = d => { const c = secAt(d); return c ? secP(c, d) : d * S; };
// slope of the profile at d (without local bumps): steeper = faster, flatter = slower
const slopeAt = d => { const c = secAt(d); if (!c) return S; const u = d - c.a; return u < c.T ? c.sPrev + (c.s - c.sPrev) * u / c.T : c.s; };
// shape of the special sections on top of the profile
function secShape(c, x, d) {
  if (!c) return 0;
  const env = smooth((d - c.a) / 10) * smooth((c.b - d) / 10);
  if (c.type === ROLLERS) return c.amp * env * Math.sin((d - c.a) * 2 * Math.PI / c.wl + x * 0.035 + c.ph);
  if (c.type === GULLY) { const q = Math.min(1, Math.abs(x) / PLAY); return c.depth * env * q * q; }
  return 0;
}
// sections where the ground can throw you into the air (physics), and where nothing static may stand (the cliff line)
const launchSec = d => { const c = secAt(d); return !!c && (c.type === ROLLERS || c.type === CLIFF); };
// the cliff edge and its landing slope stay open across the whole width: at top speed a cliff flight carries ~40 m,
// and on a trick flight you cannot steer back to a lane
const CLIFF_LAND = 45;
const cliffNear = (d, m = 0) => [secAt(d + 4 + m), secAt(d), secAt(d - CLIFF_LAND - m)].some(c => c && c.type === CLIFF && d > c.edge - 4 - m && d < c.edge + CLIFF_LAND + m);
// cliff edges between d0 and d1 (for the orange edge line)
const secEdges = (d0, d1) => (d1 < SEC_START ? [] : secList(d1)).filter(c => c.type === CLIFF && c.edge >= d0 && c.edge < d1).map(c => c.edge);
const evenAt = d => { const c = secAt(d); return !c || c.type === NORMAL || c.type === STEEP || c.type === FLAT; };
// ---------- speed limit and kicker launch (shared by the physics and the coin arcs over the kickers) ----------
// speed limit grows steadily with distance: VMIN (54 km/h) at the start, full speed (rules.json, 104 km/h) from VFULL m
const VMAX = RULES.maxSpeed, VMIN = 15, VFULL = 1000, SLOPE_SPEED = 0.37;
const baseSpeedAt = d => VMIN + (VMAX - VMIN) * clamp(d / VFULL, 0, 1);
// steep sections raise the limit, flat ones lower it (±15% at the extremes)
const slopeSpeed = d => clamp(1 + SLOPE_SPEED * (slopeAt(d) - S) / S, 0.82, 1.18);
const RAMP_LIFT = Math.sqrt(1.3); // kicker jumps fly 30% higher than the base values in RAMPS
// the faster you hit the kicker, the more it throws you up (up to 1.6x the linear launch at top speed)
const rampLaunchV = (r, v) => RAMP_LIFT * (r.vy0 + v * r.vyk * (1 + 0.6 * clamp((v - 15) / (VMAX - 15), 0, 1)));

// ---------- highlights: a built scene every ~150 m ----------
// Chosen from the seed and the surroundings: villages get a jump over the cross road or a chain of rideable roofs,
// glaciers an ice canyon (seracs walling in a safe lane), open ground a line of three kickers, a slalom or a hollow
// way (the safe lane sunk between snow banks). Generated in order, like zones and sections.
// Funpark (kickers and rails to grind beside the lanes), Couloir (a safe lane between rock walls, fast) and Frozen falls
// (glacier: icicle columns and a big ice kicker) came later: daily mountains get them from NEW_PIECES_FROM on, so the
// days before keep their maps (and their leaderboards and videos); endless maps always have them.
const PIECES = ['Jump line', 'Road jump', 'Roof chain', 'Ice canyon', 'Hollow way', 'Slalom', 'Fork', 'Funpark', 'Couloir', 'Frozen falls'];
const [JUMP_LINE, ROAD_JUMP, ROOF_CHAIN, ICE_CANYON, HOLLOW, SLALOM, FORK, FUNPARK, COULOIR, FROZEN] = PIECES;
const NEW_PIECES_FROM = '2026-12-11';
const newPieces = () => { const m = /^(\d{4}-\d{2}-\d{2})/.exec(world.seed); return !m || m[1] >= NEW_PIECES_FROM; };
function pieceList(upTo) {
  const w = world, list = w.pieces, r = w.pieceRng;
  while (!list.length || list[list.length - 1].a < upTo) {
    const prev = list[list.length - 1];
    const a = !prev ? 170 + r() * 30 : prev.type ? prev.a + prev.len + 45 + r() * 45 : prev.a + 30; // after an empty try: look again 30 m on
    const u = r(), k = r() < 0.5 ? 0 : 1, z = zoneAt(a + 30), zNext = zoneList(a + 200).find(q => q.a > a + 30);
    let p = null;
    if (w.finite && a > FIN - 140) p = null; // the finish stays clean
    else if (z && z.type === VILLAGE) {
      const c = z.cross.find(q => q > a + 20 && q < a + 80);
      p = (c !== undefined && u < 0.55 && roadJump(a, c, r)) || roofChain(a, z, r);
    } else if (z) p = z.b - a > 60 ? (newPieces() && z.b - a > 115 && u < 0.5 && frozenFalls(a, k, r)) || { a, len: Math.min(80, z.b - a - 5), type: ICE_CANYON, k } : null;
    else if (!cliffNear(a + 40, 50)) {
      const room = zNext ? zNext.a - a - 10 : 999; // open ground before the next village / glacier
      const tries = [() => room > 95 && fork(a, r), () => room > 140 && jumpLine(a, r), () => room > 85 && biome(laneX(k, a + 40), a + 40) === FOREST && [a, a + 40, a + 80].every(evenAt) && { a, len: 80, type: HOLLOW, k },
        () => room > 85 && { a, len: 80, type: SLALOM, k }, () => room > 160 && funpark(a, r), () => room > 115 && couloir(a, k)];
      let order = u < 0.4 ? [0, 1, 2, 3] : u < 0.65 ? [1, 0, 2, 3] : u < 0.85 ? [2, 0, 1, 3] : [3, 0, 1, 2];
      if (newPieces()) { const v = r(); if (v < 0.4) order = [v < 0.2 ? 4 : 5, ...order]; }
      for (const t of order) { p = tries[t](); if (p) break; }
    }
    list.push(p || { a, len: 0, type: null });
  }
  return list;
}
// ---------- fork: a rock ridge splits the slope ----------
// The ridge (big boulders, deadly) is lens-shaped down the fall line and never touches a safe lane. One side is icy,
// sunk a little and fast (+20% speed limit), with a kicker and coins; the other is deep powder and slow (-15%).
const FORK_LEN = 80, RIDGE_HALF = 2.8;
const ridgeHalf = (p, d) => RIDGE_HALF * Math.sin(Math.PI * clamp((d - p.a - 4) / (p.len - 8), 0, 1));
function fork(a, r) {
  if (![a, a + 40, a + 80].every(evenAt)) return null;
  // candidates: between the two safe lanes, beside each lane, then random spots
  const m = a + FORK_LEN / 2, l0 = laneX(0, m), l1 = laneX(1, m), g = laneHalf(m) + RIDGE_HALF + 1.5;
  const cands = [(l0 + l1) / 2, l0 + g, l0 - g, l1 + g, l1 - g, ...[...Array(16)].map(() => (r() * 2 - 1) * (PLAY - 13))];
  for (const xr of cands) {
    if (Math.abs(xr) > PLAY - 12) continue;
    let ok = true;
    for (let d = a; d <= a + FORK_LEN && ok; d += 3) ok = !inLane(xr, d, RIDGE_HALF + 1);
    if (!ok) continue;
    // the fast side: where there is room (at least 9 m to the edge of the slope); prefer the side without a safe lane
    const room = s => PLAY - s * xr - RIDGE_HALF;
    const lanesOn = s => [0, 1].filter(k => Math.sign(laneX(k, a + 40) - xr) === s).length;
    const sides = [-1, 1].filter(s => room(s) >= 10).sort((p, q) => lanesOn(p) - lanesOn(q));
    if (!sides.length) continue;
    const risky = sides[0], p = { a, len: FORK_LEN, type: FORK, xr, risky };
    const kx = xr + risky * (RIDGE_HALF + 2 + RAMPS[0].w + (room(risky) - 5 - 2 * RAMPS[0].w) * r() * 0.5); // small kicker on the fast side
    if (![a + 28, a + 32, a + 36].some(d => inLane(kx, d, RAMPS[0].w + 1))) p.ramps = [{ x: kx, d: a + 32, size: 0, ...RAMPS[0] }];
    return p;
  }
  return null;
}
// which side of a fork (x, d) is on: 'fast', 'safe' or null (not in a fork / on the ridge)
function forkSide(x, d) {
  if (d < 150) return null;
  const p = pieceAt(d);
  if (!p || p.type !== FORK || d < p.a + 4 || d > p.a + p.len - 4) return null;
  const off = x - p.xr;
  if (Math.abs(off) < ridgeHalf(p, d)) return null;
  return Math.sign(off) === p.risky ? 'fast' : 'safe';
}
const forkAt = d => { if (d < 150) return null; const p = [pieceAt(d - 2), pieceAt(d + 2), pieceAt(d + 15)].find(q => q && q.type === FORK); return p || null; }; // incl. 15 m above it
const forkSpeed = (x, d) => {
  const s = forkSide(x, d); if (s) return s === 'fast' ? 1.2 : 0.85;
  const p = d >= 150 && pieceAt(d); return p && p.type === COULOIR && inCouloir(p, x, d) ? 1.12 : 1; // the couloir is steep and fast
};

// ---------- funpark: two kickers and two rails in a line beside the safe lanes ----------
// Rails are 0.8 m high: hop or fly onto them (riding into one crashes) and grind down to the end for points.
const RAIL_H = 0.8, FUN_LEN = 150;
function funpark(a, r) {
  if (![a, a + 50, a + 100, a + 150].every(evenAt)) return null;
  const x = offLaneX(a, a + FUN_LEN, 4.2, r);
  if (x === null) return null;
  const ramps = [{ x, d: a + 10, size: 0, ...RAMPS[0] }, { x, d: a + 100, size: 1, ...RAMPS[1] }];
  const rails = [{ x: x + (r() - 0.5) * 1.5, d0: a + 52, d1: a + 64 }, { x: x + (r() - 0.5) * 1.5, d0: a + 74, d1: a + 88 }];
  return { a, len: FUN_LEN, type: FUNPARK, x, ramps, rails };
}
// ---------- couloir: the slope closes in to a gully between rock walls around one safe lane; fast inside ----------
const COUL_LEN = 110, COUL_WALL = 3.6;
function couloir(a, k) {
  if (![a, a + 55, a + 110].every(evenAt) || biome(laneX(k, a + 55), a + 55) === GLACIER) return null;
  return { a, len: COUL_LEN, type: COULOIR, k };
}
const inCouloir = (p, x, d) => Math.abs(x - laneX(p.k, d)) < laneHalf(d) + 3;
// ---------- frozen falls (glaciers): icicle columns line a run-in beside the lane to a big ice kicker ----------
function frozenFalls(a, k, r) {
  const x = offLaneX(a, a + 100, 4.5, r);
  if (x === null) return null;
  return { a, len: 100, type: FROZEN, k, x, ramps: [{ x, d: a + 45, size: 1, ...RAMPS[1], ice: true }] }; // crevasses keep out of its flight (cell)
}

// an x for something of half width hw that stays out of both safe lanes from d0 to d1
function offLaneX(d0, d1, hw, r) {
  for (let t = 0; t < 24; t++) {
    const x = (r() * 2 - 1) * (PLAY - hw - 2);
    let ok = true;
    for (let d = d0; d <= d1 && ok; d += 4) ok = !inLane(x, d, hw + 1);
    if (ok) return x;
  }
  return null;
}
function jumpLine(a, r) {
  if (![a, a + 60, a + 120].every(evenAt)) return null;
  const sizes = [0, 1, 1], ds = [a + 10, a + 66, a + 122]; // 56 m apart: the flight off a medium kicker at top speed fits in between
  const x = offLaneX(a, a + 130, RAMPS[1].w, r);
  if (x === null) return null;
  return { a, len: 140, type: JUMP_LINE, ramps: ds.map((d, j) => ({ x: x + (r() - 0.5) * 2, d, size: sizes[j], ...RAMPS[sizes[j]] })) };
}
function roadJump(a, c, r) {
  const d = c - 15, x = offLaneX(c - 25, c + 25, RAMPS[1].w + 1, r); // kicker 15 m above the road: you fly over the traffic
  return x === null ? null : { a, len: c + 30 - a, type: ROAD_JUMP, c, ramps: [{ x, d, size: 1, ...RAMPS[1] }] };
}
function roofChain(a, z, r) {
  const x = offLaneX(a, a + 60, 5.5, r);
  return x === null ? null : { a, len: 62, type: ROOF_CHAIN, x, houses: [0, 1, 2].map(j => a + 10 + j * 19) };
}
// the highlight covering d (or null)
function pieceAt(d) {
  const list = pieceList(d + 1);
  for (let k = list.length - 1; k >= 0; k--) { const p = list[k]; if (p.a <= d) return p.type && d < p.a + p.len ? p : null; }
  return null;
}
const piecesIn = (d0, d1) => pieceList(d1 + 1).filter(p => p.type && p.a < d1 && p.a + p.len > d0);
// hollow way: the safe lane runs between snow banks 2.4 m high
function pieceShape(x, d) {
  if (d < 150) return 0;
  const p = pieceAt(d);
  if (p && p.type === FORK) {
    const env = smooth((d - p.a) / 12) * smooth((p.a + p.len - d) / 12), off = (x - p.xr) * p.risky, hw = ridgeHalf(p, d);
    return env * (1.2 * Math.max(0, 1 - Math.abs(off) / (hw + 1.5)) - 1.3 * smooth((off - hw - 1) / 5)); // ridge bump, fast side sunk
  }
  if (p && p.type === COULOIR) { // rock walls up to COUL_WALL m on both sides of the lane
    const env = smooth((d - p.a) / 14) * smooth((p.a + p.len - d) / 14);
    return COUL_WALL * env * smooth((Math.abs(x - laneX(p.k, d)) - laneHalf(d) - 3) / 5);
  }
  if (!p || p.type !== HOLLOW) return 0;
  const env = smooth((d - p.a) / 10) * smooth((p.a + p.len - d) / 10);
  return 2.4 * env * smooth((Math.abs(x - laneX(p.k, d)) - laneHalf(d) - 1.5) / 4);
}

// the section type at d, for tests and the debug view
const sectionAt = d => { const c = secAt(d); return c ? SEC_NAMES[c.type] : 'Start'; };

function baseHeight(x, d, noTerrace) {
  const w = world;
  let h = -profile(d) + secShape(secAt(d), x, d) + pieceShape(x, d);
  h += 1.6 * Math.sin(x * 0.06 + w.p[0]) * Math.sin(d * 0.035 + w.p[1]);
  h += 0.7 * Math.sin(d * 0.09 + x * 0.04 + w.p[2]);
  h += 0.35 * Math.sin(x * 0.21 + w.p[3]) * Math.cos(d * 0.13 + w.p[4]);
  h += 5 * Math.sin(x * 0.017 + w.p[5]) * Math.sin(d * 0.008 + w.p[6]); // broad ridges and bowls across the slope
  const ax = Math.abs(x), e = Math.max(0, ax - PLAY + 6);
  h += e * e * 0.04;
  if (ax > PLAY + 6) { h += crag(x, d, ax); if (!noTerrace) h = terraced(x, d, h); }
  if (ax > PLAY && ax < PORTAL_X + 3) h = roadCut(x, d, ax, h);
  return h;
}
// flat terraces cut into the valley side for lift stations and inns (outside the slope, physics never sees them)
const INN_HW = 7.3, INN_HD = 6.25; // = HOUSE.rw * 1.45 * 1.4 and HOUSE.rd * 1.45 (the inn is a scaled chalet)
const innOf = f => ({ x: f.side * Math.min(Math.abs(f.x) + 12, EDGE - 8), d: f.a - 15, hw: INN_HW, hd: INN_HD });
function terracesOf(f) {
  if (!f.terraces) {
    f.terraces = [{ x: f.x, d: f.a, hw: 3.5, hd: 3 }, { x: f.x, d: f.b, hw: 3.5, hd: 3 }, ...(f.inn ? [innOf(f)] : [])];
    for (const t of f.terraces) t.y = baseHeight(t.x, t.d, true);
  }
  return f.terraces;
}
function terraced(x, d, h) {
  for (const f of wallLiftList(d + 600)) {
    if (d < f.a - 40 || d > f.b + 20) continue;
    for (const t of terracesOf(f)) {
      const m = smooth((t.hw + 1.5 + 6 - Math.abs(x - t.x)) / 6) * smooth((t.hd + 1.5 + 6 - Math.abs(d - t.d)) / 6);
      if (m > 0) h += (t.y - h) * m;
    }
  }
  return h;
}
// valley sides: rock benches and cliff bands (stronger at glaciers, gentle at villages, smoothed under pistes)
function crag(x, d, ax) {
  const p = world.p, zd = zoneD(x, d), z = zoneAt(zd);
  const za = z ? 1 + ((z.type === VILLAGE ? 0.3 : 1.25) - 1) * smooth(Math.min(zd - z.a, z.b - zd) / 12) : 1; // fades in over 12 m at zone borders
  const amp = za * smooth((ax - PLAY - 8) / 18) * (1 - pisteMask(x, d));
  if (amp <= 0) return 0;
  const u = (ax - PLAY) * 0.11 + 0.9 * Math.sin(d * 0.013 + p[x > 0 ? 1 : 3]) + 0.3 * Math.sin(d * 0.05 + x * 0.02), f = u - Math.floor(u);
  const bench = Math.floor(u) + smooth((f - 0.72) / 0.28) - u; // flat benches broken by short steep steps
  return amp * (7 * bench + 1.4 * Math.sin(x * 0.45 + d * 0.31) * Math.sin(d * 0.23 - x * 0.37));
}
function height(x, d) {
  let h = baseHeight(x, d);
  const i = Math.floor(d / L);
  for (let k = i - 1; k <= i + 1; k++) {
    const c = cell(k);
    if (c.mogul) { const m = c.mogul, f = smooth((m.r - Math.hypot(x - m.x, d - m.d)) / 4); if (f > 0) h += f * 0.55 * Math.sin(x * 0.85 + m.ph) * Math.sin(d * 0.85); }
    if (c.lake) { const f = lakeMask(c.lake, x, d); if (f > 0) h = h + (c.lake.h - (d - c.lake.d) * S * 0.25 - h) * f; } // nearly flat ice
    if (c.creek) { const t = Math.abs(d - creekD(c.creek, x)); if (t < 2.6 && !onBridge(c.creek, x)) h -= 0.35 * smooth((2.6 - t) / 1.6); } // shallow creek channel
    for (const cv of c.crevs) { const t = crevDist(cv, x, d); if (t < CREV_SAG) h -= 0.9 * smooth(1 - t / CREV_SAG); } // snow sags into crevasses
  }
  return h;
}
const nearFinish = d => world.finite && d > FIN - 50 && d < FIN + 70;
// Two seeded lanes wind down the slope and are never blocked by obstacles, so there is always a way through
// (in forests they show up as trails). Gentle enough to steer.
// Further down they get narrower (laneHalf) and wind more.
const LANE = 3.2;
const laneHalf = d => LANE * (1 - 0.25 * clamp((d - 150) / 850, 0, 1));
const laneX = (k, d) => { const p = world.p, late = clamp((d - 250) / 750, 0, 1); return clamp((PLAY - 6) * (0.6 * Math.sin(d * (0.008 + 0.003 * k) + p[12 + k]) + 0.4 * Math.sin(d * (0.021 + 0.005 * k) + p[14 + k]) + 0.3 * late * Math.sin(d * (0.04 + 0.006 * k) + p[10 + k])), -(PLAY - 5), PLAY - 5); };
const inLane = (x, d, m = 0) => { const w = laneHalf(d) + m; return Math.abs(x - laneX(0, d)) < w || Math.abs(x - laneX(1, d)) < w; };
// 0.3 at the start (never an empty slope), ~1.2 at the daily finish, keeps growing to 1.5 in endless
const difficulty = d => clamp(0.3 + 0.8 * d / 2000, 0, 1.5);

// ---------- biomes ----------
// Between forest and open snow fields (patches side by side) there is a zone across the whole width every 250-450 m:
// a village (about two thirds, always the first one, so every daily has one) or a glacier (never two in a row),
// ~140-230 m long. Same seed = same map for everyone.
const FOREST = 0, PLAINS = 1, GLACIER = 2, VILLAGE = 3;
const BIOME_NAMES = ['Forest', 'Plains', 'Glacier', 'Village'];
const BW = 28, BD = 220, RW = 7; // patch width/length, road width
function zoneList(upTo) {
  const w = world, z = w.zones, r = w.zoneRng; // zones are generated in order only, so the map never depends on query order
  while (!z.length || z[z.length - 1].b < upTo) {
    const prev = z[z.length - 1];
    const a = prev ? prev.b + (250 + r() * 200) * w.theme.zoneGap : 150 + r() * 150;
    const type = !prev || prev.type === GLACIER || r() < w.theme.village ? VILLAGE : GLACIER;
    const b = a + 140 + r() * 90, zone = { a, b, type, rx: (r() - 0.5) * 20, cross: [] };
    for (let c = a + 30; c < b - 20; c += 60 + r() * 20) zone.cross.push(c);
    z.push(w.finite && b > FIN - 90 ? { a: 1e9, b: 1e9 + 1, type, rx: 0, cross: [] } : zone); // no zone at the finish
  }
  return z;
}
function zoneAt(d) { for (const z of zoneList(d + 400)) if (d >= z.a && d < z.b) return z; return null; }
// zone borders are wavy across the slope
const zoneD = (x, d) => d + 14 * Math.sin(x * 0.09 + world.p[9]);
function biome(x, d) {
  const w = world, z = zoneAt(zoneD(x, d));
  if (z) return z.type;
  const xw = x + 8 * Math.sin(d * 0.011 + w.p[7]) + 3 * Math.sin(d * 0.04 + w.p[8]);
  const dw = d + 40 * Math.sin(x * 0.06 + w.p[9]);
  if (dw < 120 && Math.abs(xw) < 70) return PLAINS; // open start meadow
  return ihash(Math.floor(xw / BW), Math.floor(dw / BD), w.bs) < 0.55 ? FOREST : PLAINS;
}
// villages: roads only across the slope (every ~60-80 m), out of a tunnel in one valley wall and into the other
function onRoad(x, d, margin = 0) {
  if (Math.abs(x) > PLAY) return false;
  const z = zoneAt(d), hw = RW / 2 + margin;
  if (!z || z.type !== VILLAGE) return false;
  return z.cross.some(c => Math.abs(d - c) < hw);
}
const PORTAL_X = PLAY + 6.5; // tunnel portals of the cross roads, in the valley walls
// is (d) on a cross road (with margin)? for keeping the road cut and portals free on the valley sides
const crossRoadNear = (d, m) => { const z = zoneAt(d); return !!z && z.type === VILLAGE && z.cross.some(c => Math.abs(d - c) < RW / 2 + m); };
// the road level is carried flat from the edge of the slope to the portal (outside the slope, physics never sees it):
// it blends in over the first 3 m beside the slope (no step at the edge) and stays flat until 1 m behind the portal
function roadCut(x, d, ax, h) {
  const z = zoneAt(d);
  if (!z || z.type !== VILLAGE) return h;
  for (const c of z.cross) {
    const m = smooth((RW / 2 + 3 - Math.abs(d - c)) / 3) * smooth((ax - PLAY) / 3) * smooth((PORTAL_X + 2.5 - ax) / 1.5);
    if (m > 0) h += (baseHeight(Math.sign(x) * PLAY, c) - h) * m;
  }
  return h;
}

// ---------- per-chunk features that physics needs anywhere: mogul fields and frozen lakes ----------
function cell(i) {
  const w = world;
  let c = w.cells.get(i);
  if (c) return c;
  c = { crevs: [] };
  w.cells.set(i, c); // set first: biome() below does not call height()
  const u = k => ihash(i, k, w.bs), d0 = i * L;
  const even = evenAt(d0) && evenAt(d0 + L / 2) && evenAt(d0 + L - 1) && !cliffNear(d0 + L / 2, L / 2);
  if (even && d0 > 150 && !nearFinish(d0 + 30) && u(501) < 0.2) {
    const m = { x: (u(503) * 2 - 1) * (PLAY - 12), d: d0 + 15 + 30 * u(502), r: 8 + 6 * u(504), ph: u(505) * 6 };
    if (biome(m.x, m.d) <= PLAINS && !zoneAt(m.d - m.r - 6) && !zoneAt(m.d + m.r + 6)) c.mogul = m;
  }
  if (even && !c.mogul && d0 > 200 && !nearFinish(d0 + 30) && u(601) < 0.13 * w.theme.lakes) {
    const k = { x: (u(603) * 2 - 1) * (PLAY - 16), d: d0 + 20 + 20 * u(602), rx: 9 + 6 * u(604), rd: 6 + 4 * u(605) };
    if (biome(k.x, k.d) === PLAINS && !zoneAt(k.d - 20) && !zoneAt(k.d + 20)) { k.h = baseHeight(k.x, k.d); c.lake = k; }
  }
  // creek across the slope in forests, with footbridges where the safe lanes cross it
  if (even && !c.mogul && !c.lake && d0 > 250 && !nearFinish(d0 + 30) && u(701) < 0.12) {
    const k = { d: d0 + 20 + 20 * u(702), ph: u(703) * 6 };
    if (biome(0, k.d) === FOREST && !zoneAt(k.d - 15) && !zoneAt(k.d + 15)) { k.bridges = [laneX(0, k.d), laneX(1, k.d)]; c.creek = k; }
  }
  // glaciers: crevasses, some with snow bridges; never across a safe lane
  const r = rngFor(w.seed + ':crev' + i), diff = difficulty(d0);
  for (let k = 0; k < 10; k++) {
    const x = (r() * 2 - 1) * (PLAY - 6), d = d0 + 10 + r() * (L - 20); // stay inside the chunk so the ice halo is not cut off
    if (d < 150 || nearFinish(d) || biome(x, d) !== GLACIER || r() > 0.35 + 0.35 * diff) continue;
    const a = (r() - 0.5) * 0.6, cv = { x, d, len: 6 + r() * 10 + diff * 6, wid: 1.8 + r() * 1.0 + diff * 0.8, ca: Math.cos(a), sa: Math.sin(a) };
    if (cv.len >= 9 && r() < 0.45) cv.bridge = { t: (r() - 0.5) * 0.4 * cv.len, w: 2.6 };
    if (c.crevs.some(o => Math.hypot(o.x - x, o.d - d) < (o.len + cv.len) / 2 + 4) || boxInLane(x, d, cv.len / 2, cv.wid / 2, a, 1) ||
      (newPieces() && piecesIn(d - 200, d + 20).some(p => p.type === FROZEN && p.ramps.some(rp => rampZone(rp, x, d, cv.len / 2 + 2))))) continue; // not in the flight off a frozen falls kicker
    c.crevs.push(cv);
  }
  return c;
}
// distance from (x, d) to the crevasse rectangle, 0 inside
const CREV_SAG = 3.5;
function crevDist(c, x, d) {
  const dx = x - c.x, dd = d - c.d, lx = dx * c.ca + dd * c.sa, ld = -dx * c.sa + dd * c.ca;
  return Math.hypot(Math.max(0, Math.abs(lx) - c.len / 2), Math.max(0, Math.abs(ld) - c.wid / 2));
}
// does a box (centre, half sizes, angle) touch a safe lane? sampled along its long side
function boxInLane(x, d, hw, hd, a, m) {
  const ca = Math.cos(a), sa = Math.sin(a);
  for (let t = -1; t <= 1; t += 0.25) if (inLane(x + ca * hw * t, d + sa * hw * t, hd + m)) return true;
  return false;
}
const creekD = (k, x) => k.d + 2.2 * Math.sin(x * 0.15 + k.ph);
const onBridge = (k, x) => k.bridges.some(b => Math.abs(x - b) < 3.4);
// in the water (not on a bridge)
function creekAt(x, d) {
  const i = Math.floor(d / L);
  for (let k = i - 1; k <= i + 1; k++) { const c = cell(k).creek; if (c && Math.abs(d - creekD(c, x)) < 1.25 && !onBridge(c, x)) return c; }
  return null;
}
const lakeMask = (k, x, d) => smooth((1 - Math.hypot((x - k.x) / k.rx, (d - k.d) / k.rd)) * 5);
function mogulAt(x, d) {
  const i = Math.floor(d / L); let f = 0;
  for (let k = i - 1; k <= i + 1; k++) { const m = cell(k).mogul; if (m) f = Math.max(f, smooth((m.r - Math.hypot(x - m.x, d - m.d)) / 4)); }
  return f;
}
function lakeAt(x, d) {
  const i = Math.floor(d / L);
  for (let k = i - 1; k <= i + 1; k++) { const l = cell(k).lake; if (l && lakeMask(l, x, d) > 0.5) return l; }
  return null;
}
const SNOW = 0, ROAD = 1, ICE = 2;
function surface(x, d) {
  if (onRoad(x, d)) return ROAD;
  if (lakeAt(x, d)) return ICE;
  if (forkSide(x, d) === 'fast') return ICE; // the fast side of a fork is icy
  return biome(x, d) === GLACIER && !nearFinish(d) ? ICE : SNOW;
}

// ---------- kickers and wind lips ----------
// small / medium / big kicker / wind lip: width, length, lip height, launch speed (vy0 + v * vyk, up to 1.6x at top speed),
// land = typical landing area, kept free of low obstacles (trees, rocks, logs, houses);
// clear = the flight at top speed plus 10 m, kept free of tall things you cannot fly over (pylons, lamps, seracs, church)
const RAMPS = [
  { w: 2.5, len: 6.4, h: 1.1, vy0: 3, vyk: 0.12, land: 32, clear: 98 },
  { w: 2.9, len: 8.3, h: 1.8, vy0: 4, vyk: 0.18, land: 47, clear: 135 },
  { w: 4.0, len: 12.7, h: 3.2, vy0: 5.5, vyk: 0.25, land: 79, clear: 181 },
  { w: 5.4, len: 10.9, h: 1.3, vy0: 3, vyk: 0.14, land: 40, clear: 108, lip: true }, // natural wind lip (snow, no poles)
];
// ramp plus its landing corridor (len metres beyond the lip), a little wider further down since you can take off at an angle
// (from 15 m above the kicker: the run-in stays free too)
const rampZone = (o, x, d, m, len = o.clear) => d > o.d - o.len / 2 - 15 - m && d < o.d + len && Math.abs(o.x - x) < m + o.w + 0.5 + Math.min(6, Math.max(0, d - o.d) * 0.25);
// lakes and creeks stay clear
function reservedAt(x, d, m = 0) {
  const i = Math.floor(d / L);
  for (let k = i - 1; k <= i + 1; k++) { const c = cell(k); if ((c.lake && lakeMask(c.lake, x, d) > 0) || (c.creek && Math.abs(d - creekD(c.creek, x)) < 2.6 + m)) return true; }
  return false;
}
// ramps per cell (not per chunk build), so the chunks below can keep their landing zones clear; never in a crevasse's way
function rampsOf(i) {
  const w = world;
  if (!w.rampCells) w.rampCells = new Map();
  let list = w.rampCells.get(i);
  if (list) return list;
  list = []; w.rampCells.set(i, list);
  for (const p of piecesIn(i * L - 200, (i + 1) * L + 10)) if (p.ramps) for (const rp of p.ramps) if (rp.d >= i * L && rp.d < (i + 1) * L) list.push(rp);
  if (piecesIn(i * L - 30, (i + 1) * L + 30).length) return list; // no random kickers in or next to a highlight
  const r = rngFor(w.seed + ':ramps' + i), d0 = i * L, diff = difficulty(d0), rx = m => (r() * 2 - 1) * (PLAY - m), rd = () => d0 + r() * L;
  const crevs = []; for (let k = i - 1; k <= i + 3; k++) crevs.push(...cell(k).crevs);
  const clearOfCrevs = o => !crevs.some(c => rampZone(o, c.x, c.d, c.len / 2 + 2));
  // at most one jump per chunk, kept 12 m from the chunk edges, so two jumps are always at least 24 m apart
  const jumpD = () => d0 + 12 + r() * (L - 24);
  for (let k = 0; k < 6 && !list.length; k++) { // kickers, most on open snow fields; the safe lanes never force a jump
    const x = rx(10), d = jumpD(), b = biome(x, d), u = r();
    const size = u < 0.5 - 0.2 * Math.min(1, diff) ? 0 : u < 0.85 - 0.15 * Math.min(1, diff) ? 1 : 2; // big kickers get more common further down
    const R = RAMPS[size], ramp = [-R.len / 2, 0, R.len / 2].some(o => inLane(x, d + o, R.w + 1)) || onRoad(x, d, R.len / 2 + 4) || !evenAt(d) || cliffNear(d, R.len);
    if (d < 60 || nearFinish(d) || r() > [0.85, 1, 0.85, 0.4][b] || ramp || reservedAt(x, d, R.len / 2 + 2)) continue;
    const rp = { x, d, size, ...RAMPS[size] };
    if (clearOfCrevs(rp)) list.push(rp);
  }
  if (r() < 0.85 && !list.length) { // natural wind lips on snow fields
    const x = rx(8), d = jumpD(), rp = { x, d, size: 3, ...RAMPS[3] };
    if (d > 80 && !nearFinish(d) && biome(x, d) === PLAINS && evenAt(d) && !cliffNear(d, 12) && ![-6, 0, 6].some(o => inLane(x, d + o, RAMPS[3].w + 1)) && !reservedAt(x, d, 8) && clearOfCrevs(rp)) list.push(rp);
  }
  return list;
}

// ---------- chairlifts: a line of pylons down the slope every 700-1300 m ----------
function liftList(upTo) {
  const w = world, l = w.lifts, r = w.liftRng;
  while (!l.length || l[l.length - 1].b < upTo) {
    const a = (l.length ? l[l.length - 1].b : 150) + 400 + r() * 600, b = a + 280 + r() * 220;
    l.push({ x: (r() < 0.5 ? -1 : 1) * (8 + r() * 12), a, b, ph: r() * 100 });
  }
  return l;
}
// valley-side resort: a chairlift line with stations on the wall and a groomed piste coming down the wall into the valley
function wallLiftList(upTo) {
  const w = world;
  if (!w.wallLifts) { w.wallLifts = []; w.wallLiftRng = rngFor('walllifts:' + w.seed); }
  const l = w.wallLifts, r = w.wallLiftRng;
  while (!l.length || l[l.length - 1].b < upTo) {
    const a = (l.length ? l[l.length - 1].b : -200) + 60 + r() * 260, b = a + 260 + r() * 200, side = r() < 0.5 ? -1 : 1;
    l.push({ side, x: side * (50 + r() * 10), a, b, ph: r() * 100, grade: Math.floor(r() * 3), inn: r() < 0.85,
      piste: { x0: side * 76, d0: a + 20, x1: side * (PLAY + 9), d1: b + 70 } });
  }
  return l;
}
const wallLiftsIn = (d0, d1) => wallLiftList(d1 + 600).filter(f => f.piste.d1 > d0 - 20 && f.a < d1 + 20);
const PISTE_W = 14;
// 1 on a valley-side piste, fading out over a few metres at its edges
function pisteMask(x, d) {
  let m = 0;
  for (const f of wallLiftList(d + 600)) { // hot path (terrain height on the valley sides): no filtering into new arrays
    const p = f.piste;
    if (d < p.d0 - 10 || d > p.d1 + 10) continue;
    const t = clamp((d - p.d0) / (p.d1 - p.d0), 0, 1), cx = p.x0 + (p.x1 - p.x0) * t;
    m = Math.max(m, smooth((PISTE_W / 2 + 6 - Math.abs(x - cx)) / 6) * smooth((d - p.d0 + 10) / 10) * smooth((p.d1 + 10 - d) / 10));
  }
  return m;
}
const liftsIn = (d0, d1) => liftList(d1 + 600).filter(f => f.b > d0 - 60 && f.a < d1 + 60 && !(world.finite && f.a > FIN - 100));

export { RAIL_H, inCouloir, THEMES, forkAt, forkSide, forkSpeed, ridgeHalf, PIECES, piecesIn, pieceAt, baseSpeedAt, slopeSpeed, rampLaunchV, secEdges, profile, slopeAt, launchSec, cliffNear, evenAt, sectionAt, laneHalf, PORTAL_X, crossRoadNear, innOf, RAMPS, rampZone, rampsOf, CREV_SAG, crevDist, boxInLane, wallLiftsIn, pisteMask, PISTE_W, creekD, onBridge, creekAt, lakeMask, setWorld, S, L, PLAY, EDGE, STEP, FIN, world, makeWorld, height, nearFinish, LANE, laneX, inLane, difficulty, FOREST, PLAINS, GLACIER, VILLAGE, BIOME_NAMES, BW, BD, RW, ihash, biome, zoneAt, onRoad, SNOW, ROAD, ICE, surface, mogulAt, lakeAt, cell, liftsIn, smooth };
