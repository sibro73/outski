import * as THREE from 'three';
import { HOUSE, HOUSE_PARTS, makeDeer } from './houses.js';
import { CHURCH, PROPS, matCable, matLip, matSnowBridge, matWater } from './props.js';
import { RAMPS, capGeo, coinGeo, finishBannerGeo, finishBannerMats, finishPostGeo, folGeo, matCap, matCoin, matFinish, matFol, matRamp, matRed, matRoad, matRock, matSnow, matTrunk, poleGeo, rampGeo, rockGeo, scene, trunkGeo } from './render.js';
import { clamp, lerp, rngFor } from './util.js';
import { EDGE, FIN, FOREST, GLACIER, L, PLAINS, PLAY, RW, S, VILLAGE, biome, cell, creekD, difficulty, height, inLane, lakeMask, liftsIn, nearFinish, onBridge, onRoad, world, zoneAt } from './world.js';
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
  if (c.bridge) { // snow bridge across the crevasse, drawn after the trench
    const bx = c.x + c.ca * c.bridge.t, bd = c.d + c.sa * c.bridge.t, nx = -c.sa * (c.wid / 2 + 0.9), nd = c.ca * (c.wid / 2 + 0.9);
    const bg = stripGeo(bx - nx, bd - nd, bx + nx, bd + nd, c.bridge.w, 0.1);
    const b = new THREE.Mesh(bg, matSnowBridge); b.renderOrder = 3; g.add(b); disposables.push(bg);
  }
}
// local crevasse coordinates: lx along its length, ld across
function crevLocal(c, x, d) { const dx = x - c.x, dd = d - c.d; return [dx * c.ca + dd * c.sa, -dx * c.sa + dd * c.ca]; }
function inCrevasse(c, x, d, m = 0) { const [lx, ld] = crevLocal(c, x, d); return Math.abs(lx) < c.len / 2 + m && Math.abs(ld) < c.wid / 2 + m; }
const onSnowBridge = (c, x, d) => c.bridge && Math.abs(crevLocal(c, x, d)[0] - c.bridge.t) < c.bridge.w / 2;
// rotated box obstacle (logs, fences, church, snowcat); a = angle of the local x axis in the (x, d) plane
function boxObs(kind, x, d, hw, hd, a, h) { return { kind, shape: 'box', x, d, hw, hd, ca: Math.cos(a), sa: Math.sin(a), h, rad: Math.hypot(hw, hd) }; }
function inBox(o, x, d, m = 0) { const dx = x - o.x, dd = d - o.d; return Math.abs(dx * o.ca + dd * o.sa) < o.hw + m && Math.abs(-dx * o.sa + dd * o.ca) < o.hd + m; }
// does a box (centre, half sizes, angle) touch a safe lane? sampled along its long side
function boxInLane(x, d, hw, hd, a, m) {
  const ca = Math.cos(a), sa = Math.sin(a);
  for (let t = -1; t <= 1; t += 0.25) if (inLane(x + ca * hw * t, d + sa * hw * t, hd + m)) return true;
  return false;
}
// instanced parts; items have { x, d, y?, ry?, sx?, sy?, sz?, color? }
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
function itemMatrix(it, m = _m) {
  _q.setFromAxisAngle(_up, it.ry || 0); _s.set(it.sx || 1, it.sy || it.sx || 1, it.sz || it.sx || 1);
  return m.compose(_p.set(it.x, it.y ?? height(it.x, it.d), -it.d), _q, _s);
}
function addInstances(g, parts, items, shadow = true) {
  if (!items.length) return [];
  return parts.map(part => {
    const m = new THREE.InstancedMesh(part.geo, part.mat, items.length);
    items.forEach((it, k) => { m.setMatrixAt(k, itemMatrix(it)); if (part.colors) m.setColorAt(k, part.colors[it.color || 0]); });
    m.castShadow = shadow; m.receiveShadow = true; m.computeBoundingSphere(); g.add(m); return m;
  });
}

function buildChunk(i) {
  const r = rngFor(world.seed + ':c' + i), d0 = i * L, d1 = d0 + L, diff = difficulty(d0);
  const coins = [], obs = [], ramps = [], animals = [], trees = [], huts = [], rocks = [], crevs = [], roads = [], gates = [], chairs = [], cables = [];
  const P = { log: [], stump: [], fence: [], lamp: [], snowcat: [], serac: [], pylon: [], gate: [], bridge: [], church: [] };
  const g = new THREE.Group(), disposables = [];
  const rx = m => (r() * 2 - 1) * (PLAY - m), rd = () => d0 + r() * L;
  // rectangles already taken, used for spacing
  const blockers = [];
  const free = (x, d, hw, hd, m = 0) => blockers.every(b => Math.abs(b.x - x) > b.hw + hw + m || Math.abs(b.d - d) > b.hd + hd + m);
  const block = (x, d, hw, hd) => blockers.push({ x, d, hw, hd });
  // lakes and creeks stay clear of obstacles
  const near = [cell(i - 1), cell(i), cell(i + 1)];
  const reserved = (x, d, m = 0) => near.some(c => (c.lake && lakeMask(c.lake, x, d) > 0) || (c.creek && Math.abs(d - creekD(c.creek, x)) < 2.6 + m));

  // ramps (the only place for tricks besides wind lips and roofs), most on open snow fields.
  // At most one jump per chunk, kept 12 m from the chunk edges, so two jumps are always at least 24 m apart.
  const jumpD = () => d0 + 12 + r() * (L - 24);
  for (let k = 0; k < 2 && !ramps.length; k++) {
    const x = rx(10), d = jumpD(), b = biome(x, d), u = r();
    if (d < 60 || nearFinish(d) || r() > [0.45, 0.8, 0.5, 0.15][b] || onRoad(x, d, 6) || inLane(x, d, 3) || reserved(x, d, 6)) continue; // the safe lanes never force a jump
    const size = u < 0.5 - 0.2 * Math.min(1, diff) ? 0 : u < 0.85 - 0.15 * Math.min(1, diff) ? 1 : 2; // big kickers get more common further down
    ramps.push({ x, d, size, ...RAMPS[size] });
  }
  // natural wind lips on snow fields
  if (r() < 0.4 && !ramps.length) {
    const x = rx(8), d = jumpD();
    if (d > 80 && !nearFinish(d) && biome(x, d) === PLAINS && !inLane(x, d, 4) && !reserved(x, d, 8)) ramps.push({ x, d, size: 3, ...RAMPS[3] });
  }
  // ramp plus a landing area that fans out, since you can take off at an angle
  const rampZone = (o, x, d, m) => d > o.d - o.len - m && d < o.d + o.clear && Math.abs(o.x - x) < m + o.w + 0.5 + Math.max(0, d - o.d) * 0.25;
  const nearRamp = (x, d, m) => ramps.some(o => rampZone(o, x, d, m));

  // glaciers: crevasses (some with snow bridges) and seracs
  for (let k = 0; k < 10; k++) {
    const x = rx(6), d = d0 + 10 + r() * (L - 20); // stay inside the chunk so the ice halo is not cut off
    if (d < 150 || nearFinish(d) || biome(x, d) !== GLACIER || r() > 0.35 + 0.35 * diff) continue;
    const a = (r() - 0.5) * 0.6, c = { x, d, len: 6 + r() * 10 + diff * 6, wid: 1.8 + r() * 1.0 + diff * 0.8, ca: Math.cos(a), sa: Math.sin(a) };
    if (c.len >= 9 && r() < 0.45) c.bridge = { t: (r() - 0.5) * 0.4 * c.len, w: 2.6 };
    if (crevs.some(o => Math.hypot(o.x - x, o.d - d) < (o.len + c.len) / 2 + 4) || nearRamp(x, d, c.len / 2 + 2) || boxInLane(x, d, c.len / 2, c.wid / 2, a, 1)) continue;
    crevs.push(c); block(x, d, c.len / 2 + 1, c.wid / 2 + 2);
  }
  const inAnyCrev = (x, d, m) => crevs.some(c => inCrevasse(c, x, d, m));
  for (let k = 0; k < 4; k++) {
    const x = rx(4), d = rd(), rad = 1 + r() * 1.2, hgt = 2.5 + r() * 3.5, ry = r() * 6;
    if (biome(x, d) !== GLACIER || r() > 0.55 || inLane(x, d, rad + 0.6) || !free(x, d, rad, rad, 1) || nearRamp(x, d, rad)) continue;
    P.serac.push({ x, d, y: height(x, d) - 0.4, ry, sx: rad, sy: hgt / 1.6, sz: rad * 0.8 }); obs.push({ kind: 'serac', x, d, rad: rad * 0.85, h: 99 }); block(x, d, rad, rad);
  }
  // coin lines
  for (let k = 0; k < 2; k++) {
    const x = rx(6), cd = d0 + r() * L * 0.6, n = 5 + Math.floor(r() * 4), ph = r() * 6.28;
    for (let q = 0; q < n; q++) { const d = cd + q * 3.2, cx = x + Math.sin(q * 0.7 + ph) * 1.6; if (d >= 25 && !inAnyCrev(cx, d, 1.5)) coins.push({ x: cx, d }); }
  }
  // slalom gates on snow fields: five gates zig-zagging down, pass between the flags for a boost
  if (d0 > 200 && !nearFinish(d1) && r() < 0.3) {
    const x0 = rx(14);
    if (biome(x0, d0 + 30) === PLAINS && !zoneAt(d0) && !zoneAt(d1))
      for (let k = 0; k < 5; k++) { const gx = x0 + (k % 2 ? 4 : -4), gd = d0 + 8 + k * 10; gates.push({ x: gx, d: gd, w: 2.2, passed: false }); for (const s of [-1, 1]) P.gate.push({ x: gx + s * 2.2, d: gd, color: k % 2 }); }
  }
  // chairlifts: pylons every 50 m (left out where they would block a safe lane), cables with moving chairs
  for (const f of liftsIn(d0, d1)) {
    for (let pd = f.a; pd <= f.b; pd += 50) {
      if (pd < d0 || pd >= d1) continue;
      const pts = [pd, Math.min(pd + 50, f.b)];
      if (!inLane(f.x, pd, 1.5) && !onRoad(f.x, pd, 1) && !reserved(f.x, pd, 1) && free(f.x, pd, 0.6, 0.6, 0.5)) {
        P.pylon.push({ x: f.x, d: pd }); obs.push({ kind: 'pylon', x: f.x, d: pd, rad: 0.45, h: 99 }); block(f.x, pd, 2.6, 0.8);
      }
      if (pts[1] > pd) for (const side of [-1, 1]) {
        const ax = f.x + side * 2.3, ay = height(f.x, pd) + 8.8, bd = pts[1], by = height(f.x, bd) + 8.8, pos = [];
        for (let k = 0; k <= 12; k++) { const t = k / 12; pos.push(ax, lerp(ay, by, t) - 0.9 * 4 * t * (1 - t), -lerp(pd, bd, t)); }
        const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.add(new THREE.Line(cg, matCable)); disposables.push(cg);
        for (let k = 0; k < 4; k++) chairs.push({ x: ax, ad: pd, ay, bd, by, dir: side, off: (k / 4 + f.ph) % 1 });
      }
    }
  }
  // villages: roads, dense houses (30% rideable chalets, the rest solid), church, fences, lamps, snowcat
  const { rw: HW, rd: HD } = HOUSE;
  const houseOk = (x, d) => Math.abs(x) < PLAY - HW - 1 && !nearFinish(d)
    && [[0, 0], [-HW, -HD], [HW, -HD], [-HW, HD], [HW, HD]].every(([ox, od]) => !onRoad(x + ox, d + od, 0.3))
    && free(x, d, HW, HD, 1.2) && coins.every(c => Math.abs(c.x - x) > HW + 1 || Math.abs(c.d - d) > HD + 1)
    && !inLane(x, d - HD, HW + 0.5) && !inLane(x, d, HW + 0.5) && !inLane(x, d + HD, HW + 0.5)
    && !nearRamp(x, d, HD) && !inAnyCrev(x, d, HD + 2) && !reserved(x, d, HD);
  const addHouse = (x, d, ride, lone) => { huts.push({ x, d, ride, lone }); block(x, d, HW, HD); };
  for (const z of new Set([zoneAt(d0), zoneAt(d0 + L / 2), zoneAt(d1 - 1)])) {
    if (!z || z.type !== VILLAGE) continue;
    const ma = Math.max(d0, z.a + 8), mb = Math.min(d1, z.b - 8);
    if (mb > ma) { roads.push([z.rx, ma, z.rx, mb]); block(z.rx, (ma + mb) / 2, RW / 2, (mb - ma) / 2); }
    const cross = z.cross.filter(c => c >= d0 && c < d1);
    for (const c of cross) { roads.push([-PLAY - 2, c, PLAY + 2, c]); block(0, c, PLAY + 2, RW / 2); }
    // church below the first cross road
    if (z.cross[0] >= d0 && z.cross[0] < d1) for (const s of [1, -1]) {
      const x = z.rx + s * (RW / 2 + CHURCH.hw + 2), d = z.cross[0] + RW / 2 + CHURCH.hd + 2;
      if (Math.abs(x) > PLAY - CHURCH.hw || boxInLane(x, d, CHURCH.hw, CHURCH.hd, 0, 0.5) || boxInLane(x, d - CHURCH.hd, CHURCH.hw, 1, 0, 0.5) || !free(x, d, CHURCH.hw, CHURCH.hd, 1)) continue;
      P.church.push({ x, d }); obs.push(boxObs('church', x, d, CHURCH.hw, CHURCH.hd, 0, 99)); block(x, d, CHURCH.hw, CHURCH.hd); break;
    }
    // snowcat parked by the main road near the bottom of the village
    if (z.b - 30 >= d0 && z.b - 30 < d1) for (const s of [1, -1]) {
      const x = z.rx + s * (RW / 2 + 2.2), d = z.b - 30;
      if (boxInLane(x, d, 1.5, 2, 0, 0.5) || !free(x, d, 1.5, 2, 0.5)) continue;
      P.snowcat.push({ x, d, ry: 0 }); obs.push(boxObs('snowcat', x, d, 1.5, 2.0, 0, 99)); block(x, d, 1.5, 2); break;
    }
    // houses along the cross roads and the main road
    for (const c of cross) for (let x = -PLAY + 6; x < PLAY - 4; x += 10 + r() * 3) for (const s of [-1, 1]) {
      const hx = x + (r() - 0.5) * 2, hd = c + s * (RW / 2 + 6 + r() * 1.5), ride = r() < 0.3;
      if (r() < 0.85 && houseOk(hx, hd)) addHouse(hx, hd, ride);
    }
    for (let d = ma + 3; d < mb - 2; d += 11 + r() * 3) for (const s of [-1, 1]) {
      const hx = z.rx + s * (RW / 2 + 6 + r() * 1.5), hd = d + (r() - 0.5) * 2, ride = r() < 0.3;
      if (r() < 0.85 && houseOk(hx, hd)) addHouse(hx, hd, ride);
    }
    // fences in short runs below the cross roads, lamps along the main road
    for (const c of cross) for (let x = -PLAY + 2; x < PLAY - 2; x += 4) {
      const fd = c + RW / 2 + 1.4;
      if (r() < 0.45 || inLane(x, fd, 2.6) || !free(x, fd, 2.1, 0.3, 0.3)) continue;
      P.fence.push({ x, d: fd }); obs.push(boxObs('fence', x, fd, 2.05, 0.12, 0, 0.6)); block(x, fd, 2.1, 0.3);
    }
    for (let d = ma + 6; d < mb; d += 18) for (const s of [-1, 1]) {
      const x = z.rx + s * (RW / 2 + 0.9);
      if (inLane(x, d, 1) || !free(x, d, 0.3, 0.3, 0.3)) continue;
      P.lamp.push({ x, d, ry: s > 0 ? Math.PI / 2 : -Math.PI / 2 }); obs.push({ kind: 'lamp', x, d, rad: 0.18, h: 99 }); block(x, d, 0.3, 0.3);
    }
  }
  // lone cabin in the open, half of them rideable
  if (r() < 0.45) {
    const x = rx(6), d = rd(), b = biome(x, d), ride = r() < 0.5;
    if (d > 140 && b <= PLAINS && houseOk(x, d)) addHouse(x, d, ride, true);
  }
  // rocks, and logs and stumps in forests (a hop clears logs and stumps)
  for (let k = 0; k < 8; k++) {
    const x = rx(4), d = rd(), b = biome(x, d);
    if (d < 120 || nearFinish(d) || r() > [0.1, 0.2, 0.3, 0][b] * (0.15 + 0.85 * diff) || inLane(x, d, 1.7) || onRoad(x, d, 2) || inAnyCrev(x, d, 3) || nearRamp(x, d, 2) || reserved(x, d, 1) || !free(x, d, 1, 1)) continue;
    const rr = 0.7 + r() * 0.5;
    rocks.push({ kind: 'rock', x, d, r: rr, rad: rr * 0.95, h: rr * 0.75 }); block(x, d, rr, rr);
  }
  for (let k = 0; k < 3; k++) {
    const x = rx(4), d = rd(), len = 3.5 + r() * 3, rad = 0.26 + r() * 0.12, a = (r() - 0.5) * 0.9;
    if (d < 150 || nearFinish(d) || biome(x, d) !== FOREST || r() > 0.25 + 0.5 * Math.min(1, diff) || boxInLane(x, d, len / 2, rad, a, 0.6) || nearRamp(x, d, len / 2) || reserved(x, d, 2) || !free(x, d, len / 2, len / 2, 0.5)) continue;
    P.log.push({ x, d, y: height(x, d) + rad * 0.7, ry: a, sx: len, sy: rad, sz: rad }); obs.push(boxObs('log', x, d, len / 2, rad + 0.05, a, 0.55)); block(x, d, len / 2, len / 2);
  }
  for (let k = 0; k < 3; k++) {
    const x = rx(4), d = rd();
    if (d < 120 || nearFinish(d) || biome(x, d) !== FOREST || r() > 0.5 || inLane(x, d, 1) || nearRamp(x, d, 1) || reserved(x, d, 1) || !free(x, d, 0.5, 0.5, 0.5)) continue;
    P.stump.push({ x, d, ry: r() * 6 }); obs.push({ kind: 'stump', x, d, rad: 0.4, h: 0.45 }); block(x, d, 0.5, 0.5);
  }
  // deer, they start walking when you come close
  if (d0 > 280 && r() < 0.4 * Math.min(1, diff + 0.2)) {
    const d = rd(), dir = r() < 0.5 ? -1 : 1, x0 = -dir * (PLAY + 4 + r() * 6), b = biome(-x0 * 0.5, d);
    if (!nearFinish(d) && b !== GLACIER && b !== VILLAGE) animals.push({ kind: 'deer', x0, x: x0, d, dir, sp: 3.5 + r() * 2.5, trig: false, t0: 0, rad: 0.8, h: 1.1 });
  }
  huts.forEach((h, k) => Object.assign(h, { kind: 'hut', rad: 5, h: 99, y0: height(h.x, h.d) + (h.ride ? 0 : HOUSE.lift), look: h.lone ? 3 : (k + i) % 3 }));
  obs.push(...rocks, ...huts);

  // trees, density depends on the biome; forests have clearings and lanes
  const clearOf = (x, d) => coins.every(c => Math.abs(c.x - x) > 2 || Math.abs(c.d - d) > 2) && free(x, d, 0.6, 0.6, 1.2)
    && !nearRamp(x, d, 3) && !inAnyCrev(x, d, 2.5) && !onRoad(x, d, 1.5) && !reserved(x, d, 0.5) && !gates.some(q => Math.abs(q.x - x) < 5 && Math.abs(q.d - d) < 4);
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
    if (world.finite && d > FIN - 6 && d < FIN + 60) continue; // open run-out after the finish
    if (!clearOf(x, d)) continue;
    trees.push({ x, d, s, ry });
  }
  for (const t of trees) obs.push({ kind: 'tree', x: t.x, d: t.d, rad: 0.3 * t.s + 0.12, h: 0.3 }); // trunk only, any jump clears it

  // terrain: glaciers icy blue, blue ice around crevasses, frozen lakes, darker banks along creeks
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
    let ice = 0;
    for (const c of crevs) ice = Math.max(ice, 1 - clamp(crevDist(c, x, d) / 8, 0, 1));
    if (ice > 0) { const e = ice * ice * (3 - 2 * ice) * 0.9; cr = lerp(cr, 0.22, e); cg = lerp(cg, 0.55, e); cb = lerp(cb, 0.9, e); }
    for (const c of near) {
      if (c.lake) { const f = lakeMask(c.lake, x, d); if (f > 0) { const w = 0.03 * Math.sin(x * 1.3 + d * 0.7); cr = lerp(cr, 0.66 + w, f); cg = lerp(cg, 0.82 + w, f); cb = lerp(cb, 0.93, f); } }
      if (c.mogul) { const m = c.mogul, f = clamp((m.r - Math.hypot(x - m.x, d - m.d)) / 4, 0, 1); if (f > 0) { const k = 1 + 0.09 * f * Math.sin(x * 0.85 + m.ph + 0.9) * Math.sin(d * 0.85 + 0.9); cr *= k; cg *= k; cb *= k; } } // bump shading
      if (c.creek) { const f = 1 - clamp(Math.abs(d - creekD(c.creek, x)) / 3, 0, 1); if (f > 0 && !onBridge(c.creek, x)) { cr = lerp(cr, 0.78, f * 0.5); cg = lerp(cg, 0.82, f * 0.5); cb = lerp(cb, 0.86, f * 0.5); } }
    }
    col[v * 3] = t * cr; col[v * 3 + 1] = t * cg; col[v * 3 + 2] = t * cb;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  const terrain = new THREE.Mesh(geo, matSnow); terrain.receiveShadow = true; g.add(terrain);
  disposables.push(geo);
  const addStrip = (sg, mat) => { const m = new THREE.Mesh(sg, mat); m.receiveShadow = true; g.add(m); disposables.push(sg); return m; };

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
  // creek water and its footbridges
  for (const c of [cell(i)]) if (c.creek) {
    const k = c.creek;
    for (let x = -EDGE; x < EDGE; x += 4) addStrip(stripGeo(x, creekD(k, x), x + 4, creekD(k, x + 4), 2.6, 0.22), matWater);
    for (const bx of k.bridges) P.bridge.push({ x: bx, d: creekD(k, bx), y: height(bx, creekD(k, bx)) });
  }
  if (huts.length) for (const part of HOUSE_PARTS) {
    const m = new THREE.InstancedMesh(part.geo, part.mat, huts.length);
    huts.forEach((h, k) => { m.setMatrixAt(k, m4.makeTranslation(h.x, h.y0, -h.d)); if (part.colors) m.setColorAt(k, part.colors[h.look]); });
    m.castShadow = true; m.receiveShadow = true; m.computeBoundingSphere(); g.add(m);
  }
  for (const [type, items] of Object.entries(P)) addInstances(g, PROPS[type], items, type !== 'gate');
  const chairMeshes = addInstances(g, PROPS.chair, chairs.map(ch => ({ x: ch.x, d: ch.ad, y: ch.ay })), false);
  for (const m of chairMeshes) { m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); }
  for (const rp of ramps) {
    const m = new THREE.Mesh(rampGeo, rp.lip ? matLip : matRamp); m.position.set(rp.x, height(rp.x, rp.d) - 0.05, -rp.d); m.rotation.set(-Math.atan(S), 0, 0, 'YXZ');
    m.scale.set(rp.w / 1.6, rp.h, rp.len / 4.5); m.castShadow = !rp.lip; m.receiveShadow = true; g.add(m);
    if (rp.lip) continue;
    const lip = rp.d + rp.len / 2; // poles at the lip, coloured by size
    for (const s of [-1, 1]) { const px = rp.x + s * (rp.w + 0.15), p = new THREE.Mesh(poleGeo, rp.mat); p.scale.y = 0.8 + rp.size * 0.4; p.position.set(px, height(px, lip) + 0.8 * p.scale.y, -lip); g.add(p); }
  }
  for (const a of animals) { const dm = makeDeer(); a.mesh = dm.g; a.legs = dm.legs; a.mesh.rotation.y = a.dir > 0 ? 0 : Math.PI; g.add(a.mesh); obs.push(a); }
  for (const c of coins) { c.mesh = new THREE.Mesh(coinGeo, matCoin); c.mesh.position.set(c.x, height(c.x, c.d) + 1.0, -c.d); c.mesh.rotation.y = c.d; g.add(c.mesh); }
  if (world.finite && FIN >= d0 && FIN < d1) addFinish(g, disposables);
  scene.add(g);
  chunks.set(i, { i, g, obs, ramps, animals, coins, crevs, huts, gates, chairs, chairMeshes, creek: cell(i).creek, disposables });
}
// move the chairs along their cables (2.2 m/s, up on one side, down on the other)
function updateChunkAnims(time) {
  const it = { x: 0, d: 0, y: 0 };
  for (const c of chunks.values()) {
    if (!c.chairs.length) continue;
    c.chairs.forEach((ch, k) => {
      const len = ch.bd - ch.ad, u = (((ch.off + ch.dir * time * 2.2 / len) % 1) + 1) % 1;
      it.x = ch.x; it.d = lerp(ch.ad, ch.bd, u); it.y = lerp(ch.ay, ch.by, u) - 0.9 * 4 * u * (1 - u);
      for (const m of c.chairMeshes) m.setMatrixAt(k, itemMatrix(it));
    });
    for (const m of c.chairMeshes) m.instanceMatrix.needsUpdate = true;
  }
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

export { chunks, stripGeo, crevDist, addCrevasse, inCrevasse, onSnowBridge, inBox, buildChunk, addFinish, disposeChunk, ensureChunks, resetChunks, updateChunkAnims };
