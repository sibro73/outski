import { clamp, rngFor, xmur3 } from './util.js';
import RULES from '../../rules.json';
// ---------- world shape ----------
// PLAY = half width of the drivable slope, EDGE = half width of the generated terrain (walls beyond PLAY)
const S = 0.32, L = 60, PLAY = 36, EDGE = 80, STEP = 1 / 60, FIN = RULES.dailyFinishM;
let world;
const setWorld = w => { world = w; };
function makeWorld(seed, finite) {
  const r = rngFor('world:' + seed);
  return { seed, finite, p: [...Array(16)].map(() => r() * Math.PI * 2), bs: xmur3('biome:' + seed)() | 0, palette: Math.floor(r() * 3),
    zones: [], zoneRng: rngFor('zones:' + seed), lifts: [], liftRng: rngFor('lifts:' + seed), cells: new Map() };
}
function ihash(a, b, s) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ s;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

function baseHeight(x, d) {
  const w = world;
  let h = -d * S;
  h += 1.6 * Math.sin(x * 0.06 + w.p[0]) * Math.sin(d * 0.035 + w.p[1]);
  h += 0.7 * Math.sin(d * 0.09 + x * 0.04 + w.p[2]);
  h += 0.35 * Math.sin(x * 0.21 + w.p[3]) * Math.cos(d * 0.13 + w.p[4]);
  h += 5 * Math.sin(x * 0.017 + w.p[5]) * Math.sin(d * 0.008 + w.p[6]); // broad ridges and bowls across the slope
  const e = Math.max(0, Math.abs(x) - PLAY + 6);
  return h + e * e * 0.04;
}
function height(x, d) {
  let h = baseHeight(x, d);
  const i = Math.floor(d / L);
  for (let k = i - 1; k <= i + 1; k++) {
    const c = cell(k);
    if (c.mogul) { const m = c.mogul, f = smooth((m.r - Math.hypot(x - m.x, d - m.d)) / 4); if (f > 0) h += f * 0.55 * Math.sin(x * 0.85 + m.ph) * Math.sin(d * 0.85); }
    if (c.lake) { const f = lakeMask(c.lake, x, d); if (f > 0) h = h + (c.lake.h - (d - c.lake.d) * S * 0.25 - h) * f; } // nearly flat ice
    if (c.creek) { const t = Math.abs(d - creekD(c.creek, x)); if (t < 2.6 && !onBridge(c.creek, x)) h -= 0.35 * smooth((2.6 - t) / 1.6); } // shallow creek channel
  }
  return h;
}
const nearFinish = d => world.finite && d > FIN - 50 && d < FIN + 70;
// Two seeded lanes wind down the slope and are never blocked by obstacles, so there is always a way through
// (in forests they show up as trails). Gentle enough to steer.
const LANE = 3.2;
const laneX = (k, d) => { const p = world.p; return clamp((PLAY - 6) * (0.6 * Math.sin(d * (0.008 + 0.003 * k) + p[12 + k]) + 0.4 * Math.sin(d * (0.021 + 0.005 * k) + p[14 + k])), -(PLAY - 5), PLAY - 5); };
const inLane = (x, d, m = 0) => Math.abs(x - laneX(0, d)) < LANE + m || Math.abs(x - laneX(1, d)) < LANE + m;
// 0 at the start, 1 at the daily finish, keeps growing to 1.5 in endless
const difficulty = d => clamp(d / 2000, 0, 1.5);

// ---------- biomes ----------
// The map is mostly forest and open snow fields (patches side by side). Every 650-1150 m there is a rare zone
// across the whole width: a village or a glacier, ~140-230 m long, alternating. Same seed = same map for everyone.
const FOREST = 0, PLAINS = 1, GLACIER = 2, VILLAGE = 3;
const BIOME_NAMES = ['Forest', 'Plains', 'Glacier', 'Village'];
const BW = 36, BD = 220, RW = 7; // patch width/length, road width
function zoneList(upTo) {
  const w = world, z = w.zones, r = w.zoneRng; // zones are generated in order only, so the map never depends on query order
  while (!z.length || z[z.length - 1].b < upTo) {
    const prev = z[z.length - 1];
    const a = prev ? prev.b + 650 + r() * 500 : 300 + r() * 400;
    const type = prev ? (prev.type === VILLAGE ? GLACIER : VILLAGE) : (r() < 0.5 ? VILLAGE : GLACIER);
    const b = a + 140 + r() * 90, zone = { a, b, type, rx: (r() - 0.5) * 30, cross: [] };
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
// villages: one road down the slope plus roads across it every ~70 m (kept inside the zone)
function onRoad(x, d, margin = 0) {
  if (Math.abs(x) > PLAY) return false;
  const z = zoneAt(d), hw = RW / 2 + margin;
  if (!z || z.type !== VILLAGE) return false;
  if (Math.abs(x - z.rx) < hw && d > z.a + 8 && d < z.b - 8) return true;
  return z.cross.some(c => Math.abs(d - c) < hw);
}

// ---------- per-chunk features that physics needs anywhere: mogul fields and frozen lakes ----------
function cell(i) {
  const w = world;
  let c = w.cells.get(i);
  if (c) return c;
  c = {};
  w.cells.set(i, c); // set first: biome() below does not call height()
  const u = k => ihash(i, k, w.bs), d0 = i * L;
  if (d0 > 150 && !nearFinish(d0 + 30) && u(501) < 0.2) {
    const m = { x: (u(503) * 2 - 1) * (PLAY - 12), d: d0 + 15 + 30 * u(502), r: 8 + 6 * u(504), ph: u(505) * 6 };
    if (biome(m.x, m.d) <= PLAINS && !zoneAt(m.d - m.r - 6) && !zoneAt(m.d + m.r + 6)) c.mogul = m;
  }
  if (!c.mogul && d0 > 200 && !nearFinish(d0 + 30) && u(601) < 0.13) {
    const k = { x: (u(603) * 2 - 1) * (PLAY - 16), d: d0 + 20 + 20 * u(602), rx: 9 + 6 * u(604), rd: 6 + 4 * u(605) };
    if (biome(k.x, k.d) === PLAINS && !zoneAt(k.d - 20) && !zoneAt(k.d + 20)) { k.h = baseHeight(k.x, k.d); c.lake = k; }
  }
  // creek across the slope in forests, with footbridges where the safe lanes cross it
  if (!c.mogul && !c.lake && d0 > 250 && !nearFinish(d0 + 30) && u(701) < 0.12) {
    const k = { d: d0 + 20 + 20 * u(702), ph: u(703) * 6 };
    if (biome(0, k.d) === FOREST && !zoneAt(k.d - 15) && !zoneAt(k.d + 15)) { k.bridges = [laneX(0, k.d), laneX(1, k.d)]; c.creek = k; }
  }
  return c;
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
  return biome(x, d) === GLACIER && !nearFinish(d) ? ICE : SNOW;
}

// ---------- chairlifts: a line of pylons down the slope every 700-1300 m ----------
function liftList(upTo) {
  const w = world, l = w.lifts, r = w.liftRng;
  while (!l.length || l[l.length - 1].b < upTo) {
    const a = (l.length ? l[l.length - 1].b : 150) + 400 + r() * 600, b = a + 280 + r() * 220;
    l.push({ x: (r() < 0.5 ? -1 : 1) * (10 + r() * 16), a, b, ph: r() * 100 });
  }
  return l;
}
const liftsIn = (d0, d1) => liftList(d1 + 600).filter(f => f.b > d0 - 60 && f.a < d1 + 60 && !(world.finite && f.a > FIN - 100));

export { creekD, onBridge, creekAt, lakeMask, setWorld, S, L, PLAY, EDGE, STEP, FIN, world, makeWorld, height, nearFinish, LANE, laneX, inLane, difficulty, FOREST, PLAINS, GLACIER, VILLAGE, BIOME_NAMES, BW, BD, RW, ihash, biome, zoneAt, onRoad, SNOW, ROAD, ICE, surface, mogulAt, lakeAt, cell, liftsIn, smooth };
