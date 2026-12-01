import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createApi } from './api.js';

// ---------- helpers ----------
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const $ = id => document.getElementById(id);
const fmt = n => Math.floor(n).toLocaleString('en-US');
const fmtTime = ms => { const t = Math.max(0, Math.round(ms / 10)); const m = Math.floor(t / 6000), s = Math.floor(t / 100) % 60, c = t % 100; return `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`; };
const LS = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
};

// ---------- seeded RNG ----------
function xmur3(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return (h ^= h >>> 16) >>> 0; };
}
function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rngFor = s => mulberry32(xmur3(s)());

// ---------- day / week ----------
const now = new Date();
const pad = n => String(n).padStart(2, '0');
const TODAY = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const DAYNUM = Math.max(1, Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(2026, 11, 1)) / 864e5) + 1);
function isoWeek(dt) {
  const d = new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate()));
  const day = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() + 4 - day);
  const y = d.getUTCFullYear(), w = Math.ceil(((d - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7);
  return `${y}-W${pad(w)}`;
}
const WEEK = isoWeek(now);

// ---------- world shape ----------
// PLAY = half width of the drivable slope, EDGE = half width of the generated terrain (walls beyond PLAY)
const S = 0.32, L = 60, PLAY = 36, EDGE = 80, STEP = 1 / 60, FIN = 2200;
const PALETTES = [
  { name: 'Clear Morning', top: '#4f86cf', fog: '#d6e5f4', sun: 0xfff1dc, sunI: 2.6, hs: 0xcfe2ff, hg: 0xeef2f8, hi: 1.0, sp: [-30, 45, 25], fn: 70, ff: 260, snow: false },
  { name: 'Overcast, Snowfall', top: '#8f9cab', fog: '#cdd3da', sun: 0xffffff, sunI: 1.1, hs: 0xe4e9ef, hg: 0xd9dee5, hi: 1.6, sp: [-10, 50, 10], fn: 35, ff: 170, snow: true },
  { name: 'Evening Sun', top: '#4e63a0', fog: '#efc3a2', sun: 0xffb27a, sunI: 2.8, hs: 0xb8c4e8, hg: 0xf3d9c8, hi: 0.8, sp: [45, 18, 20], fn: 60, ff: 240, snow: false },
];
let world;
function makeWorld(seed, finite) {
  const r = rngFor('world:' + seed);
  return { seed, finite, p: [...Array(16)].map(() => r() * Math.PI * 2), bs: xmur3('biome:' + seed)() | 0, palette: Math.floor(r() * 3) };
}
function height(x, d) {
  const w = world;
  let h = -d * S;
  h += 1.6 * Math.sin(x * 0.06 + w.p[0]) * Math.sin(d * 0.035 + w.p[1]);
  h += 0.7 * Math.sin(d * 0.09 + x * 0.04 + w.p[2]);
  h += 0.35 * Math.sin(x * 0.21 + w.p[3]) * Math.cos(d * 0.13 + w.p[4]);
  h += 5 * Math.sin(x * 0.017 + w.p[5]) * Math.sin(d * 0.008 + w.p[6]); // broad ridges and bowls across the slope
  const e = Math.max(0, Math.abs(x) - PLAY + 6);
  return h + e * e * 0.04;
}
const nearFinish = d => world.finite && d > FIN - 50 && d < FIN + 70;
// Two seeded lanes wind down the slope and are never blocked by trees, rocks, crevasses or houses,
// so there is always a way through (in forests they show up as trails). Gentle enough to steer.
const LANE = 3.2;
const laneX = (k, d) => { const p = world.p; return clamp((PLAY - 6) * (0.6 * Math.sin(d * (0.008 + 0.003 * k) + p[12 + k]) + 0.4 * Math.sin(d * (0.021 + 0.005 * k) + p[14 + k])), -(PLAY - 5), PLAY - 5); };
const inLane = (x, d, m = 0) => Math.abs(x - laneX(0, d)) < LANE + m || Math.abs(x - laneX(1, d)) < LANE + m;
// 0 at the start, 1 at the daily finish, keeps growing to 1.5 in endless
const difficulty = d => clamp(d / 2000, 0, 1.5);

// ---------- biomes ----------
// The slope is split into seeded cells (BW wide, BD long) with wavy borders, so zones change
// both downhill and from left to right. Same seed = same map for everyone.
const FOREST = 0, PLAINS = 1, GLACIER = 2, VILLAGE = 3;
const BIOME_NAMES = ['Forest', 'Plains', 'Glacier', 'Village'];
const BW = 36, BD = 420, RW = 7; // biome cell width/length, road width
function ihash(a, b, s) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ s;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function biome(x, d) {
  const w = world;
  const xw = x + 8 * Math.sin(d * 0.011 + w.p[7]) + 3 * Math.sin(d * 0.04 + w.p[8]);
  const dw = d + 50 * Math.sin(x * 0.06 + w.p[9]);
  if (dw < 120 && Math.abs(xw) < 70) return PLAINS; // open start meadow
  const u = ihash(Math.floor(xw / BW), Math.floor(dw / BD), w.bs);
  return u < 0.36 ? FOREST : u < 0.66 ? PLAINS : u < 0.84 ? GLACIER : VILLAGE;
}
// One road across the slope per cell row and one down the slope per cell column; they only exist inside villages.
const crossRoadD = j => j * BD + BD * (0.35 + 0.3 * ihash(j, 77, world.bs));
const mainRoadX = i => i * BW + BW * (0.35 + 0.3 * ihash(i, 91, world.bs));
function onRoad(x, d, margin = 0) {
  if (Math.abs(x) > PLAY) return false;
  const hw = RW / 2 + margin, j = Math.floor(d / BD), i = Math.floor(x / BW);
  for (let jj = j - 1; jj <= j + 1; jj++) { const rd = crossRoadD(jj); if (Math.abs(d - rd) < hw && biome(x, rd) === VILLAGE) return true; }
  for (let ii = i - 1; ii <= i + 1; ii++) { const rx = mainRoadX(ii); if (Math.abs(x - rx) < hw && biome(rx, d) === VILLAGE) return true; }
  return false;
}
const SNOW = 0, ROAD = 1, ICE = 2;
function surface(x, d) {
  if (onRoad(x, d)) return ROAD;
  return biome(x, d) === GLACIER && !nearFinish(d) ? ICE : SNOW;
}

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
$('stage').appendChild(renderer.domElement);
const canvas = renderer.domElement;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 600);
const hemi = new THREE.HemisphereLight();
scene.add(hemi);
const sun = new THREE.DirectionalLight();
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 200 });
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const skyTex = (top, bottom) => canvasTex(2, 256, (g) => { const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, top); gr.addColorStop(0.7, bottom); gr.addColorStop(1, bottom); g.fillStyle = gr; g.fillRect(0, 0, 2, 256); });
const puffTex = canvasTex(128, 128, (g) => { const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); });
const checkerTex = canvasTex(256, 32, (g) => { for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#10202f' : '#ffffff'; g.fillRect(i * 16, j * 16, 16, 16); } });
const bannerTex = canvasTex(1024, 96, (g, w, h) => { g.fillStyle = '#e3262f'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = 'italic 800 64px "Barlow Condensed", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('FINISH  ·  DAILY DESCENT  ·  FINISH', w / 2, h / 2 + 2); });

let pal;
function applyPalette(p) {
  pal = p;
  if (scene.background) scene.background.dispose();
  scene.background = skyTex(p.top, p.fog);
  scene.fog = new THREE.Fog(p.fog, p.fn, p.ff);
  hemi.color.set(p.hs); hemi.groundColor.set(p.hg); hemi.intensity = p.hi;
  sun.color.set(p.sun); sun.intensity = p.sunI;
  snowfall.visible = p.snow;
}

// ---------- shared geometry ----------
const STD = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });
const matSnow = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, vertexColors: true });
const matTrunk = STD(0x4a3426, { roughness: 1 }), matFol = STD(0x1f3b2d, { flatShading: true }), matCap = STD(0xf2f6fa, { flatShading: true });
const matRock = STD(0x6b6f75, { roughness: 0.95, flatShading: true });
const matCoin = new THREE.MeshStandardMaterial({ color: 0xf5c542, metalness: 0.85, roughness: 0.25, emissive: 0x6b4a00, emissiveIntensity: 0.4 });
const matRamp = STD(0xdfe8f2, { flatShading: true }), matOrange = STD(0xff7a1a), matRed = STD(0xe3262f);
const matDeer = STD(0x8a5a33, { flatShading: true }), matWhite = STD(0xf4efe6);
const OVERLAY = { polygonOffset: true, side: THREE.DoubleSide };
const matRoad = STD(0x5b6068, { roughness: 0.95, ...OVERLAY, polygonOffsetFactor: -2 });
const trunkGeo = new THREE.CylinderGeometry(0.12, 0.2, 1.4, 6).translate(0, 0.7, 0);
const folGeo = mergeGeometries([new THREE.ConeGeometry(1.9, 3, 8).translate(0, 2.3, 0), new THREE.ConeGeometry(1.45, 3, 8).translate(0, 3.7, 0)]);
const capGeo = new THREE.ConeGeometry(0.75, 1.2, 8).translate(0, 4.75, 0);
const rockGeo = new THREE.DodecahedronGeometry(1, 0);
const coinGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.09, 24).rotateX(Math.PI / 2);
const poleGeo = new THREE.CylinderGeometry(0.05, 0.05, 1.6);
// small / medium / big kicker: width, length, lip height, launch speed (vy0 + v * vyk), clear landing zone, pole colour
const RAMPS = [
  { w: 1.4, len: 3.5, h: 0.6, vy0: 3, vyk: 0.12, clear: 22, mat: STD(0x3bb273) },
  { w: 1.6, len: 4.5, h: 1.0, vy0: 4, vyk: 0.18, clear: 32, mat: STD(0xff7a1a) },
  { w: 2.2, len: 7.0, h: 1.8, vy0: 5.5, vyk: 0.25, clear: 55, mat: STD(0xe3262f) },
];
const finishPostGeo = new THREE.CylinderGeometry(0.25, 0.25, 6.5, 10), finishBannerGeo = new THREE.BoxGeometry(19.5, 1.5, 0.2);
const matBanner = new THREE.MeshStandardMaterial({ map: bannerTex }), finishBannerMats = [matRed, matRed, matRed, matRed, matBanner, matBanner];
checkerTex.wrapS = THREE.RepeatWrapping;
const matFinish = new THREE.MeshStandardMaterial({ map: checkerTex, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide });
const rampGeo = (() => {
  const g = new THREE.BoxGeometry(3.2, 1, 4.5); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getZ(i) > 0 && p.getY(i) > 0) p.setY(i, -0.5);
  g.translate(0, 0.5, 0); g.computeVertexNormals(); return g;
})();

// ---------- chalets ----------
// Dug into the slope: the uphill roof edge sits at snow level, so you can ride up onto the snowy roof,
// over the ridge and fly off the downhill edge. Only the walls are solid. Local frame: origin = ground at
// the house centre, +z = uphill. Roof height (top of the snow) at distance u from the ridge: ridge - pitch * u.
const HOUSE = { hw: 3, hd: 3.5, rw: 3.6, rd: 4.3 }; // wall half width/depth, roof half width/depth (with overhang)
HOUSE.eave = S * HOUSE.rd + 0.05; HOUSE.ridge = HOUSE.eave + 0.9; HOUSE.pitch = (HOUSE.ridge - HOUSE.eave) / HOUSE.rd;
const roofLocalY = z => HOUSE.ridge - HOUSE.pitch * Math.abs(z);
// height of the roof above the snow at (x, d), or -1 when not over the roof
function roofOff(h, x, d) {
  if (Math.abs(x - h.x) > HOUSE.rw || Math.abs(d - h.d) > HOUSE.rd) return -1;
  return h.y0 + roofLocalY(d - h.d) - height(x, d);
}
const HOUSE_PARTS = (() => {
  const { hw, hd, rw, rd, ridge, pitch } = HOUSE;
  const box = (w, h, dz, x, y, z, rx = 0) => { const g = new THREE.BoxGeometry(w, h, dz); if (rx) g.rotateX(rx); return g.translate(x, y, z); };
  const wallTop = roofLocalY(hd) - 0.4, base = -S * hd - 1.4, front = -hd; // front = downhill facade
  // gable triangles under the roof on both sides
  const gable = (() => {
    const pos = [], idx = [];
    for (const sx of [-1, 1]) { const o = pos.length / 3; pos.push(sx * hw, wallTop, -hd, sx * hw, wallTop, hd, sx * hw, ridge - 0.4, 0); idx.push(o, o + 1, o + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(pos.length / 3 * 2).fill(0), 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
  })();
  const slope = Math.atan(pitch), len = Math.hypot(rd, ridge - roofLocalY(rd)) + 0.05;
  const roof = (thick, inset, drop) => [-1, 1].map(sz => box(2 * rw - inset, thick, len - inset, 0, (ridge + roofLocalY(rd)) / 2 - drop - thick / 2, sz * rd / 2, sz * slope));
  const win = (x, y, z, alongX) => alongX ? box(0.8, 0.75, 0.06, x, y, z) : box(0.06, 0.75, 0.8, x, y, z);
  const winY = [0.55, -0.95];
  const windows = [win(-1.5, winY[0], front - 0.03, true), win(1.5, winY[0], front - 0.03, true), win(-1.6, winY[1], front - 0.03, true),
    win(-hw - 0.03, winY[0], -1, false), win(hw + 0.03, winY[0], -1, false), win(-hw - 0.03, winY[0], 1.4, false), win(hw + 0.03, winY[0], 1.4, false)];
  const shutters = [];
  for (const [x, y] of [[-1.5, winY[0]], [1.5, winY[0]], [-1.6, winY[1]]]) for (const sx of [-1, 1]) shutters.push(box(0.35, 0.8, 0.05, x + sx * 0.6, y, front - 0.05));
  for (const sx of [-1, 1]) for (const z of [-1, 1.4]) for (const sz of [-1, 1]) shutters.push(box(0.05, 0.8, 0.35, sx * (hw + 0.05), winY[0], z + sz * 0.6));
  const trim = [
    ...[-1, 1].flatMap(sx => [-1, 1].map(sz => box(0.22, wallTop - base, 0.22, sx * hw, (wallTop + base) / 2, sz * hd))), // corner posts
    box(2 * hw + 0.3, 0.18, 0.25, 0, wallTop - 0.1, front), box(2 * hw + 0.3, 0.18, 0.25, 0, -0.4, front),             // beams
    box(2 * hw - 0.4, 0.12, 1.0, 0, -0.42, front - 0.55),                                                                 // balcony floor
    box(2 * hw - 0.4, 0.09, 0.08, 0, 0.45, front - 1.02), box(2 * hw - 0.4, 0.09, 0.08, 0, -0.1, front - 1.02),          // balcony rails
    ...[...Array(11)].map((_, k) => box(0.07, 0.55, 0.06, -hw + 0.3 + k * (2 * hw - 0.6) / 10, 0.17, front - 1.02)),       // balusters
    box(1.2, 0.1, 0.5, 1.4, -1.2 + 1.85, front - 0.25),                                                                   // canopy over the door
  ];
  const STDP = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, ...o });
  return [
    { geo: box(2 * hw, wallTop - base, 2 * hd, 0, (wallTop + base) / 2, 0), mat: STDP(0xffffff),
      colors: [0xa8743f, 0xd8b98a, 0x9c6b45, 0x7a4b2a].map(c => new THREE.Color(c)) },                                       // wood / ochre plaster variants + log cabin
    { geo: mergeGeometries([...roof(0.32, 0, 0.2), ...trim, gable]), mat: STDP(0x5a3520, { flatShading: true, side: THREE.DoubleSide }) }, // dark wood gables, roof, trim
    { geo: mergeGeometries(roof(0.2, 0.06, 0)), mat: STDP(0xf6f9fc, { roughness: 0.95 }) },                                  // snow on the roof
    { geo: mergeGeometries(windows), mat: STDP(0xffd98a, { emissive: 0x8a5a10, emissiveIntensity: 0.55 }) },
    { geo: mergeGeometries(shutters), mat: STDP(0xffffff), colors: [0x2f6b3a, 0x9c2a2a, 0x2c4f7a, 0x2f6b3a].map(c => new THREE.Color(c)) },
    { geo: mergeGeometries([box(1, 1.7, 0.08, 1.4, -1.2 + 0.85 - 0.1, front - 0.04), box(0.55, 1.2, 0.55, 2.1, ridge - 0.15, 1.2)]), mat: STDP(0x3a2a22) }, // door, chimney
  ];
})();

const DEER = { body: new THREE.BoxGeometry(1.15, 0.5, 0.42), neck: new THREE.BoxGeometry(0.22, 0.55, 0.2), head: new THREE.BoxGeometry(0.38, 0.22, 0.2), tail: new THREE.BoxGeometry(0.12, 0.14, 0.3), leg: new THREE.BoxGeometry(0.08, 0.82, 0.08) };
function makeDeer() {
  const g = new THREE.Group(), legs = [];
  const add = (geo, mat, x, y, z, parent = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  add(DEER.body, matDeer, 0, 1.05, 0);
  add(DEER.neck, matDeer, 0.55, 1.4, 0).rotation.z = -0.5;
  add(DEER.head, matDeer, 0.8, 1.68, 0);
  add(DEER.tail, matWhite, -0.6, 1.15, 0);
  for (const [lx, lz] of [[0.45, 0.15], [0.45, -0.15], [-0.45, 0.15], [-0.45, -0.15]]) {
    const pivot = new THREE.Group(); pivot.position.set(lx, 0.82, lz); g.add(pivot);
    add(DEER.leg, matDeer, 0, -0.41, 0, pivot); legs.push(pivot);
  }
  return { g, legs };
}

// ---------- chunks ----------
const chunks = new Map();
// flat ribbon from (ax,ad) to (bx,bd), w wide, draped yo above the terrain; u runs along the ribbon in units of uScale metres
function stripGeo(ax, ad, bx, bd, w, yo, uScale = 1) {
  const len = Math.hypot(bx - ax, bd - ad) || 1, n = Math.max(1, Math.ceil(len / 2));
  const nx = -(bd - ad) / len, nd = (bx - ax) / len, pos = [], uv = [], idx = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, cx = ax + (bx - ax) * t, cd = ad + (bd - ad) * t;
    for (const s of [-1, 1]) { const x = cx + nx * w / 2 * s, d = cd + nd * w / 2 * s; pos.push(x, height(x, d) + yo, -d); uv.push(t * len / uScale, s < 0 ? 0 : 1); }
  }
  for (let k = 0; k < n; k++) { const a = 2 * k; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere(); return g;
}
// contiguous [a, b] ranges inside [from, to] where pred holds, sampled every `step` metres
function runs(from, to, step, pred) {
  const out = []; let a = null, prev = from;
  for (let v = from; v <= to + 1e-6; v += step) { const ok = pred(v); if (ok && a === null) a = v; if (!ok && a !== null) { out.push([a, prev]); a = null; } prev = v; }
  if (a !== null) out.push([a, prev]);
  return out.filter(([p, q]) => q - p >= step);
}
// distance from (x, d) to the crevasse rectangle, 0 inside
function crevDist(c, x, d) {
  const dx = x - c.x, dd = d - c.d, lx = dx * c.ca + dd * c.sa, ld = -dx * c.sa + dd * c.ca;
  return Math.hypot(Math.max(0, Math.abs(lx) - c.len / 2), Math.max(0, Math.abs(ld) - c.wid / 2));
}
// A crevasse is a hole in the terrain: the opening (draped on the snow) writes a stencil value, then the inside of a box
// reaching down is drawn only where that value is set. Back faces of a convex box never overlap, so no depth test is needed.
let crevRef = 0;
function addCrevasse(g, disposables, c) {
  const ref = (crevRef++ % 254) + 1, ex = c.ca * c.len / 2, ed = c.sa * c.len / 2;
  const maskGeo = stripGeo(c.x - ex, c.d - ed, c.x + ex, c.d + ed, c.wid, 0.03);
  const maskMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4,
    stencilWrite: true, stencilRef: ref, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
  const mask = new THREE.Mesh(maskGeo, maskMat); mask.renderOrder = 1; g.add(mask);
  let top = -Infinity;
  for (const s of [-1, 1]) for (const q of [-1, 1]) { const x = c.x + s * ex - q * c.sa * c.wid / 2, d = c.d + s * ed + q * c.ca * c.wid / 2; top = Math.max(top, height(x, d)); }
  const depth = 7 + c.wid * 2, box = new THREE.BoxGeometry(c.len, depth, c.wid, 1, 10, 1).toNonIndexed();
  // drop the top face; walls go from a thin bright ice rim to deep blue and almost black at the bottom
  const bp = box.attributes.position, bn = box.attributes.normal, keep = [], colors = [];
  for (let v = 0; v < bp.count; v++) {
    if (bn.getY(v) > 0.5) continue;
    const y = bp.getY(v), u = (y + depth / 2) / depth, e = u ** 6, rim = u > 0.97 ? 1 : 0;
    keep.push(bp.getX(v), y, bp.getZ(v));
    colors.push(lerp(lerp(0.01, 0.1, e), 0.75, rim), lerp(lerp(0.04, 0.38, e), 0.92, rim), lerp(lerp(0.12, 0.66, e), 1, rim));
  }
  box.dispose();
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.Float32BufferAttribute(keep, 3)); tg.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const tMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthTest: false, depthWrite: false,
    stencilWrite: true, stencilRef: ref, stencilFunc: THREE.EqualStencilFunc });
  const trench = new THREE.Mesh(tg, tMat); trench.renderOrder = 2;
  trench.position.set(c.x, top + 0.4 - depth / 2, -c.d); trench.rotation.y = Math.atan2(c.sa, c.ca); g.add(trench);
  disposables.push(maskGeo, maskMat, tg, tMat);
}
function inCrevasse(c, x, d, m = 0) {
  const dx = x - c.x, dd = d - c.d, lx = dx * c.ca + dd * c.sa, ld = -dx * c.sa + dd * c.ca;
  return Math.abs(lx) < c.len / 2 + m && Math.abs(ld) < c.wid / 2 + m;
}
function buildChunk(i) {
  const r = rngFor(world.seed + ':c' + i), d0 = i * L, d1 = d0 + L, diff = difficulty(d0);
  const coins = [], obs = [], ramps = [], animals = [], trees = [], huts = [], rocks = [], crevs = [], roads = [];
  const g = new THREE.Group(), disposables = [];
  const rx = m => (r() * 2 - 1) * (PLAY - m), rd = () => d0 + r() * L;

  // ramps: the only place for tricks, spread over the whole slope, most on open plains
  for (let k = 0; k < 2; k++) {
    const x = rx(10), d = rd(), b = biome(x, d), u = r();
    if (d < 60 || nearFinish(d) || r() > [0.45, 0.8, 0.5, 0.15][b] || onRoad(x, d, 6) || inLane(x, d, 3)) continue; // the safe lanes never force a jump
    // big kickers get more common further down
    const size = u < 0.5 - 0.2 * Math.min(1, diff) ? 0 : u < 0.85 - 0.15 * Math.min(1, diff) ? 1 : 2;
    ramps.push({ x, d, size, ...RAMPS[size] });
  }
  // ramp plus a landing area that fans out, since you can take off at an angle
  const rampZone = (o, x, d, m) => d > o.d - o.len - m && d < o.d + o.clear && Math.abs(o.x - x) < m + o.w + 0.5 + Math.max(0, d - o.d) * 0.25;
  // crevasses on glaciers: longer, wider and more frequent further down
  for (let k = 0; k < 6; k++) {
    const x = rx(6), d = d0 + 10 + r() * (L - 20); // stay inside the chunk so the ice halo is not cut off
    if (d < 150 || nearFinish(d) || biome(x, d) !== GLACIER || r() > 0.08 + 0.35 * diff) continue;
    const a = (r() - 0.5) * 0.6, c = { x, d, len: 6 + r() * 10 + diff * 6, wid: 1.8 + r() * 1.0 + diff * 0.8, ca: Math.cos(a), sa: Math.sin(a) };
    if (crevs.some(o => Math.hypot(o.x - x, o.d - d) < (o.len + c.len) / 2 + 4) || ramps.some(o => rampZone(o, x, d, c.len / 2 + 2))) continue;
    let blocksLane = false;
    for (let t = -1; t <= 1; t += 0.25) blocksLane ||= inLane(x + c.ca * c.len / 2 * t, d + c.sa * c.len / 2 * t, c.wid / 2 + 1);
    if (blocksLane) continue;
    crevs.push(c);
  }
  const inAnyCrev = (x, d, m) => crevs.some(c => inCrevasse(c, x, d, m));
  // coin lines
  for (let k = 0; k < 2; k++) {
    const x = rx(6), cd = d0 + r() * L * 0.6, n = 5 + Math.floor(r() * 4), ph = r() * 6.28;
    for (let q = 0; q < n; q++) { const d = cd + q * 3.2, cx = x + Math.sin(q * 0.7 + ph) * 1.6; if (d >= 25 && !inAnyCrev(cx, d, 1.5)) coins.push({ x: cx, d }); }
  }
  // rocks
  for (let k = 0; k < 8; k++) {
    const x = rx(4), d = rd(), b = biome(x, d);
    if (d < 120 || nearFinish(d) || r() > [0.1, 0.2, 0.3, 0][b] * (0.15 + 0.85 * diff) || inLane(x, d, 1.7) || onRoad(x, d, 2) || inAnyCrev(x, d, 3) || ramps.some(o => rampZone(o, x, d, 2))) continue;
    const rr = 0.7 + r() * 0.5;
    rocks.push({ kind: 'rock', x, d, r: rr, rad: rr * 0.95, h: rr * 0.75 });
  }
  // villages: roads plus houses lining them
  const village = (x, d) => biome(x, d) === VILLAGE;
  const { rw: HW, rd: HD } = HOUSE;
  const houseOk = (x, d) => Math.abs(x) < PLAY - HW - 1 && !nearFinish(d)
    && [[0, 0], [-HW, -HD], [HW, -HD], [-HW, HD], [HW, HD]].every(([ox, od]) => !onRoad(x + ox, d + od, 0.3))
    && huts.every(h => Math.abs(h.x - x) > 2 * HW + 1.5 || Math.abs(h.d - d) > 2 * HD + 1.5)
    && coins.every(c => Math.abs(c.x - x) > HW + 1 || Math.abs(c.d - d) > HD + 1)
    && !inLane(x, d - HD, HW + 0.5) && !inLane(x, d, HW + 0.5) && !inLane(x, d + HD, HW + 0.5)
    && !ramps.some(o => rampZone(o, x, d, HD)) && !inAnyCrev(x, d, HD + 2);
  for (let j = Math.floor(d0 / BD) - 1; j <= Math.floor(d1 / BD) + 1; j++) {
    const yd = crossRoadD(j); if (yd < d0 || yd >= d1) continue;
    for (const [xa, xb] of runs(-PLAY, PLAY, 4, x => village(x, yd))) {
      roads.push([xa - 2, yd, xb + 2, yd]);
      for (let x = xa + 6; x < xb - 6; x += 12 + r() * 4) for (const s of [-1, 1]) {
        const hx = x + (r() - 0.5) * 3, hd = yd + s * (RW / 2 + 5 + r() * 2);
        if (r() < 0.65 && houseOk(hx, hd)) huts.push({ x: hx, d: hd });
      }
    }
  }
  for (let ii = Math.floor(-PLAY / BW) - 1; ii <= Math.floor(PLAY / BW); ii++) {
    const xr = mainRoadX(ii); if (Math.abs(xr) > PLAY - 5) continue;
    for (const [da, db] of runs(d0, d1, 2, d => village(xr, d))) {
      roads.push([xr, da, xr, db]);
      for (let d = da + 4; d < db - 2; d += 13 + r() * 4) for (const s of [-1, 1]) {
        const hx = xr + s * (RW / 2 + 5 + r() * 2), hd = d + (r() - 0.5) * 3;
        if (r() < 0.65 && houseOk(hx, hd)) huts.push({ x: hx, d: hd });
      }
    }
  }
  // lone cabin in the open
  if (r() < 0.5) {
    const x = rx(6), d = rd(), b = biome(x, d);
    if (d > 140 && (b === FOREST || b === PLAINS) && houseOk(x, d)) huts.push({ x, d, lone: true });
  }
  // deer, they start walking when you come close
  if (d0 > 280 && r() < 0.4 * Math.min(1, diff + 0.2)) {
    const d = rd(), dir = r() < 0.5 ? -1 : 1, x0 = -dir * (PLAY + 4 + r() * 6), b = biome(-x0 * 0.5, d);
    if (!nearFinish(d) && b !== GLACIER && b !== VILLAGE) animals.push({ kind: 'deer', x0, x: x0, d, dir, sp: 3.5 + r() * 2.5, trig: false, t0: 0, rad: 0.8, h: 1.1 });
  }
  huts.forEach((h, k) => Object.assign(h, { kind: 'hut', rad: 5, h: 99, y0: height(h.x, h.d), look: h.lone ? 3 : (k + i) % 3 }));
  obs.push(...rocks, ...huts);

  // trees, density depends on the biome; forests have clearings and lanes
  const clearOf = (x, d) => coins.every(c => Math.abs(c.x - x) > 2 || Math.abs(c.d - d) > 2)
    && obs.every(o => Math.abs(o.d - d) > o.rad + 2 || Math.hypot(o.x - x, o.d - d) > o.rad + 2)
    && !ramps.some(o => rampZone(o, x, d, 3)) && !inAnyCrev(x, d, 2.5) && !onRoad(x, d, 1.5);
  const dens = [Math.min(0.022, 0.003 + 0.019 * diff), 0.0006 + 0.002 * diff, 0, 0.001 + 0.002 * diff], N = Math.floor(2 * EDGE * L * 0.034);
  for (let k = 0; k < N; k++) {
    const x = (r() * 2 - 1) * EDGE, d = rd(), s = 0.75 + r() * 0.7, ry = r() * 6.28, roll = r(), ax = Math.abs(x);
    let p = 0.85;
    if (ax < PLAY - 1) {
      const b = biome(x, d);
      p = dens[b] / 0.034;
      if (b === FOREST && Math.sin(x * 0.09 + world.p[10]) * Math.sin(d * 0.03 + world.p[11]) > 0.45) p *= 0.1;
    }
    if (roll > p) continue;
    if (ax < PLAY && inLane(x, d, 0.4 * s)) continue;
    if (d > -18 && d < 28 && ax < 16) continue;
    if (world.finite && Math.abs(d - FIN) < 6) continue;
    if (!clearOf(x, d)) continue;
    trees.push({ x, d, s, ry });
  }
  for (const t of trees) obs.push({ kind: 'tree', x: t.x, d: t.d, rad: 0.3 * t.s + 0.12, h: 0.3 }); // trunk only, any jump clears it

  // terrain, glaciers tinted icy blue
  const geo = new THREE.PlaneGeometry(2 * EDGE, L, 128, 48);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, nrm = geo.attributes.normal, col = new Float32Array(pos.count * 3);
  for (let v = 0; v < pos.count; v++) {
    const x = pos.getX(v), d = d0 + L / 2 - pos.getZ(v);
    pos.setXYZ(v, x, height(x, d), -d);
    const hx = height(x + 0.5, d) - height(x - 0.5, d), hd = height(x, d + 0.5) - height(x, d - 0.5), len = Math.hypot(hx, 1, hd);
    nrm.setXYZ(v, -hx / len, 1 / len, hd / len);
    const t = 0.955 + 0.045 * Math.sin(x * 0.3 + d * 0.17) * Math.sin(d * 0.05 - x * 0.11);
    let cr = 0.975, cg = 0.985, cb = 1;
    if (Math.abs(x) < PLAY && biome(x, d) === GLACIER && !nearFinish(d)) { cr = 0.62; cg = 0.83; cb = 0.98; }
    // blue ice fading out around each crevasse
    let ice = 0;
    for (const c of crevs) ice = Math.max(ice, 1 - clamp(crevDist(c, x, d) / 8, 0, 1));
    if (ice > 0) { const e = ice * ice * (3 - 2 * ice) * 0.9; cr = lerp(cr, 0.22, e); cg = lerp(cg, 0.55, e); cb = lerp(cb, 0.9, e); }
    col[v * 3] = t * cr; col[v * 3 + 1] = t * cg; col[v * 3 + 2] = t * cb;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  const terrain = new THREE.Mesh(geo, matSnow); terrain.receiveShadow = true; g.add(terrain);
  disposables.push(geo);
  const addStrip = (sg, mat) => { const m = new THREE.Mesh(sg, mat); m.receiveShadow = true; g.add(m); disposables.push(sg); };

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sv = new THREE.Vector3(), pv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  if (trees.length) {
    const meshes = [trunkGeo, folGeo, capGeo].map((gg, j) => new THREE.InstancedMesh(gg, [matTrunk, matFol, matCap][j], trees.length));
    trees.forEach((t, k) => {
      q.setFromAxisAngle(up, t.ry); sv.set(t.s, t.s * (0.9 + 0.25 * ((k * 0.618) % 1)), t.s); pv.set(t.x, height(t.x, t.d) - 0.15, -t.d);
      m4.compose(pv, q, sv); for (const m of meshes) m.setMatrixAt(k, m4);
    });
    for (const m of meshes) { m.castShadow = true; m.computeBoundingSphere(); g.add(m); }
  }
  if (rocks.length) {
    const m = new THREE.InstancedMesh(rockGeo, matRock, rocks.length);
    rocks.forEach((o, k) => { q.setFromAxisAngle(up, o.d); m4.compose(pv.set(o.x, height(o.x, o.d) - 0.1 * o.r, -o.d), q, sv.set(o.r * 1.2, o.r * 0.75, o.r)); m.setMatrixAt(k, m4); });
    m.castShadow = true; m.computeBoundingSphere(); g.add(m);
  }
  for (const [ax, ad, bx, bd] of roads) addStrip(stripGeo(ax, ad, bx, bd, RW, 0.06), matRoad);
  for (const c of crevs) addCrevasse(g, disposables, c);
  if (huts.length) for (const part of HOUSE_PARTS) {
    const m = new THREE.InstancedMesh(part.geo, part.mat, huts.length);
    huts.forEach((h, k) => { m.setMatrixAt(k, m4.makeTranslation(h.x, h.y0, -h.d)); if (part.colors) m.setColorAt(k, part.colors[h.look]); });
    m.castShadow = true; m.receiveShadow = true; m.computeBoundingSphere(); g.add(m);
  }
  for (const rp of ramps) {
    const m = new THREE.Mesh(rampGeo, matRamp); m.position.set(rp.x, height(rp.x, rp.d) - 0.05, -rp.d); m.rotation.set(-Math.atan(S), 0, 0, 'YXZ');
    m.scale.set(rp.w / 1.6, rp.h, rp.len / 4.5); m.castShadow = true; m.receiveShadow = true; g.add(m);
    const lip = rp.d + rp.len / 2; // poles at the lip, coloured by size
    for (const s of [-1, 1]) { const px = rp.x + s * (rp.w + 0.15), p = new THREE.Mesh(poleGeo, rp.mat); p.scale.y = 0.8 + rp.size * 0.4; p.position.set(px, height(px, lip) + 0.8 * p.scale.y, -lip); g.add(p); }
  }
  for (const a of animals) { const dm = makeDeer(); a.mesh = dm.g; a.legs = dm.legs; a.mesh.rotation.y = a.dir > 0 ? 0 : Math.PI; g.add(a.mesh); obs.push(a); }
  for (const c of coins) { c.mesh = new THREE.Mesh(coinGeo, matCoin); c.mesh.position.set(c.x, height(c.x, c.d) + 1.0, -c.d); c.mesh.rotation.y = c.d; g.add(c.mesh); }
  if (world.finite && FIN >= d0 && FIN < d1) addFinish(g, disposables);
  scene.add(g);
  chunks.set(i, { i, g, obs, ramps, animals, coins, crevs, huts, disposables });
}
// finish line across the whole slope, with banner gates spread over the width
function addFinish(g, disposables) {
  for (const cx of [-16, 16]) {
    for (const s of [-1, 1]) {
      const x = cx + s * 9.5, post = new THREE.Mesh(finishPostGeo, matRed);
      post.position.set(x, height(x, FIN) + 3.25, -FIN); post.castShadow = true; g.add(post);
    }
    const banner = new THREE.Mesh(finishBannerGeo, finishBannerMats);
    banner.position.set(cx, height(cx, FIN) + 5.8, -FIN); banner.castShadow = true; g.add(banner);
  }
  const sg = stripGeo(-PLAY, FIN, PLAY, FIN, 1.6, 0.05, 19);
  const stripe = new THREE.Mesh(sg, matFinish); stripe.receiveShadow = true; g.add(stripe); disposables.push(sg);
}
function disposeChunk(c) {
  for (const d of c.disposables) d.dispose();
  c.g.traverse(o => { if (o.isInstancedMesh) o.dispose(); });
  scene.remove(c.g);
}
function ensureChunks(from, to) {
  const a = Math.floor(from / L), b = Math.floor(to / L);
  for (const [i, c] of chunks) if (i < a || i > b) { disposeChunk(c); chunks.delete(i); }
  for (let i = a; i <= b; i++) if (!chunks.has(i)) buildChunk(i);
}
function resetChunks() { for (const c of chunks.values()) disposeChunk(c); chunks.clear(); ensureChunks(-220, 260); }

// ---------- skier ----------
const skier = new THREE.Group(), body = new THREE.Group();
skier.add(body);
{
  const M = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 });
  const jacket = M(0xe3262f), pants = M(0x1d2a3a), dark = M(0x1a1a1a), skin = M(0xe9b99a), goggle = new THREE.MeshStandardMaterial({ color: 0xff9a1f, metalness: 0.6, roughness: 0.2 });
  const add = (geo, mat, x, y, z, rx = 0, rz = 0, parent = body) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, 0, rz); m.castShadow = true; parent.add(m); return m; };
  for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(0.1, 0.04, 1.75), M(0xf4f4f4), s * 0.14, 0.02, -0.1);
    add(new THREE.BoxGeometry(0.1, 0.045, 0.3), jacket, s * 0.14, 0.025, -0.9);
    add(new THREE.BoxGeometry(0.14, 0.7, 0.17), pants, s * 0.14, 0.4, 0);
    add(new THREE.BoxGeometry(0.09, 0.48, 0.1), jacket, s * 0.3, 1.08, -0.1, -0.7, s * 0.15);
    add(new THREE.CylinderGeometry(0.012, 0.012, 1.15), dark, s * 0.38, 0.62, 0.1, 0.45);
  }
  add(new THREE.CapsuleGeometry(0.22, 0.42, 4, 10), jacket, 0, 1.05, -0.04, -0.28);
  add(new THREE.SphereGeometry(0.15, 14, 10), skin, 0, 1.5, -0.14);
  add(new THREE.SphereGeometry(0.165, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), M(0x10202f), 0, 1.52, -0.13);
  add(new THREE.BoxGeometry(0.24, 0.07, 0.06), goggle, 0, 1.52, -0.29);
}
scene.add(skier);

// ---------- particles: spray, snowfall, trail ----------
const SPN = 240, spPos = new Float32Array(SPN * 3).fill(-1e4), sp = [];
for (let k = 0; k < SPN; k++) sp.push({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
let spIdx = 0;
const spGeo = new THREE.BufferGeometry(); spGeo.setAttribute('position', new THREE.BufferAttribute(spPos, 3));
const spray = new THREE.Points(spGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.28, map: puffTex, transparent: true, depthWrite: false }));
spray.frustumCulled = false; scene.add(spray);
function emit(x, y, z, vx, vy, vz) { const p = sp[spIdx]; spIdx = (spIdx + 1) % SPN; Object.assign(p, { life: 0.5 + Math.random() * 0.35, x, y, z, vx, vy, vz }); }

const SFN = 1400, sfPos = new Float32Array(SFN * 3);
for (let k = 0; k < SFN * 3; k++) sfPos[k] = (Math.random() - 0.5) * 60;
const sfGeo = new THREE.BufferGeometry(); sfGeo.setAttribute('position', new THREE.BufferAttribute(sfPos, 3));
const snowfall = new THREE.Points(sfGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.09, transparent: true, opacity: 0.9, depthWrite: false }));
snowfall.frustumCulled = false; scene.add(snowfall);

const TN = 260, trail = [];
const trPos = new Float32Array(TN * 2 * 3), trIdx = [];
for (let i = 0; i < TN - 1; i++) { const a = 2 * i; trIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
const trGeo = new THREE.BufferGeometry(); trGeo.setAttribute('position', new THREE.BufferAttribute(trPos, 3)); trGeo.setIndex(trIdx);
const trailMesh = new THREE.Mesh(trGeo, new THREE.MeshBasicMaterial({ color: 0xb4c4d6, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }));
trailMesh.frustumCulled = false; scene.add(trailMesh);
function rebuildTrail() {
  for (let i = 0; i < trail.length; i++) {
    const s = trail[i], n = trail[Math.min(i + 1, trail.length - 1)], p = trail[Math.max(i - 1, 0)];
    let dx = n.x - p.x, dd = n.d - p.d; const l = Math.hypot(dx, dd) || 1; dx /= l; dd /= l;
    const w = s.w * 0.24, y = height(s.x, s.d) + 0.04;
    trPos.set([s.x - dd * w, y, -(s.d + dx * w), s.x + dd * w, y, -(s.d - dx * w)], i * 6);
  }
  trGeo.attributes.position.needsUpdate = true;
  trGeo.setDrawRange(0, Math.max(0, trail.length - 1) * 6);
}

// ---------- avalanche ----------
const ava = new THREE.Group(), puffs = [], dust = [];
{
  const ar = mulberry32(7);
  for (let k = 0; k < 150; k++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, color: new THREE.Color().setHSL(0.6, 0.14, 0.74 + ar() * 0.16), transparent: true, depthWrite: false }));
    puffs.push({ s, ox: (ar() * 2 - 1) * 64, oy: ar(), od: -ar() * 30, size: 9 + ar() * 16, ph: ar() * 6.28, sp: 0.5 + ar() });
    ava.add(s);
  }
  for (let k = 0; k < 40; k++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, color: 0xf4f7fb, transparent: true, depthWrite: false, opacity: 0 }));
    dust.push({ s, life: 0, x: 0, d: 0, y: 0 }); ava.add(s);
  }
}
scene.add(ava);
let avaX = 0; // the avalanche front follows you sideways across the wide slope
function updateAvalanche(dt, gap) {
  ava.visible = st.growth > 0;
  if (!ava.visible) return;
  avaX = lerp(avaX, st.x, 1 - Math.exp(-dt * 1.5));
  const aD = st.aD, growth = st.growth, time = clock;
  for (const p of puffs) {
    const d = aD + p.od, x = avaX + p.ox + Math.sin(time * p.sp + p.ph) * 2, front = 1 + p.od / 30;
    const hgt = growth * (3 + p.oy * 20 * (0.5 + 0.5 * front));
    p.s.position.set(x, height(x, d) + hgt * 0.6 + p.size * 0.25 * growth, -d);
    const sc = p.size * (0.4 + 0.6 * growth) * (1 + 0.08 * Math.sin(time * 2 * p.sp + p.ph));
    p.s.scale.set(sc, sc, 1);
    p.s.material.rotation = time * 0.2 * p.sp + p.ph;
    p.s.material.opacity = 0.95 * Math.min(1, growth * 1.5);
  }
  const prox = clamp(1 - gap / 35, 0, 1);
  for (const q of dust) {
    if (q.life <= 0 && Math.random() < prox * dt * 4) { q.life = 1.6; q.d = aD; q.x = st.x + (Math.random() - 0.5) * 30; q.y = 1 + Math.random() * 7; q.v = st.aV + 8 + Math.random() * 6; q.sz = 4 + Math.random() * 5; }
    if (q.life > 0) {
      q.life -= dt; q.d += q.v * dt;
      q.s.position.set(q.x, height(q.x, q.d) + q.y, -q.d); q.s.scale.set(q.sz, q.sz, 1);
      q.s.material.opacity = Math.max(0, Math.min(1, q.life)) * 0.8;
    } else q.s.material.opacity = 0;
  }
}

// ---------- audio ----------
const AU = { ctx: null, muted: false };
function initAudio() {
  if (AU.ctx) { if (AU.ctx.resume) AU.ctx.resume(); return; }
  try {
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    const ctx = new C(), sr = ctx.sampleRate, len = sr * 2; AU.ctx = ctx;
    const brown = ctx.createBuffer(1, len, sr), bd = brown.getChannelData(0); let last = 0;
    for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; bd[i] = last * 3.5; }
    const white = ctx.createBuffer(1, len, sr), wd = white.getChannelData(0);
    for (let i = 0; i < len; i++) wd[i] = Math.random() * 2 - 1;
    AU.white = white;
    AU.master = ctx.createGain(); AU.master.gain.value = AU.muted ? 0 : 0.8; AU.master.connect(ctx.destination);
    const loop = (buf, type, f, q) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; if (q) fl.Q.value = q; const g = ctx.createGain(); g.gain.value = 0; s.connect(fl).connect(g).connect(AU.master); s.start(); return g; };
    AU.rumble = loop(brown, 'lowpass', 140); AU.wind = loop(white, 'bandpass', 700, 0.5);
  } catch (e) { AU.ctx = null; }
}
function setGain(g, v) { if (AU.ctx && g) g.gain.setTargetAtTime(v, AU.ctx.currentTime, 0.12); }
function tone(freqs, type, vol, len, gap = 0.06) {
  const ctx = AU.ctx, t = ctx.currentTime;
  freqs.forEach((f, i) => { const o = ctx.createOscillator(), g = ctx.createGain(), s = t + i * gap; o.type = type; o.frequency.value = f; g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(vol, s + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, s + len); o.connect(g).connect(AU.master); o.start(s); o.stop(s + len + 0.02); });
}
function sfx(type) {
  const ctx = AU.ctx; if (!ctx) return;
  try {
    if (type === 'coin') return tone([1320, 1980], 'triangle', 0.16, 0.18);
    if (type === 'boost') return tone([520, 780, 1040], 'sawtooth', 0.06, 0.16, 0.05);
    if (type === 'finish') return tone([660, 880, 1320, 1760], 'triangle', 0.2, 0.4, 0.12);
    const t = ctx.currentTime, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = AU.white;
    if (type === 'crack') { f.type = 'highpass'; f.frequency.value = 1800; g.gain.setValueAtTime(0.6, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35); }
    else { f.type = 'lowpass'; f.frequency.value = 400; g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.4); }
    s.connect(f).connect(g).connect(AU.master); s.start(t); s.stop(t + 0.5);
    if (type === 'crash') { const o = ctx.createOscillator(), og = ctx.createGain(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.3); og.gain.setValueAtTime(0.5, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.35); o.connect(og).connect(AU.master); o.start(t); o.stop(t + 0.4); }
  } catch (e) {}
}
function toggleMute() {
  AU.muted = !AU.muted;
  if (AU.master) AU.master.gain.value = AU.muted ? 0 : 0.8;
  $('mute').textContent = AU.muted ? 'Sound off' : 'Sound on';
  $('mute').setAttribute('aria-pressed', String(AU.muted));
}

// ---------- input ----------
const keys = {}, touches = new Map();
let jumpQ = false, tL = false, tR = false, skipIntro = false;
addEventListener('keydown', e => {
  if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault();
  if (phase === 'intro') skipIntro = true;
  if (e.repeat) return;
  keys[e.code] = true;
  if (['Space', 'ArrowUp', 'KeyW'].includes(e.code)) jumpQ = true;
  if (e.code === 'KeyM') toggleMute();
  if (e.code === 'Enter' && phase === 'over' && !$('over').hidden) $('again').click();
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
function updTouch() { tL = tR = false; for (const o of touches.values()) { if (o.j) continue; if (o.x < innerWidth / 2) tL = true; else tR = true; } }
canvas.addEventListener('touchstart', e => { e.preventDefault(); for (const t of e.changedTouches) touches.set(t.identifier, { x: t.clientX, y0: t.clientY, j: false }); if (phase === 'intro') skipIntro = true; updTouch(); }, { passive: false });
canvas.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) { const o = touches.get(t.identifier); if (!o) continue; o.x = t.clientX; if (!o.j && o.y0 - t.clientY > 45) { o.j = true; jumpQ = true; } } updTouch(); }, { passive: false });
const endTouch = e => { for (const t of e.changedTouches) touches.delete(t.identifier); updTouch(); };
canvas.addEventListener('touchend', endTouch); canvas.addEventListener('touchcancel', endTouch);
canvas.addEventListener('mousedown', () => { if (phase === 'intro') skipIntro = true; });
function readInput() {
  let steer = 0;
  if (keys.ArrowLeft || keys.KeyA) steer -= 1;
  if (keys.ArrowRight || keys.KeyD) steer += 1;
  let tuck = !!(keys.ArrowDown || keys.KeyS);
  if (tL && tR) tuck = true; else steer += (tR ? 1 : 0) - (tL ? 1 : 0);
  const jump = jumpQ; jumpQ = false;
  return { steer: clamp(steer, -1, 1), tuck, jump };
}

// ---------- game state ----------
let phase = 'menu', mode = 'daily', st, introT = 0, introDur = 4.6, introFull = true, introCurve, lookCurve, cracked = false;
const runsByMode = { daily: 0, endless: 0 };
let overT = 0, overReason = '', shake = 0, lastIn = { steer: 0, tuck: false }, clock = 0, lean = 0, tuckAmt = 0, acc = 0;
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
let GOD = false;
const VMAX = 38;
const CRASH_V = 0.6 * VMAX; // hitting something at or above this speed ends the run, below it you bounce off
// speed limit grows with distance: ~72 km/h at the start, full speed from 1600 m
const vmaxAt = d => 20 + (VMAX - 20) * clamp(d / 1600, 0, 1);
const HOP_COOLDOWN = 1.2;  // seconds on the snow between hops, so you can't hop through a whole forest
const TH_MAX = 1.5;         // max heading off the fall line (~86°), you can traverse but not ski uphill
const GHOST_HZ = 20, GHOST_EVERY = Math.round(1 / STEP / GHOST_HZ);
// avalanche speed = share of the current speed limit (f, growing by acc per second up to cap)
const AVA = { daily: { f: 0.62, acc: 0.0015, cap: 0.8, max: 90 }, endless: { f: 0.66, acc: 0.002, cap: 0.9, max: 110 } };
function newState() {
  // th = where the skis point, md = where you actually move (lags behind th on ice)
  return { x: 0, d: 0, th: 0, md: 0, sv: 0, v: 0, yOff: 0, vy: 0, air: false, airT: 0, spin: 0, rampAir: false, stun: 0, inv: 0, t: 0, coins: 0, maxD: 0, surf: SNOW,
    aD: -130, aV: 12, growth: 0, drop: S, boost: 0, bonus: 0, mult: 1, multT: 0, finished: false, finishMs: 0, landed: false, bestTrick: 0, closeCalls: 0,
    gvy: 0, hopCd: 0, n: 0, rec: [0, 0, 0, 0] };
}
// highest roof under (x, d) that is not above maxY (you can step up a little or land from above), 0 = plain snow
function roofAt(near, x, d, maxY) { let y = 0; for (const c of near) for (const h of c.huts) if (Math.abs(h.d - d) < 5) { const r = roofOff(h, x, d); if (r <= maxY) y = Math.max(y, r); } return y; }
const nearChunks = () => { const ci = Math.floor(st.d / L), out = []; for (let i = ci - 1; i <= ci + 2; i++) { const c = chunks.get(i); if (c) out.push(c); } return out; };

function award(label, pts, kick, boostT) {
  st.v = Math.min(vmaxAt(st.d), st.v + kick); st.boost = Math.min(2.5, st.boost + boostT);
  if (mode === 'endless') {
    const p = Math.round(pts * st.mult); st.bonus += p;
    popup(label, `+${fmt(p)}${st.mult > 1 ? ` · ×${st.mult}` : ''}`);
    st.mult = Math.min(5, st.mult + 1); st.multT = 4;
  } else popup(label, 'Speed boost');
  sfx('boost');
}
function launch(vy, ramp) {
  st.air = true; st.vy = vy; st.airT = 0; st.spin = 0; st.rampAir = ramp;
  const l = trail[trail.length - 1]; if (l) l.w = 0;
}
function land() {
  st.vy = 0; st.gvy = 0; st.air = false; st.landed = true;
  if (!st.rampAir) { st.spin = 0; return; } // plain hops never score
  const turns = st.spin / (Math.PI * 2), n = Math.round(turns), err = Math.abs(turns - n);
  st.spin = 0;
  if (err > 0.14) { crash(st.x, st.d - 1, 'Crashed the landing'); return; }
  const k = Math.abs(n);
  if (k >= 1) {
    st.bestTrick = Math.max(st.bestTrick, k * 360);
    award(`${k * 360}°`, [0, 300, 800, 1500, 2500][Math.min(k, 4)] + Math.round(st.airT * 100), 1.5 + k * 1.5, 0.8 + 0.4 * k);
  } else if (st.airT > 0.9) award('Big Air', Math.round(st.airT * 150), 0.8, 0.5);
}

function step(dt, inp) {
  const prevD = st.d;
  st.t += dt;
  if (st.inv > 0) st.inv -= dt;
  if (st.hopCd > 0 && !st.air) st.hopCd -= dt; // counts down once you are back on the snow
  if (st.boost > 0) st.boost -= dt;
  if (st.multT > 0) { st.multT -= dt; if (st.multT <= 0) st.mult = 1; }
  if (st.stun > 0 || st.finished) { st.stun -= dt; inp = { steer: 0, tuck: false, jump: false }; }
  const svRate = inp.steer === 0 || inp.steer * st.sv < 0 ? 10 : 4; // let go = skis stop turning quickly
  st.sv += clamp(inp.steer - st.sv, -svRate * dt, svRate * dt);
  const surf = st.air ? SNOW : surface(st.x, st.d), ice = surf === ICE;
  st.surf = surf;
  if (!st.air) {
    // free steering: the heading stays where you leave it
    st.th = clamp(st.th + st.sv * (inp.tuck ? 1.2 : 1.7) * (ice ? 0.8 : 1) * dt, -TH_MAX, TH_MAX);
    st.md += (st.th - st.md) * Math.min(1, (ice ? 1.6 : 9) * dt); // on ice you drift
  } else if (st.rampAir) st.spin += inp.steer * 8 * dt; // tricks only after a ramp

  const sx = Math.sin(st.md), cz = Math.cos(st.md), e = 0.6;
  const drop = (height(st.x - sx * e, st.d - cz * e) - height(st.x + sx * e, st.d + cz * e)) / (2 * e);
  st.drop = drop;
  const vm = vmaxAt(st.d);
  let k = (inp.tuck ? 0.0021 : 0.0034) * (VMAX / vm) ** 2; // drag scaled so terminal speed follows the limit
  if (st.boost > 0) k *= 0.6;
  if (ice) k *= 0.85;
  let a = 9.81 * drop / Math.sqrt(1 + drop * drop) - k * st.v * st.v + (st.boost > 0 ? 3 : 0);
  if (!st.air) {
    a -= (ice ? 0.012 : 0.03) * 9.81;
    a -= 0.5 * Math.abs(st.sv) * Math.min(1, st.v / 15) * (ice ? 0.4 : 1);
    a -= 1.5 * Math.abs(st.th - st.md) * Math.min(1, st.v / 10); // skidding sideways
    if (surf === ROAD) a -= 16; // cleared road brakes hard: hop over it
  }
  if (st.finished) a = -7;
  st.v = clamp(st.v + a * dt, st.finished ? 0 : 2, vm);
  st.x += st.v * sx * dt; st.d += st.v * cz * dt;
  if (Math.abs(st.x) > PLAY) { st.x = Math.sign(st.x) * PLAY; st.th *= 0.85; st.md *= 0.85; st.v *= 0.985; }
  st.maxD = Math.max(st.maxD, st.d);
  const near = nearChunks();

  // ramps, hops, air
  if (!st.air) {
    let rampY = 0;
    for (const c of near) for (const r of c.ramps) {
      if (Math.abs(st.x - r.x) > r.w) continue;
      const s0 = r.d - r.len / 2, s1 = r.d + r.len / 2;
      if (st.d >= s0 && st.d < s1) rampY = r.h * (st.d - s0) / r.len;
      if (prevD < s1 && st.d >= s1) { st.yOff = r.h; launch(r.vy0 + st.v * r.vyk, true); }
    }
    if (!st.air) {
      const roof = roofAt(near, st.x, st.d, st.yOff + 0.5), target = Math.max(rampY, roof);
      // on a roof: if the surface drops away faster than gravity can pull you down (ridge, edges), you fly
      const free = st.yOff + st.gvy * dt - 6.85 * dt * dt;
      if (rampY === 0 && st.yOff > 0.4 && target < free - 0.01) launch(st.gvy, true);
      else {
        st.gvy = clamp((target - st.yOff) / dt, 0, 0.6 * st.v);
        st.yOff = target;
        if (inp.jump && st.stun <= 0 && !st.finished && st.hopCd <= 0) { launch(4.5, false); st.hopCd = HOP_COOLDOWN; }
      }
    }
  } else {
    const above = st.yOff;
    st.yOff += st.vy * dt; st.vy -= 13.7 * dt; st.airT += dt;
    const ground = roofAt(near, st.x, st.d, above);
    if (st.yOff <= ground) { st.yOff = ground; land(); }
  }

  // obstacles, close calls, coins
  for (const c of near) {
    for (const an of c.animals) {
      if (!an.trig && st.d > an.d - 55 && Math.abs(st.x - an.x0) < 70) { an.trig = true; an.t0 = st.t; }
      if (an.trig) { const x = an.x0 + an.dir * an.sp * (st.t - an.t0); if (Math.abs(x) < EDGE) an.x = x; }
    }
    if (!GOD && !st.air && st.yOff < 0.2) for (const cv of c.crevs) if (inCrevasse(cv, st.x, st.d)) { wipeout('spalte'); return; }
    for (const o of c.obs) {
      if (o.kind === 'hut') {
        if (!GOD && st.inv <= 0 && Math.abs(st.x - o.x) < HOUSE.hw + 0.3 && Math.abs(st.d - o.d) < HOUSE.hd + 0.3 && st.yOff < roofOff(o, st.x, st.d) - 0.5) {
          if (st.v >= CRASH_V) { wipeout('crash'); return; }
          bounce(o); break;
        }
        continue;
      }
      if (Math.abs(o.d - st.d) > 3.5) continue;
      const dx = Math.abs(o.x - st.x);
      if (dx > o.rad + 2) continue;
      if (!GOD && st.inv <= 0 && st.yOff < o.h && Math.hypot(o.x - st.x, o.d - st.d) < o.rad + 0.35) {
        if (st.v >= CRASH_V) { wipeout('crash'); return; }
        bounce(o); break;
      }
      if (!o.cc && prevD < o.d && st.d >= o.d && !st.air && st.stun <= 0 && st.inv <= 0 && dx > o.rad + 0.35 && dx < o.rad + 1.3) {
        o.cc = true; st.closeCalls++; award('Close Call', 50, 1.0, 0.6);
      }
    }
    for (const cn of c.coins) {
      if (!cn.taken && st.yOff < 2.4 && Math.abs(cn.d - st.d) < 1.4 && Math.abs(cn.x - st.x) < 1.4) { cn.taken = true; cn.mesh.visible = false; st.coins++; sfx('coin'); pulse('coins'); }
    }
  }

  if (st.finished) return;
  if (++st.n % GHOST_EVERY === 0) st.rec.push(+st.x.toFixed(2), +st.d.toFixed(2), +st.yOff.toFixed(2), +(st.th + st.spin).toFixed(2));
  const cfg = AVA[mode];
  st.aV = vmaxAt(st.d) * Math.min(cfg.cap, cfg.f + st.t * cfg.acc);
  st.aD += st.aV * dt;
  if (st.d - st.aD > cfg.max) st.aD = st.d - cfg.max;
  if (st.aD >= st.d - 0.5) { endRun('lawine'); return; }
  if (mode === 'daily' && st.d >= FIN) {
    const over = (st.d - FIN) / Math.max(0.1, st.v * cz);
    st.finishMs = Math.round((st.t - over) * 1000); st.finished = true;
    sfx('finish'); endRun('finish');
  }
}
// slow hit: bounce off the obstacle, lose half the speed, wobble briefly
function bounce(o) {
  let nx = st.x - o.x, nd = st.d - o.d; const l = Math.hypot(nx, nd) || 1; nx /= l; nd /= l;
  if (o.kind === 'hut') { nx = Math.sign(st.x - o.x) || 1; nd = 0; st.x = o.x + nx * (HOUSE.hw + 0.6); } // off the side wall
  else { st.x = o.x + nx * (o.rad + 0.45); st.d = o.d + nd * (o.rad + 0.45); }
  let ux = Math.sin(st.md), ud = Math.cos(st.md); const dot = ux * nx + ud * nd;
  if (dot < 0) { ux -= 1.6 * dot * nx; ud -= 1.6 * dot * nd; }
  if (Math.abs(ux) < 0.55) { ux = (Math.sign(nx) || (Math.sign(st.x) || 1)) * 0.55; ud = Math.max(ud, 0.8); } // head-on: glance off to the side
  st.md = st.th = clamp(Math.atan2(ux, Math.max(0.08, ud)), -TH_MAX, TH_MAX);
  st.v = Math.max(2, st.v * 0.5); st.stun = 0.45; st.inv = 0.3; st.sv = 0; st.mult = 1; st.multT = 0;
  shake = Math.max(shake, 0.3); sfx('bump'); popup('Bounced off', 'Too fast = crash', true);
}
// fatal: hit something too fast or fell into a crevasse
function wipeout(reason) {
  st.crashN = (st.crashN || 0) + 1; st.v = 0; st.air = false; st.yOff = 0; st.spin = 0;
  shake = 1; sfx('crash');
  const f = $('flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
  const y = height(st.x, st.d);
  for (let k = 0; k < 60; k++) emit(st.x, y + 0.5, -st.d, (Math.random() - 0.5) * 8, 2 + Math.random() * 5, (Math.random() - 0.5) * 8);
  endRun(reason);
}
function crash(ox, od, label = 'Crash') {
  st.stun = 0.85; st.inv = 1.6; st.crashN = (st.crashN || 0) + 1; st.v *= 0.3; st.md = st.th = -st.th * 0.5; st.sv = 0; st.mult = 1; st.multT = 0;
  st.air = false; st.yOff = 0; st.spin = 0;
  const dx = st.x - ox, dd = st.d - od, l = Math.hypot(dx, dd) || 1; st.x += dx / l * 0.5;
  shake = Math.max(shake, 0.6); sfx('crash'); popup(label, '', true);
  const f = $('flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
  const y = height(st.x, st.d);
  for (let k = 0; k < 40; k++) emit(st.x, y + 0.5, -st.d, (Math.random() - 0.5) * 6, 2 + Math.random() * 4, (Math.random() - 0.5) * 6);
}
function tpTarget() {
  const hd = st.md * 0.75, back = 7.5, cd = st.d - Math.cos(hd) * back, cx = st.x - Math.sin(hd) * back;
  const sy = height(st.x, st.d) + st.yOff;
  return {
    pos: new THREE.Vector3(cx, height(cx, cd) + 3.0 + st.yOff * 0.4, -cd),
    look: new THREE.Vector3(st.x + Math.sin(hd) * 8, sy + 0.8, -(st.d + Math.cos(hd) * 8)),
  };
}
const V = (x, d, up) => new THREE.Vector3(x, height(x, d) + up, -d);
const introShots = () => ({ pos: [V(30, 15, 32), V(22, 5, 16), V(-7, -12, 7)], look: [V(0, -110, 8), V(0, -50, 4), V(0, 0, 1)] });

// ---------- popups / banner ----------
function popup(title, sub, bad = false) {
  const el = document.createElement('div');
  el.className = 'pop' + (bad ? ' bad' : '');
  const b = document.createElement('b'); b.textContent = title; el.appendChild(b);
  if (sub) { const s = document.createElement('span'); s.textContent = sub; el.appendChild(s); }
  const box = $('pops'); box.appendChild(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => el.remove(), 1300);
}
function banner(text) { const b = $('banner'); b.textContent = text; b.classList.remove('show'); void b.offsetWidth; b.classList.add('show'); }
function pulse(id) { const el = $(id); el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse'); }

// ---------- backend ----------
let api = null, profile = { name: LS.get('dd2:name') || '', coins: 0 };
const lbCache = { daily: null, endless: null };
let lbTab = 'daily';
createApi().then(async a => {
  api = a;
  try { const p = await api.profile(); profile = { name: p.name || profile.name, coins: p.coins }; } catch (e) {}
  if (!profile.name && LS.get('dd2:name')) profile.name = LS.get('dd2:name');
  renderMenu(); refreshBoards();
});
async function refreshBoards() {
  if (!api) return;
  for (const m of ['daily', 'endless']) {
    try { lbCache[m] = await api.list(m, m === 'daily' ? TODAY : WEEK); } catch (e) { lbCache[m] = lbCache[m] || []; }
  }
  renderBoard();
}
function renderBoard() {
  const list = $('lbList'), rows = lbCache[lbTab];
  $('tabDaily').setAttribute('aria-selected', String(lbTab === 'daily'));
  $('tabEndless').setAttribute('aria-selected', String(lbTab === 'endless'));
  list.textContent = '';
  if (!rows) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'Loading leaderboard …'; list.appendChild(li); return; }
  if (!rows.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = lbTab === 'daily' ? 'Nobody has finished yet. Be the first!' : 'No scores this week yet.'; list.appendChild(li); return; }
  const meIdx = rows.findIndex(r => r.me), show = rows.slice(0, 5).map((r, i) => [i, r]);
  if (meIdx >= 5) show.push([meIdx, rows[meIdx]]);
  for (const [i, r] of show) {
    const li = document.createElement('li'); if (r.me) li.className = 'me';
    const a = document.createElement('span'); a.className = 'rk'; a.textContent = i + 1;
    const n = document.createElement('span'); n.className = 'nm'; n.textContent = r.name + (r.me ? ' (you)' : '');
    const v = document.createElement('span'); v.className = 'vl'; v.textContent = lbTab === 'daily' ? fmtTime(r.value) : fmt(r.value);
    li.append(a, n, v); list.appendChild(li);
  }
}
const myRank = (m, value) => { const rows = lbCache[m] || []; const isBetter = m === 'daily' ? (a, b) => a < b : (a, b) => a > b; return { rank: rows.filter(r => !r.me && isBetter(r.value, value)).length + 1, total: rows.filter(r => !r.me).length + 1 }; };

// ---------- ghost: your best run on today's mountain, stored locally ----------
// rec = flat [x, d, yOff, yaw] samples at GHOST_HZ starting at t = 0
const GHOST_KEY = 'dd2:ghost:' + TODAY;
let ghostData = null;
const ghostMat = new THREE.MeshBasicMaterial({ color: 0x7fd4ff, transparent: true, opacity: 0.38, depthWrite: false });
const ghost = skier.clone(true);
ghost.traverse(o => { if (o.isMesh) { o.material = ghostMat; o.castShadow = false; } });
ghost.visible = false; scene.add(ghost);
function loadGhost() {
  try { const g = JSON.parse(LS.get(GHOST_KEY)); return g && Array.isArray(g.r) && g.r.length >= 8 ? g : null; } catch (e) { return null; }
}
function saveGhost() {
  const old = loadGhost();
  if (old && old.ms <= st.finishMs) return false;
  try { // only keep today's ghost
    for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k && k.startsWith('dd2:ghost:') && k !== GHOST_KEY) localStorage.removeItem(k); }
  } catch (e) {}
  LS.set(GHOST_KEY, JSON.stringify({ ms: st.finishMs, r: st.rec }));
  return true;
}
function updateGhost() {
  const r = ghostData && ghostData.r, n = r ? r.length / 4 : 0, f = st.t * GHOST_HZ;
  ghost.visible = !!r && mode === 'daily' && phase !== 'menu' && f < n + GHOST_HZ * 2;
  if (!ghost.visible) return;
  const i = Math.min(Math.floor(f), n - 2), u = clamp(f - i, 0, 1), o = i * 4;
  const x = lerp(r[o], r[o + 4], u), d = lerp(r[o + 1], r[o + 5], u), y = lerp(r[o + 2], r[o + 6], u), yaw = lerp(r[o + 3], r[o + 7], u);
  ghost.position.set(x, height(x, d) + y, -d);
  ghost.rotation.set(-Math.atan(S), -yaw, 0, 'YXZ');
}
// seconds you are behind (+) or ahead (-) of the ghost at your current distance; d is monotonic since |heading| < 90°
function ghostDelta() {
  const r = ghostData && ghostData.r; if (!r) return null;
  const n = r.length / 4;
  if (st.d <= 0 || st.d > r[(n - 1) * 4 + 1]) return null;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (r[m * 4 + 1] < st.d) lo = m; else hi = m; }
  const d0 = r[lo * 4 + 1], d1 = r[hi * 4 + 1], u = d1 > d0 ? (st.d - d0) / (d1 - d0) : 0;
  return st.t - (lo + u) / GHOST_HZ;
}

// ---------- flow ----------
function setupWorld(seed, finite) {
  world = makeWorld(seed, finite);
  applyPalette(PALETTES[world.palette]);
  st = newState(); resetChunks(); placeSkier();
}
function placeSkier() {
  skier.visible = true; body.rotation.set(0, 0, 0); body.scale.set(1, 1, 1); body.position.y = 0;
  skier.position.set(st.x, height(st.x, st.d), -st.d);
  skier.rotation.set(-Math.atan(S), 0, 0, 'YXZ');
}
function requestStart(m) {
  initAudio();
  if (!profile.name) { pendingMode = m; $('menu').hidden = true; $('namePanel').hidden = false; $('nameInput').value = ''; $('nameInput').focus(); return; }
  startRun(m);
}
let pendingMode = 'daily';
function startRun(m) {
  mode = m;
  setupWorld(mode === 'daily' ? TODAY : 'endless-' + Math.floor(Math.random() * 1e9), mode === 'daily');
  ghostData = mode === 'daily' ? loadGhost() : null; // endless gets a new map every run, so no ghost there
  trail.length = 0; rebuildTrail(); $('pops').textContent = '';
  introFull = runsByMode[mode] === 0; runsByMode[mode]++;
  introDur = introFull ? 4.6 : 1.6; introT = 0; cracked = !introFull; skipIntro = false;
  const sh = introShots(), tp = tpTarget();
  const P = introFull ? [...sh.pos, tp.pos] : [sh.pos[2], tp.pos], Lk = introFull ? [...sh.look, tp.look] : [sh.look[2], tp.look];
  if (!introFull) { P.splice(1, 0, P[0].clone().lerp(P[1], 0.5).add(new THREE.Vector3(0, 2, 0))); Lk.splice(1, 0, Lk[0].clone().lerp(Lk[1], 0.5)); }
  introCurve = new THREE.CatmullRomCurve3(P, false, 'centripetal'); lookCurve = new THREE.CatmullRomCurve3(Lk, false, 'centripetal');
  if (!introFull) { st.aD = -60; st.growth = 1; }
  $('menu').hidden = true; $('over').hidden = true; $('namePanel').hidden = true; $('hud').hidden = false;
  document.body.dataset.mode = mode;
  $('skipHint').hidden = false; $('ghostDelta').hidden = true; avaX = 0;
  phase = 'intro';
}
function updateIntro(dt) {
  introT += dt;
  if (skipIntro) { introT = introDur; skipIntro = false; }
  const u = introFull ? ease(clamp((introT - 0.7) / 3.7, 0, 1)) : ease(clamp(introT / introDur, 0, 1));
  camera.position.copy(introCurve.getPoint(u)); camLook.copy(lookCurve.getPoint(u)); camera.lookAt(camLook);
  if (introFull) {
    if (introT >= 0.9 && !cracked) { cracked = true; sfx('crack'); shake = 0.9; }
    st.growth = clamp((introT - 0.9) / 0.8, 0, 1);
    st.aD = Math.min(-60, -130 + 30 * Math.max(0, introT - 0.9));
  }
  if (introT >= introDur) {
    st.aD = -60; st.growth = 1; st.v = 8; phase = 'play'; jumpQ = false; acc = 0;
    const tp = tpTarget(); camPos.copy(tp.pos); camLook.copy(tp.look);
    $('skipHint').hidden = true; banner('GO!');
  }
}

async function endRun(reason) {
  if (phase !== 'play') return;
  phase = 'over'; overT = 0; overReason = reason;
  const dist = Math.floor(Math.min(st.maxD, mode === 'daily' ? FIN : Infinity));
  const score = Math.floor(st.maxD) + st.bonus;
  if (reason !== 'finish') { body.rotation.z = 1.4; body.position.y = reason === 'spalte' ? -2.5 : -0.4; }
  const finished = reason === 'finish';
  const newGhost = finished && mode === 'daily' && saveGhost();
  $('overTitle').textContent = { finish: 'Finished!', lawine: 'Caught by the avalanche', crash: 'Crashed – hit an obstacle too fast', spalte: 'Fell into a crevasse' }[reason];
  $('overTitle').className = finished ? 'good' : '';
  $('overCoins').textContent = st.coins;
  $('again').textContent = 'Again (Enter)';
  $('overRank').textContent = '';
  let shareMain;
  if (mode === 'daily') {
    $('overBig').textContent = finished ? fmtTime(st.finishMs) : 'DNF';
    $('overSub').textContent = finished ? `Mountain #${DAYNUM} · ${fmt(FIN)} m${newGhost ? ' · New ghost saved' : ''}` : `${fmt(dist)} of ${fmt(FIN)} m · Did not finish`;
    shareMain = finished ? fmtTime(st.finishMs) : `DNF (${fmt(dist)} m)`;
  } else {
    $('overBig').textContent = fmt(score);
    $('overSub').textContent = `Points · ${fmt(st.maxD)} m · best trick ${st.bestTrick ? st.bestTrick + '°' : '–'} · ${st.closeCalls} Close Calls`;
    shareMain = `${fmt(score)} points (${fmt(st.maxD)} m)`;
  }
  $('shareText').textContent = mode === 'daily' ? `🎿 Daily Descent #${DAYNUM} – ${shareMain} – 🪙 ${st.coins}` : `🎿 Daily Descent Endless – ${shareMain} – 🪙 ${st.coins}`;
  $('copy').textContent = 'Copy result';
  profile.coins += st.coins;
  const submit = mode === 'daily' ? (finished ? { mode, key: TODAY, value: st.finishMs } : null) : { mode, key: WEEK, value: score };
  try {
    if (api) {
      await api.finishRun(submit ? { ...submit, distance: st.maxD, coins: st.coins, durationMs: st.t * 1000, name: profile.name } : { mode, key: TODAY, value: 0, distance: st.maxD, coins: st.coins, durationMs: st.t * 1000, name: profile.name, coinsOnly: true });
      await refreshBoards();
    }
  } catch (e) {}
  if (submit) {
    const rows = lbCache[mode] || [], mine = rows.find(r => r.me);
    const { rank, total } = myRank(mode, submit.value);
    const pb = mine && mine.value !== submit.value ? ` · Your best: ${mode === 'daily' ? fmtTime(mine.value) : fmt(mine.value)}` : ' · New personal best!';
    $('overRank').textContent = `Rank ${rank} of ${total}${mode === 'endless' ? ' this week' : ' today'}${pb}`;
  }
}

function renderMenu() {
  $('dayLabel').textContent = `Mountain #${DAYNUM} · ${pal ? pal.name : ''}`;
  $('coinTotal').textContent = fmt(profile.coins);
  $('who').textContent = profile.name ? `Skiing as ${profile.name}` : '';
  $('changeName').hidden = !profile.name;
  const mine = (lbCache.daily || []).find(r => r.me), mineE = (lbCache.endless || []).find(r => r.me);
  $('dailyBest').textContent = mine ? `Your best time: ${fmtTime(mine.value)}` : '90 seconds to the finish. One mountain for everyone.';
  $('endlessBest').textContent = mineE ? `Best this week: ${fmt(mineE.value)}` : 'New map every run';
  $('backendNote').textContent = api ? ({ db: 'Leaderboard live', 'db-readonly': 'Leaderboard read-only, your times stay local', rest: 'Leaderboard live', local: 'Offline: only your own results' }[api.kind] || '') : 'Connecting …';
  renderBoard();
}
function toMenu() {
  phase = 'menu'; $('over').hidden = true; $('hud').hidden = true; $('menu').hidden = false; $('namePanel').hidden = true;
  delete document.body.dataset.mode;
  setupWorld(TODAY, true); trail.length = 0; rebuildTrail(); renderMenu(); refreshBoards();
}

$('dailyBtn').onclick = () => requestStart('daily');
$('endlessBtn').onclick = () => requestStart('endless');
$('again').onclick = () => startRun(mode);
$('menuBtn').onclick = toMenu;
$('mute').onclick = toggleMute;
$('tabDaily').onclick = () => { lbTab = 'daily'; renderBoard(); };
$('tabEndless').onclick = () => { lbTab = 'endless'; renderBoard(); };
$('changeName').onclick = () => { pendingMode = null; $('menu').hidden = true; $('namePanel').hidden = false; $('nameInput').value = profile.name; $('nameInput').focus(); };
$('nameForm').onsubmit = async e => {
  e.preventDefault();
  const n = $('nameInput').value.trim().replace(/[^\p{L}\p{N} _.\-]/gu, '').slice(0, 16);
  if (n.length < 2) { $('nameErr').hidden = false; return; }
  $('nameErr').hidden = true;
  profile.name = n; LS.set('dd2:name', n);
  if (api) api.setName(n).then(refreshBoards).catch(() => {});
  if (pendingMode) startRun(pendingMode); else { $('namePanel').hidden = true; $('menu').hidden = false; renderMenu(); }
};
$('nameCancel').onclick = () => { $('namePanel').hidden = true; $('menu').hidden = false; };
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('shareText').textContent); $('copy').textContent = 'Copied ✓'; }
  catch (e) { $('copy').textContent = 'Select and copy the text below'; }
};
if ('ontouchstart' in window) $('controls').textContent = 'Hold left/right = steer · both sides = tuck · swipe up = hop · steer in the air after a jump = trick';

// ---------- frame loop ----------
let last = performance.now();
const tmpV = new THREE.Vector3();
function frame(nowT) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (nowT - last) / 1000); last = nowT; clock += dt;

  if (phase === 'play' || (phase === 'over' && overReason === 'finish')) {
    acc += dt; let n = 0;
    while (acc >= STEP && n < 6 && (phase === 'play' || st.finished)) { lastIn = phase === 'play' ? readInput() : { steer: 0, tuck: false, jump: false }; step(STEP, lastIn); acc -= STEP; n++; }
    if (n >= 6) acc = 0;
  } else if (phase === 'intro') updateIntro(dt);
  if (phase === 'over') {
    overT += dt;
    if (overReason !== 'finish') st.aD += st.aV * dt;
    if (overT > (overReason === 'finish' ? 1.6 : 1.2) && $('over').hidden) $('over').hidden = false;
  }
  if (phase !== 'menu') ensureChunks(st.d - (phase === 'intro' ? 220 : 90), st.d + 240); // the intro looks back uphill, play only needs a little behind

  // skier visuals
  const gy = height(st.x, st.d);
  skier.position.set(st.x, gy + st.yOff, -st.d);
  if (phase === 'over' && overReason !== 'finish' && st.aD > st.d + 2) skier.visible = false;
  updateGhost();
  if (phase === 'play' || phase === 'intro' || st.finished) {
    const tgtLean = st.stun > 0 || st.air ? 0 : -st.sv * 0.4 * Math.min(1, st.v / 12);
    lean = lerp(lean, tgtLean, 1 - Math.exp(-dt * 10));
    tuckAmt = lerp(tuckAmt, (lastIn.tuck && st.stun <= 0) || st.air ? 1 : 0, 1 - Math.exp(-dt * 10));
    skier.rotation.set(st.air ? -Math.atan(S) * 0.5 : -Math.atan(st.drop), -(st.th + st.spin), 0, 'YXZ');
    body.rotation.set(-tuckAmt * 0.35 + (st.stun > 0 ? Math.sin(st.stun * 18) * 0.4 : 0), 0, lean);
    body.scale.y = 1 - tuckAmt * 0.25;
    if (phase === 'play' && st.v > 6 && st.stun <= 0) {
      if (st.air || st.yOff > 0.3) { const l = trail[trail.length - 1]; if (l) l.w = 0; } // no ski tracks in the air or on roofs
      else {
        const l = trail[trail.length - 1];
        if (!l || Math.hypot(l.x - st.x, l.d - st.d) > 0.6) {
          trail.push({ x: st.x, d: st.d, w: st.landed ? 0 : 1 }); st.landed = false;
          if (trail.length > TN) trail.shift();
          rebuildTrail();
        }
        const rate = (Math.abs(st.sv) * st.v * 1.6 + st.v * 0.25) * dt, cnt = Math.floor(rate + Math.random());
        const rx = Math.cos(st.th), rz = Math.sin(st.th);
        for (let k = 0; k < cnt; k++) {
          const side = -st.sv * (3 + Math.random() * 3);
          emit(st.x + (Math.random() - 0.5) * 0.4, gy + 0.1 + st.yOff, -st.d + 0.6, rx * side + (Math.random() - 0.5), 1.5 + Math.random() * 2.5, -rz * side + st.v * 0.35);
        }
      }
    }
  }
  for (let k = 0; k < SPN; k++) {
    const p = sp[k];
    if (p.life > 0) { p.life -= dt; p.vy -= 9 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; spPos[k * 3] = p.x; spPos[k * 3 + 1] = p.y; spPos[k * 3 + 2] = p.z; }
    else spPos[k * 3 + 1] = -1e4;
  }
  spGeo.attributes.position.needsUpdate = true;
  for (const c of chunks.values()) {
    for (const cn of c.coins) if (!cn.taken) cn.mesh.rotation.y += dt * 3;
    for (const an of c.animals) {
      an.mesh.position.set(an.x, height(an.x, an.d), -an.d);
      const moving = an.trig && Math.abs(an.x) < EDGE - 1;
      an.legs.forEach((lg, j) => { lg.rotation.z = moving ? Math.sin(clock * 12 + j * Math.PI * (j % 3 ? 1 : 0.5)) * 0.6 : 0; });
    }
  }

  const gap = st.d - st.aD;
  updateAvalanche(dt, phase === 'play' ? gap : 99);
  const prox = phase === 'play' || (phase === 'over' && overReason === 'lawine') ? clamp(1 - gap / 60, 0, 1) : (phase === 'intro' ? st.growth * 0.4 : 0);

  // camera
  if (phase === 'play' || phase === 'over') {
    const tp = tpTarget();
    if (phase === 'play' || st.finished) { camPos.lerp(tp.pos, 1 - Math.exp(-dt * 8)); camLook.lerp(tp.look, 1 - Math.exp(-dt * 10)); }
    camera.position.copy(camPos); camera.lookAt(camLook);
    const fov = 60 + clamp(st.v / 35, 0, 1) * 16 + (st.boost > 0 ? 6 : 0);
    if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = lerp(camera.fov, fov, 1 - Math.exp(-dt * 4)); camera.updateProjectionMatrix(); }
  } else if (phase === 'menu') {
    const sh = introShots();
    camera.position.copy(sh.pos[0]).add(tmpV.set(Math.sin(clock * 0.15) * 6, Math.sin(clock * 0.21) * 2, 0));
    camera.lookAt(sh.look[0]);
    if (camera.fov !== 62) { camera.fov = 62; camera.updateProjectionMatrix(); }
  }
  const sk = shake + prox * prox * 0.3;
  if (sk > 0.001) camera.position.add(tmpV.set((Math.random() - 0.5) * sk, (Math.random() - 0.5) * sk, (Math.random() - 0.5) * sk * 0.5));
  shake = Math.max(0, shake - dt * 1.5);

  sun.position.set(st.x + pal.sp[0], gy + pal.sp[1], -st.d + pal.sp[2]);
  sun.target.position.set(st.x, gy, -st.d - 10);

  if (snowfall.visible) {
    for (let k = 0; k < SFN; k++) { let y = sfPos[k * 3 + 1] - dt * 3; if (y < -30) y += 60; sfPos[k * 3 + 1] = y; sfPos[k * 3] += Math.sin(clock + k) * dt * 0.6; }
    snowfall.position.copy(camera.position); sfGeo.attributes.position.needsUpdate = true;
  }

  // HUD
  const dustO = phase === 'over' && overReason === 'lawine' ? clamp(overT * 1.2, 0, 1) : Math.pow(prox, 1.5) * 0.85;
  $('dust').style.opacity = dustO.toFixed(3);
  $('speedlines').style.opacity = phase === 'play' && st.boost > 0 ? String(Math.min(1, st.boost) * 0.9) : '0';
  if (phase === 'play' || phase === 'intro') {
    if (mode === 'daily') {
      $('mainNum').textContent = fmtTime(st.t * 1000);
      $('progFill').style.width = (clamp(st.d / FIN, 0, 1) * 100).toFixed(1) + '%';
      $('progLabel').textContent = `${fmt(Math.max(0, st.d))} / ${fmt(FIN)} m`;
      const gd = phase === 'play' ? ghostDelta() : null, ge = $('ghostDelta');
      ge.hidden = gd === null;
      if (gd !== null) { ge.textContent = `Ghost ${gd < 0 ? '−' : '+'}${Math.abs(gd).toFixed(2)} s`; ge.className = 'pill ' + (gd < 0 ? 'ahead' : 'behind'); }
    } else {
      $('mainNum').textContent = fmt(Math.floor(st.maxD) + st.bonus);
      $('mult').textContent = st.mult > 1 ? `×${st.mult}` : '';
      $('progLabel').textContent = `${fmt(st.maxD)} m`;
    }
    $('coins').textContent = st.coins;
    $('speed').textContent = Math.round(st.v * 3.6) + ' km/h';
  }
  setGain(AU.rumble, phase === 'menu' ? 0 : 0.05 + prox * 0.7);
  setGain(AU.wind, phase === 'play' ? clamp(st.v / 35, 0, 1) * 0.12 : 0.02);
  renderer.render(scene, camera);
}

setupWorld(TODAY, true);
renderMenu();
requestAnimationFrame(frame);

if (__DEBUG__ && location.hash === '#debug') window.__dd = { god() { GOD = true; }, get st() { return st; }, get phase() { return phase; }, biome: (x, d) => BIOME_NAMES[biome(x, d)], surface: (x, d) => surface(x, d), get mode() { return mode; }, get chunks() { return chunks; }, get ghost() { return ghostData; }, ungod() { GOD = false; }, laneX: (k, d) => laneX(k, d), roofOff: (h, x, d) => roofOff(h, x, d), ensure() { ensureChunks(st.d - 90, st.d + 240); }, drive(n, f) { for (let k = 0; k < n && phase === 'play'; k++) step(STEP, f(st)); }, get info() { return { calls: renderer.info.render.calls, tris: renderer.info.render.triangles }; }, step(n) { for (let k = 0; k < n && phase === 'play'; k++) step(STEP, { steer: 0, tuck: true, jump: false }); } };
