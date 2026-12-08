import * as THREE from 'three';
import { HOUSE, HOUSE_TYPES, roofOff } from './houses.js';
import { makeDeer, makeNpcSkier, makeSnowmobile } from './movers.js';
import { CAR_COLORS, CAR_TYPES, CHURCH, PROPS, matCable, matLip, matSnowBridge, matWater } from './props.js';
import { matKerb, matZebra, flagGeo, lipStripeGeo, RAMP_MATS, TREES, coinGeo, coinStarGeo, matCoinStar, finishBannerGeo, finishBannerMats, finishPostGeo, matCap, matCoin, matFinish, matPiste, matRamp, matRed, matRoad, matRock, matSnow, STD, poleGeo, rampGeo, rockCapGeo, rockGeo, scene } from './render.js';
import { clamp, lerp, rngFor } from './util.js';
import { RAIL_H, forkAt, forkSide, ridgeHalf, baseSpeedAt, laneHalf, piecesIn, rampLaunchV, slopeSpeed, cliffNear, evenAt, secEdges, slopeAt, laneX, EDGE, FIN, FOREST, GLACIER, L, PISTE_W, PORTAL_X, crossRoadNear, innOf, rampZone, rampsOf, PLAINS, PLAY, RW, S, VILLAGE, biome, boxInLane, cell, crevDist, creekD, difficulty, height, inLane, lakeMask, liftsIn, nearFinish, onBridge, onRoad, pisteMask, smooth, wallLiftsIn, world, zoneAt } from './world.js';
// ---------- chunks ----------
const chunks = new Map();
// flat ribbon from (ax,ad) to (bx,bd), w wide, draped yo above the terrain; u runs along the ribbon in units of uScale metres
function stripGeo(ax, ad, bx, bd, w, yo, uScale = 1, cols = 1) {
  const len = Math.hypot(bx - ax, bd - ad) || 1, n = Math.max(1, Math.ceil(len / 2));
  const nx = -(bd - ad) / len, nd = (bx - ax) / len, pos = [], uv = [], idx = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, cx = ax + (bx - ax) * t, cd = ad + (bd - ad) * t;
    for (let j = 0; j <= cols; j++) { const s = j / cols * 2 - 1, x = cx + nx * w / 2 * s, d = cd + nd * w / 2 * s; pos.push(x, height(x, d) + yo, -d); uv.push(t * len / uScale, j / cols); }
  }
  for (let k = 0; k < n; k++) for (let j = 0; j < cols; j++) { const a = k * (cols + 1) + j, b = a + cols + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere(); return g;
}
// A crevasse is a hole in the terrain: the opening (draped on the snow) writes a stencil value, then the inside of a box
// reaching down is drawn only where that value is set. Back faces of a convex box never overlap, so no depth test is needed.
let crevRef = 0;
function addCrevasse(g, disposables, c, signs) {
  const ref = (crevRef++ % 254) + 1, ex = c.ca * c.len / 2, ed = c.sa * c.len / 2;
  const maskGeo = stripGeo(c.x - ex, c.d - ed, c.x + ex, c.d + ed, c.wid, 0.03);
  const maskMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4,
    stencilWrite: true, stencilRef: ref, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
  const mask = new THREE.Mesh(maskGeo, maskMat); mask.renderOrder = 1; g.add(mask);
  let top = -Infinity;
  for (const s of [-1, 1]) for (const q of [-1, 1]) { const x = c.x + s * ex - q * c.sa * c.wid / 2, d = c.d + s * ed + q * c.ca * c.wid / 2; top = Math.max(top, height(x, d)); }
  const depth = 7 + c.wid * 2, box = new THREE.BoxGeometry(c.len, depth, c.wid, 1, 10, 1).toNonIndexed();
  // drop the top face; walls go from dark blue ice at the top to black at the bottom, so the opening reads as a slit
  const bp = box.attributes.position, bn = box.attributes.normal, keep = [], colors = [];
  for (let v = 0; v < bp.count; v++) {
    if (bn.getY(v) > 0.5) continue;
    const y = bp.getY(v), e = ((y + depth / 2) / depth) ** 4;
    keep.push(bp.getX(v), y, bp.getZ(v));
    colors.push(lerp(0.0, 0.05, e), lerp(0.01, 0.2, e), lerp(0.03, 0.34, e));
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
  // one orange warning sign uphill of the crevasse, facing the rider; no collision, you can ride through it
  const off = c.wid / 2 + 3.5;
  signs.push({ x: c.x + c.sa * off, d: c.d - c.ca * off });
}
// local crevasse coordinates: lx along its length, ld across
function crevLocal(c, x, d) { const dx = x - c.x, dd = d - c.d; return [dx * c.ca + dd * c.sa, -dx * c.sa + dd * c.ca]; }
function inCrevasse(c, x, d, m = 0) { const [lx, ld] = crevLocal(c, x, d); return Math.abs(lx) < c.len / 2 + m && Math.abs(ld) < c.wid / 2 + m; }
const onSnowBridge = (c, x, d) => c.bridge && Math.abs(crevLocal(c, x, d)[0] - c.bridge.t) < c.bridge.w / 2;
// rotated box obstacle (logs, fences, church, snowcat); a = angle of the local x axis in the (x, d) plane
function boxObs(kind, x, d, hw, hd, a, h) { return { kind, shape: 'box', x, d, hw, hd, ca: Math.cos(a), sa: Math.sin(a), h, rad: Math.hypot(hw, hd) }; }
function inBox(o, x, d, m = 0) { const dx = x - o.x, dd = d - o.d; return Math.abs(dx * o.ca + dd * o.sa) < o.hw + m && Math.abs(-dx * o.sa + dd * o.ca) < o.hd + m; }
// 0..1: how much a point on a valley side is a rock step rather than a snowy bench or slope (steeper than the wall itself)
function cliffFrom(x, hx, hd) {
  const ax = Math.abs(x);
  if (ax < PLAY + 6) return 0;
  return smooth((Math.hypot(hx, hd) - Math.hypot(0.08 * (ax - PLAY + 6), S) - 0.45) / 0.3);
}
const cliffAt = (x, d) => cliffFrom(x, height(x + 0.5, d) - height(x - 0.5, d), height(x, d + 0.5) - height(x, d - 0.5));
// valley-side inn of a wall lift (world.js innOf): outward of the lift line, uphill of its top station, on a terrace
const INN = { s: 1.45, sx: 1.4 };
// snow surfaces on obstacles: top(x, d) = height of the snow above the terrain at (x, d), -1 when not over it.
// The physics lands and rides on them like on house roofs (main.js surfaceAt) and only collides below them.
function withTop(o, f) { o.y0 = height(o.x, o.d); o.top = (x, d) => f(o, x, d); return o; }
// small things (rocks, logs, stumps) are a bump of height H that follows the snow, so they are as high on the uphill side
const roundTop = H => (o, x, d) => Math.hypot(x - o.x, d - o.d) < o.rad + 0.35 ? H : -1;
const boxTop = H => (o, x, d) => inBox(o, x, d, 0.35) ? H : -1;
// big rocks: a snow drift on the uphill side rises from the slope (0 at the uphill rim) to the flat snowy top H, so you
// can ride onto a rock without a hop; its sides and the downhill face are rock (hit them below the snow and you crash)
const DRIFT_UP = 1.6; // the drift reaches the top 0.6 of the hit radius below the centre
function driftTop(o, x, d) {
  const R = o.rad + 0.35, lx = x - o.x, lz = d - o.d;
  if (Math.hypot(lx, lz) >= R) return -1;
  const rim = -Math.sqrt(R * R - lx * lx); // the uphill edge of the rock at this x: the drift starts at 0 there
  const u = clamp((lz - rim) / (DRIFT_UP * R), 0, 1);
  return o.h * u * u * (3 - 2 * u);
}
// small boulders: a round snowy dome (0 at the rim), you ride over them like a bump
const domeTop = (o, x, d) => { const R = o.rad + 0.35, q = Math.hypot(x - o.x, d - o.d) / R; return q >= 1 ? -1 : o.h * (1 - q * q); };
// the drifts of a chunk's rocks as one mesh, following the snow exactly where the physics rides (driftTop)
const matDrift = STD(0xf3f6fa, { roughness: 0.9 });
function driftGeo(list) {
  const NR = 8, NS = 24, pos = [], idx = [];
  for (const o of list) {
    const R = o.rad + 0.35, base = pos.length / 3;
    const vis = (x, d, rr) => Math.max(0, driftTop(o, x, d)) + 0.05 - 0.3 * smooth((rr - (R - 0.4)) / 0.4); // the rim sinks into the snow / drapes over the rock
    pos.push(o.x, height(o.x, o.d) + vis(o.x, o.d, 0), -o.d);
    for (let k = 1; k <= NR; k++) for (let j = 0; j < NS; j++) {
      const rr = R * k / NR - (k === NR ? 0.02 : 0), a = j / NS * Math.PI * 2, x = o.x + Math.cos(a) * rr, d = o.d + Math.sin(a) * rr;
      pos.push(x, height(x, d) + vis(x, d, rr), -d);
    }
    for (let j = 0; j < NS; j++) idx.push(base, base + 1 + (j + 1) % NS, base + 1 + j);
    for (let k = 1; k < NR; k++) for (let j = 0; j < NS; j++) {
      const a = base + 1 + (k - 1) * NS + j, b = base + 1 + (k - 1) * NS + (j + 1) % NS, c = a + NS, e = b + NS;
      idx.push(a, b, e, a, e, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  if (pos.length && g.attributes.normal.getY(0) < 0) { for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]]; g.setIndex(idx); g.computeVertexNormals(); }
  return g;
}
// church: snowy roof sloping down to both sides (nave along the slope), the tower at the uphill end stays solid
function churchTop(o, x, d) {
  const lx = Math.abs(x - o.x), lz = o.d - d;
  if (lx > CHURCH.hw + 0.35 || Math.abs(lz) > CHURCH.hd + 0.35) return -1;
  if (lx < 1.5 && lz > 2.7 && lz < 5.7) return 99;
  return o.y0 + Math.max(6, 9.3 - 0.932 * lx) - height(x, d);
}
// car: the cab roof, else the bonnet / boot; it moves (o.x follows carX), the road under it is level (+0.06: the car
// sits that much above the road, see updateChunkAnims)
function carTop(o, x, d) {
  if (!inBox(o, x, d, 0.35)) return -1;
  const T = CAR_TYPES[o.type], lx = (x - o.x) * o.dir;
  return 0.06 + (Math.abs(lx - T.cabX) < T.cabL / 2 + 0.1 ? T.roof : T.body);
}
// snowcat: tracks, bonnet, cab roof
function snowcatTop(o, x, d) {
  const lx = Math.abs(x - o.x), lz = o.d - d;
  let t = -1;
  if (lx < 1.85 && Math.abs(lz) < 2.35) t = 0.9; // tracks, out to the edge of its hit box so you cannot clip them
  if (lx < 1.45 && lz > -2.05 && lz < -1.75) t = 1.25;
  if (lx < 1.15 && Math.abs(lz) < 1.5) t = 1.9;
  if (lx < 0.95 && lz > -0.25 && lz < 1.25) t = 2.83;
  return t < 0 ? -1 : o.y0 + t - height(x, d);
}
// instanced parts; items have { x, d, y?, ry?, sx?, sy?, sz?, color? }
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler();
function itemMatrix(it, m = _m) {
  _q.setFromEuler(_e.set(it.rx || 0, it.ry || 0, it.rz || 0)); _s.set(it.sx || 1, it.sy || it.sx || 1, it.sz || it.sx || 1);
  return m.compose(_p.set(it.x, it.y ?? height(it.x, it.d), -it.d), _q, _s);
}
// ---------- shared instance pools ----------
// One InstancedMesh per (geometry, material, shadow) for all loaded chunks, so the number of draw calls does not grow
// with the number of chunks. A chunk takes slots while it is loaded and gives them back when it is unloaded.
const pools = new Map(), _hidden = new THREE.Matrix4().makeScale(0, 0, 0);
let building = null; // handles of the chunk that is being built, so it can free them later
// Detail levels: chunks around the rider get full terrain detail and shadows from trees, rocks and houses;
// the others (ahead, up to the fog) are coarser and cast no shadows. A chunk switches when the rider gets close.
let focusD = 0; const NEAR = 90;
const focusNear = i => Math.abs(i * L + L / 2 - focusD) < NEAR;
// trees, rocks and houses: re-registered with or without shadows when the level changes
function addTiered(tiered, parts, items) {
  const keep = building; building = null;
  const rec = { parts, items, handles: addInstances(null, parts, items, tiered.near) };
  building = keep; tiered.recs.push(rec);
}
function setDetail(c, near) {
  if (c.tiered.near === near) return;
  c.tiered.near = near;
  for (const rec of c.tiered.recs) { freeHandles(rec.handles); rec.handles = addInstances(null, rec.parts, rec.items, near); }
  const old = c.terrain.geometry; c.terrain.geometry = terrainGeo(c.i, near ? 1 : 2); old.dispose();
}
function growPool(p, cap) {
  const m = new THREE.InstancedMesh(p.part.geo, p.part.mat, cap);
  m.castShadow = p.shadow; m.receiveShadow = true;
  m.frustumCulled = false; // spans all loaded chunks
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.count = 0;
  if (p.mesh) {
    m.instanceMatrix.array.set(p.mesh.instanceMatrix.array);
    if (p.mesh.instanceColor) { m.setColorAt(0, new THREE.Color()); m.instanceColor.array.set(p.mesh.instanceColor.array); }
    m.count = p.mesh.count; scene.remove(p.mesh); p.mesh.dispose();
  }
  p.mesh = m; p.cap = cap; scene.add(m);
}
function poolFor(part, shadow) {
  const key = part.geo.uuid + part.mat.uuid + (shadow ? ':s' : '');
  let p = pools.get(key);
  if (!p) { p = { part, shadow, mesh: null, cap: 0, used: 0, free: [] }; growPool(p, 64); pools.set(key, p); }
  return p;
}
function allocSlot(p) {
  if (p.free.length) return p.free.pop();
  if (p.used >= p.cap) growPool(p, p.cap * 2);
  p.mesh.count = p.used + 1;
  return p.used++;
}
const markDirty = p => { p.mesh.instanceMatrix.needsUpdate = true; if (p.mesh.instanceColor) p.mesh.instanceColor.needsUpdate = true; };
// items have { x, d, y?, rx?, ry?, rz?, sx?, sy?, sz?, color? }; returns one handle { p, slots } per part
function addInstances(g, parts, items, shadow = true) {
  if (!items.length) return [];
  return parts.map(part => {
    const p = poolFor(part, shadow), slots = [];
    for (const it of items) {
      const k = allocSlot(p); slots.push(k);
      p.mesh.setMatrixAt(k, itemMatrix(it)); if (part.colors) p.mesh.setColorAt(k, part.colors[it.color || 0]);
    }
    markDirty(p);
    const h = { p, slots }; if (building) building.push(h); return h;
  });
}
function freeHandles(handles) {
  for (const h of handles) { for (const k of h.slots) { h.p.mesh.setMatrixAt(k, _hidden); h.p.free.push(k); } markDirty(h.p); }
}

// terrain of chunk i: glaciers icy blue, blue ice around crevasses, frozen lakes, darker banks along creeks.
// step 1 = full detail (near the rider), 2 = half the grid in each direction (far chunks, a quarter of the triangles)
function terrainGeo(i, step) {
  const d0 = i * L, crevs = cell(i).crevs, near = [cell(i - 1), cell(i), cell(i + 1)];
  // terrain: glaciers icy blue, blue ice around crevasses, frozen lakes, darker banks along creeks
  const NX = 128 / step, NZ = 48 / step, gx = 2 * EDGE / NX, gz = L / NZ, W = NX + 3;
  const geo = new THREE.PlaneGeometry(2 * EDGE, L, NX, NZ);
  geo.rotateX(-Math.PI / 2);
  // heights once per grid point, with a one-cell border so normals (central differences) match across chunk seams
  const H = new Float32Array(W * (NZ + 3));
  for (let j = -1; j <= NZ + 1; j++) for (let k = -1; k <= NX + 1; k++) H[(j + 1) * W + k + 1] = height(-EDGE + k * gx, d0 + j * gz);
  const pos = geo.attributes.position, nrm = geo.attributes.normal, col = new Float32Array(pos.count * 3);
  for (let v = 0; v < pos.count; v++) {
    const x = pos.getX(v), d = d0 + L / 2 - pos.getZ(v), k = Math.round((x + EDGE) / gx) + 1, j = Math.round((d - d0) / gz) + 1, at = j * W + k;
    pos.setXYZ(v, x, H[at], -d);
    const hx = (H[at + 1] - H[at - 1]) / (2 * gx), hd = (H[at + W] - H[at - W]) / (2 * gz), len = Math.hypot(hx, 1, hd);
    nrm.setXYZ(v, -hx / len, 1 / len, hd / len);
    const t = 0.955 + 0.045 * Math.sin(x * 0.3 + d * 0.17) * Math.sin(d * 0.05 - x * 0.11);
    // snow is not plain white: a cool light blue-grey with large bluish shadow patches and faint wind streaks along the
    // fall line, so trees, houses, ramps and the skier stand out
    const patch = smooth(0.5 + 0.75 * Math.sin(x * 0.21 + Math.sin(d * 0.05) * 1.5 + world.p[2] * 3) * Math.sin(d * 0.13 + x * 0.05 + world.p[3] * 3)); // drifts ~25 m
    const fine = 0.5 + 0.5 * Math.sin(x * 0.19 + d * 0.11 + world.p[5]) * Math.sin(d * 0.17 - x * 0.13); // smaller drifts
    const streak = 0.5 + 0.5 * Math.sin(x * 0.42 + 2.5 * Math.sin(d * 0.035 + world.p[4] * 3));
    const sh = patch * 0.85 + fine * 0.2; // 0 = bright snow, ~1 = blue shadowed snow
    let cr = lerp(0.95, 0.42, sh) - 0.12 * streak, cg = lerp(0.965, 0.47, sh) - 0.1 * streak, cb = lerp(1, 0.68, sh) - 0.05 * streak; // linear colours (tone mapping brightens them) // blue-grey, not the cyan of glacier ice
    if (Math.abs(x) < PLAY && biome(x, d) === GLACIER && !nearFinish(d)) { cr = 0.62; cg = 0.83; cb = 0.98; }
    const fs = forkSide(x, d);
    if (fs === 'fast') { cr = 0.62; cg = 0.8; cb = 0.96; } else if (fs === 'safe') { cr = 0.99; cg = 0.995; cb = 1; } // ice / fresh powder
    const face = Math.abs(x) < PLAY + 8 ? smooth((-hd - 0.75) / 0.4) : 0; // cliff faces in the slope: snowy rock
    if (face > 0) { cr = lerp(cr, 0.36, face); cg = lerp(cg, 0.37, face); cb = lerp(cb, 0.42, face); }
    const rock = cliffFrom(x, hx, hd);
    if (rock > 0) {
      const z = zoneAt(d), n = 0.9 + 0.15 * Math.sin(x * 1.7 + d * 0.9) * Math.sin(d * 1.3 - x * 0.6), ice = z && z.type === GLACIER;
      cr = lerp(cr, (ice ? 0.5 : 0.34) * n, rock); cg = lerp(cg, (ice ? 0.7 : 0.33) * n, rock); cb = lerp(cb, (ice ? 0.86 : 0.35) * n, rock);
    }
    for (const c of crevs) {
      const cd = crevDist(c, x, d), halo = 1 - clamp(cd / 7, 0, 1), edge = 1 - clamp(cd / 2.5, 0, 1);
      if (halo > 0) { const e = halo * halo * 0.35; cr = lerp(cr, 0.4, e); cg = lerp(cg, 0.66, e); cb = lerp(cb, 0.92, e); }
      if (edge > 0) { const e = edge * edge * 0.85; cr = lerp(cr, 0.36, e); cg = lerp(cg, 0.5, e); cb = lerp(cb, 0.64, e); } // shadowed lip
    }
    for (const c of near) {
      if (c.lake) { const f = lakeMask(c.lake, x, d); if (f > 0) { const w = 0.03 * Math.sin(x * 1.3 + d * 0.7); cr = lerp(cr, 0.66 + w, f); cg = lerp(cg, 0.82 + w, f); cb = lerp(cb, 0.93, f); } }
      if (c.mogul) { const m = c.mogul, f = clamp((m.r - Math.hypot(x - m.x, d - m.d)) / 4, 0, 1); if (f > 0) { const k = 1 + 0.09 * f * Math.sin(x * 0.85 + m.ph + 0.9) * Math.sin(d * 0.85 + 0.9); cr *= k; cg *= k; cb *= k; } } // bump shading
      if (c.creek) { const f = 1 - clamp(Math.abs(d - creekD(c.creek, x)) / 3, 0, 1); if (f > 0 && !onBridge(c.creek, x)) { cr = lerp(cr, 0.78, f * 0.5); cg = lerp(cg, 0.82, f * 0.5); cb = lerp(cb, 0.86, f * 0.5); } }
    }
    col[v * 3] = t * cr; col[v * 3 + 1] = t * cg; col[v * 3 + 2] = t * cb;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  return geo;
}
// everything on the slope is drawn this much bigger than the base models; sizes are rolled with it, so hitboxes match
const AS = 1.5, HOUSE_SCALE = 1.3, COIN_SCALE = 0.9;
const matIceRamp = STD(0xa9dcf5, { roughness: 0.2, metalness: 0.1, emissive: 0x123a55, emissiveIntensity: 0.3 }); // frozen falls kicker
// rocks: the dodecahedron is only 0.8 of its radius wide between its corners and sinks into the slope on the uphill
// side, so the hit circle is a bit smaller than the drawn radius (plus 0.35 m for the skier). Big rocks are at most
// ROCK_TOP high: a hop (1.4 m, landing assist 0.3 m) gets you on top.
const ROCK_HIT = 0.72, ROCK_TOP = 1.3;
// traffic: cars loop through the tunnels; their position is a function of the run time, so ghosts and tests replay it
const CAR_SPAN = 2 * PORTAL_X + 12, traffic = { on: true };
function carX(cr, t) {
  if (!traffic.on) return 999;
  const u = (((t * cr.sp + cr.off) % CAR_SPAN) + CAR_SPAN) % CAR_SPAN;
  return cr.dir * (u - CAR_SPAN / 2);
}
function buildChunk(i) {
  building = [];
  // Obstacle density is the same along the whole run (only the first ~120 m stay open); jump sizes come from rampsOf.
  const r = rngFor(world.seed + ':c' + i), d0 = i * L, d1 = d0 + L;
  const coins = [], obs = [], ramps = [], animals = [], trees = [], huts = [], rocks = [], wallRocks = [], roads = [], cars = [], gates = [], chairs = [], inns = [];
  const P = { lamp: [], log: [], stump: [], fence: [], snowcat: [], serac: [], pylon: [], gate: [], bridge: [], church: [], icespike: [], warnsign: [], portal: [], pistepole: [], barrier: [], station: [], plinth: [], net: [], cannon: [], sign: [], snowman: [], rail: [], railpost: [], parkflag: [], icicle: [] };
  const g = new THREE.Group(), disposables = [];
  const rx = m => (r() * 2 - 1) * (PLAY - m), rd = () => d0 + r() * L;
  // rectangles already taken, used for spacing
  const blockers = [];
  // buildings stay fully inside their chunk: spacing is only checked within a chunk, and neighbours are built in any order
  const inChunk = (d, hd) => d - hd > d0 + 0.5 && d + hd < d1 - 0.5;
  const free = (x, d, hw, hd, m = 0) => blockers.every(b => Math.abs(b.x - x) > b.hw + hw + m || Math.abs(b.d - d) > b.hd + hd + m);
  const block = (x, d, hw, hd) => blockers.push({ x, d, hw, hd });
  // lakes and creeks stay clear of obstacles
  const near = [cell(i - 1), cell(i), cell(i + 1)];
  const reserved = (x, d, m = 0) => cliffNear(d, m) || near.some(c => (c.lake && lakeMask(c.lake, x, d) > 0) || (c.creek && Math.abs(d - creekD(c.creek, x)) < 2.6 + m));

  // ramps (the only place for tricks besides wind lips and roofs) come from the cells; their landing zones reach up to
  // ~125 m downhill, so this chunk keeps clear of the ramps of the three cells above it too
  ramps.push(...rampsOf(i));
  const zoneRamps = [i - 3, i - 2, i - 1, i, i + 1].flatMap(k => rampsOf(k));
  const nearRamp = (x, d, m) => zoneRamps.some(o => rampZone(o, x, d, m, o.land)); // low obstacles: typical landing area
  const nearRampTall = (x, d, m) => zoneRamps.some(o => rampZone(o, x, d, m)); // tall ones: whole flight at top speed
  // glaciers: crevasses (some with snow bridges) come from the cells, the terrain already sags around them
  const crevs = cell(i).crevs;
  for (const c of crevs) block(c.x, c.d, c.len / 2 + 1, c.wid / 2 + 3); // incl. room for the warning sign

  const inAnyCrev = (x, d, m) => crevs.some(c => inCrevasse(c, x, d, m));
  for (let k = 0; k < 4; k++) { // seracs
    const x = rx(4), d = rd(), rad = (1 + r() * 1.2) * AS, hgt = (2.5 + r() * 3.5) * AS, ry = r() * 6;
    if (biome(x, d) !== GLACIER || r() > 0.55 || inLane(x, d, rad + 0.6) || !free(x, d, rad, rad, 1) || nearRampTall(x, d, rad)) continue;
    P.serac.push({ x, d, y: height(x, d) - 0.4, ry, sx: rad, sy: hgt / 1.6, sz: rad * 0.8 }); obs.push({ kind: 'serac', x, d, rad: rad * 0.85, h: 99 }); block(x, d, rad, rad);
  }
  const pieces = piecesIn(d0, d1);
  // highlight "Ice canyon": seracs wall in a safe lane on both sides, every ~6 m
  for (const p of pieces) if (p.type === 'Ice canyon') for (let d = Math.max(d0 + 1, p.a); d < Math.min(d1 - 1, p.a + p.len); d += 5.5 + r() * 1.5) for (const side of [-1, 1]) {
    const rad = (0.8 + r() * 0.4) * AS, hgt = (3 + r() * 3) * AS, x = laneX(p.k, d) + side * (laneHalf(d) + 1.4 + rad);
    if (Math.abs(x) > PLAY - 1 || inLane(x, d, rad + 0.6) || inAnyCrev(x, d, rad + 1) || !free(x, d, rad, rad, 0.2)) continue;
    P.serac.push({ x, d, y: height(x, d) - 0.4, ry: r() * 6, sx: rad, sy: hgt / 1.6, sz: rad * 0.8 }); obs.push({ kind: 'serac', x, d, rad: rad * 0.85, h: 99 }); block(x, d, rad, rad);
  }
  // ice spikes: big shard clusters (solid) and knee-high spike fields (hop over them) on glaciers ...
  const addSpike = (x, d, big) => {
    const rad = (big ? 1 + r() * 0.6 : 0.6 + r() * 0.3) * AS, hgt = big ? (1.4 + r() * 1.1) * AS : 0.25 + r() * 0.1; // small fields stay knee-high, a hop clears them
    if (inLane(x, d, rad + 0.6) || inAnyCrev(x, d, rad + 1.5) || nearRampTall(x, d, rad) || onRoad(x, d, rad) || !free(x, d, rad, rad, 0.6) || !inChunk(d, rad)) return;
    P.icespike.push({ x, d, y: height(x, d) - 0.1, ry: r() * 6.28, sx: rad, sy: hgt, sz: rad });
    obs.push({ kind: 'icespike', x, d, rad: rad * 0.8, h: big ? 99 : hgt * 1.6 }); block(x, d, rad, rad);
  };
  for (let k = 0; k < 9; k++) {
    const x = rx(3), d = rd(), big = r() < 0.45;
    if (d > 150 && !nearFinish(d) && biome(x, d) === GLACIER && r() < 0.75) addSpike(x, d, big);
  }
  // ... and small ones around the rims of frozen lakes
  const lake = cell(i).lake;
  if (lake) for (let k = 0; k < 7; k++) {
    const a = r() * Math.PI * 2, f = 1.15 + r() * 0.25, x = lake.x + Math.cos(a) * lake.rx * f, d = lake.d + Math.sin(a) * lake.rd * f;
    if (Math.abs(x) < PLAY - 2 && lakeMask(lake, x, d) === 0) addSpike(x, d, r() < 0.25);
  }
  // coins: at most one line per chunk, kept fully inside it, so two lines never lie on top of each other
  if (r() < 0.55 && !pieces.some(p => p.type === 'Hollow way')) {
    const n = 5 + Math.floor(r() * 4), len = (n - 1) * 3.2, x = rx(6), cd = d0 + 3 + r() * (L - 6 - len), ph = r() * 6.28;
    for (let q = 0; q < n; q++) { const d = cd + q * 3.2, cx = x + Math.sin(q * 0.7 + ph) * 1.6; if (d >= 25 && !inAnyCrev(cx, d, 1.5)) coins.push({ x: cx, d }); }
  }
  // slalom gates on snow fields: five gates zig-zagging down, pass between the flags for a boost
  if (d0 > 200 && !nearFinish(d1) && r() < 0.3) {
    const x0 = rx(14);
    if (biome(x0, d0 + 30) === PLAINS && !zoneAt(d0) && !zoneAt(d1))
      for (let k = 0; k < 5; k++) { const gx = x0 + (k % 2 ? 4 : -4), gd = d0 + 8 + k * 10; gates.push({ x: gx, d: gd, w: 2.2, passed: false }); for (const s of [-1, 1]) P.gate.push({ x: gx + s * 2.2, d: gd, color: k % 2 }); }
  }
  // highlight "Fork": a ridge of big boulders down the middle; coins on the fast side after the kicker
  for (const p of pieces) if (p.type === 'Fork') {
    for (let d = p.a + 5; d < p.a + p.len - 5; d += 2.4) {
      if (d < d0 || d >= d1) continue;
      const rr = Math.max(0.9, ridgeHalf(p, d) + 0.3), x = p.xr + (r() - 0.5) * 0.8;
      rocks.push({ kind: 'rock', x, d, r: rr, rad: rr * ROCK_HIT, h: 99, ridge: true }); block(x, d, rr, rr);
    }
    for (let d = p.a + 50; d < p.a + p.len - 8; d += 3.2) if (d >= d0 && d < d1) {
      const x = p.xr + p.risky * (ridgeHalf(p, d) + 4.5 + Math.sin(d * 0.3) * 1.2);
      if (Math.abs(x) < PLAY - 1) coins.push({ x, d, kind: 'fork' });
    }
    if (p.a + 1 >= d0 && p.a + 1 < d1) P.warnsign.push({ x: p.xr, d: p.a + 1 }); // marks the tip of the ridge
  }
  // highlight "Funpark": rails (rideable bars 0.8 m high: hop on, grind down) and park flags at the start; coins over the rails
  for (const p of pieces) if (p.type === 'Funpark') {
    for (const rl of p.rails) {
      const mid = (rl.d0 + rl.d1) / 2;
      if (mid < d0 || mid >= d1) continue;
      for (let d = rl.d0; d < rl.d1; d += 1) { const h1 = height(rl.x, d), h2 = height(rl.x, d + 1); P.rail.push({ x: rl.x, d: d + 0.5, y: (h1 + h2) / 2, rx: -Math.atan(h1 - h2) }); }
      for (let d = rl.d0 + 0.6; d <= rl.d1 - 0.5; d += 3) P.railpost.push({ x: rl.x, d });
      obs.push(withTop({ ...boxObs('rail', rl.x, mid, 0.22, (rl.d1 - rl.d0) / 2, 0, RAIL_H), rail: rl }, boxTop(RAIL_H)));
      for (let d = rl.d0 + 2; d < rl.d1 - 1; d += 2.5) coins.push({ x: rl.x, d, y: height(rl.x, d) + RAIL_H + 1.1, kind: 'rail' });
    }
    const fd = p.a + 2;
    if (fd >= d0 && fd < d1) for (const s of [-1, 1]) { const fx = p.x + s * 5.5; if (!inLane(fx, fd, 0.6)) P.parkflag.push({ x: fx, d: fd, color: s < 0 ? 0 : 1 }); }
  }
  // highlight "Couloir": boulders on the rock walls, rubble from rockfall beside the lane (hop it), warning signs at the top
  for (const p of pieces) if (p.type === 'Couloir') {
    for (let d = p.a + 8; d < p.a + p.len - 6; d += 5 + r() * 3) {
      if (d < d0 || d >= d1) continue;
      for (const side of [-1, 1]) {
        const rr = 0.9 + r() * 0.8, x = laneX(p.k, d) + side * (laneHalf(d) + 3.6 + r() * 2.5);
        if (Math.abs(x) > PLAY - 1 || inLane(x, d, rr + 0.8) || !free(x, d, rr, rr, 0.3)) continue;
        rocks.push({ kind: 'rock', x, d, r: rr, rad: rr * ROCK_HIT, h: 99 }); block(x, d, rr, rr);
      }
      if (r() < 0.45) { // rubble: a small snowy boulder at the edge of the gully
        const rr = 0.45 + r() * 0.2, side = r() < 0.5 ? -1 : 1, x = laneX(p.k, d) + side * (laneHalf(d) + 1 + r() * 1.4);
        if (!inLane(x, d, rr + 0.6) && free(x, d, rr, rr, 0.2)) { rocks.push(withTop({ kind: 'rock', x, d, r: rr, rad: rr * ROCK_HIT, h: rr * 0.6 }, domeTop)); block(x, d, rr, rr); }
      }
    }
    if (p.a + 2 >= d0 && p.a + 2 < d1) for (const side of [-1, 1]) P.warnsign.push({ x: laneX(p.k, p.a + 2) + side * (laneHalf(p.a + 2) + 1.5), d: p.a + 2 });
  }
  // highlight "Frozen falls": icicle columns line the run-in to the ice kicker on both sides
  for (const p of pieces) if (p.type === 'Frozen falls') {
    const rp = p.ramps[0];
    for (let d = p.a + 4; d < rp.d - rp.len / 2 - 2; d += 4.5 + r() * 2) {
      if (d < d0 || d >= d1) continue;
      for (const side of [-1, 1]) {
        const rad = 0.7 + r() * 0.4, hgt = 3.5 + r() * 3.5, x = p.x + side * (rp.w + 1.6 + rad);
        if (Math.abs(x) > PLAY - 1 || inLane(x, d, rad + 0.6) || inAnyCrev(x, d, rad + 1) || !free(x, d, rad, rad, 0.2)) continue;
        P.icicle.push({ x, d, y: height(x, d) - 0.2, ry: r() * 6, sx: rad * 1.6, sy: hgt, sz: rad * 1.6 }); obs.push({ kind: 'icicle', x, d, rad: rad * 0.9, h: 99 }); block(x, d, rad, rad);
      }
    }
    for (let d = p.a + 10; d < rp.d - rp.len / 2 - 3; d += 3.2) if (d >= d0 && d < d1) coins.push({ x: p.x, d, kind: 'ice' });
  }
  // highlight "Slalom": six gates swinging around a safe lane; "Hollow way": coins up on the snow banks
  for (const p of pieces) {
    if (p.type === 'Slalom') for (let k = 0; k < 6; k++) {
      const gd = p.a + 8 + k * 12; if (gd < d0 || gd >= d1) continue;
      const gx = clamp(laneX(p.k, gd) + (k % 2 ? 3.2 : -3.2), -PLAY + 3, PLAY - 3);
      gates.push({ x: gx, d: gd, w: 2.2, passed: false }); for (const s of [-1, 1]) P.gate.push({ x: gx + s * 2.2, d: gd, color: k % 2 });
    }
    if (p.type === 'Hollow way') for (let d = p.a + 12; d < p.a + p.len - 10; d += 3.2) {
      if (d < d0 || d >= d1) continue;
      const side = Math.floor((d - p.a) / 20) % 2 ? 1 : -1, x = laneX(p.k, d) + side * (laneHalf(d) + 3.2); // ride up the bank to get them
      if (Math.abs(x) < PLAY - 1) coins.push({ x, d, kind: 'bank' });
    }
  }
  // coin arcs high over the kickers, along the flight at the speed you can have there: only a fast, straight take-off gets them
  for (const rp of ramps) if (!rp.lip) {
    const v = baseSpeedAt(rp.d) * slopeSpeed(rp.d) * world.theme.speed * 0.97, vy = rampLaunchV(rp, v), lip = rp.d + rp.len / 2;
    for (let t = 0.3; t < vy / 6.85 - 0.25; t += 0.22) {
      const rel = rp.h + vy * t - 6.85 * t * t, d = lip + v * t;
      if (rel > 2) coins.push({ x: rp.x, d, y: height(rp.x, d) + rel + 0.9, kind: 'arc' });
    }
  }
  // cable span between two pylons on both sides, with moving chairs; all cables of the chunk are one draw (cableSeg)
  const cableSeg = [];
  const addCable = (fx, pd, bd, ph) => {
    for (const side of [-1, 1]) {
      const ax = fx + side * 2.3, ay = height(fx, pd) + 8.8, by = height(fx, bd) + 8.8;
      const at = t => [ax, lerp(ay, by, t) - 0.9 * 4 * t * (1 - t), -lerp(pd, bd, t)];
      for (let k = 0; k < 12; k++) cableSeg.push(...at(k / 12), ...at((k + 1) / 12));
      for (let k = 0; k < 4; k++) chairs.push({ x: ax, ad: pd, ay, bd, by, dir: side, off: (k / 4 + ph) % 1 });
    }
  };
  // chairlifts: pylons every 50 m (left out where they would block a safe lane), cables with moving chairs
  for (const f of liftsIn(d0, d1)) {
    for (let pd = f.a; pd <= f.b; pd += 50) {
      if (pd < d0 || pd >= d1) continue;
      const pts = [pd, Math.min(pd + 50, f.b)];
      if (!inLane(f.x, pd, 1.5) && !onRoad(f.x, pd, 1) && !reserved(f.x, pd, 1) && !nearRampTall(f.x, pd, 1) && free(f.x, pd, 0.6, 0.6, 0.5)) {
        P.pylon.push({ x: f.x, d: pd }); obs.push({ kind: 'pylon', x: f.x, d: pd, rad: 0.45, h: 99 }); block(f.x, pd, 2.6, 0.8);
      }
      if (pts[1] > pd) addCable(f.x, pd, pts[1], f.ph);
    }
  }
  // villages: cross roads with tunnel portals, houses (40% rideable chalets, the rest solid), church, fences, snowcat
  // house = type (chalet with/without balcony, barn), size s and stretch sx across the slope
  const newHouse = (x, d, ride, lone, big) => { const s = (0.85 + r() * 0.25) * HOUSE_SCALE, type = r() < 0.45 ? 0 : r() < 0.75 ? 1 : 2; return { x, d, ride, lone, type, s, sx: big ? 1.5 + r() * 0.3 : 1 + r() * 0.2 }; };
  const houseOk = h => {
    const { x, d } = h, HW = HOUSE.rw * h.s * h.sx, HD = HOUSE.rd * h.s;
    return Math.abs(x) < PLAY - HW - 1 && !nearFinish(d) && inChunk(d, HD)
      && [d - HD, d, d + HD].every(q => evenAt(q) && Math.abs(slopeAt(q) - S) < 0.03) && !cliffNear(d, HD) // roofs are flush with an even slope
      && [[0, 0], [-HW, -HD], [HW, -HD], [-HW, HD], [HW, HD]].every(([ox, od]) => !onRoad(x + ox, d + od, 0.3))
      && free(x, d, HW, HD, 1.2) && coins.every(c => Math.abs(c.x - x) > HW + 1 || Math.abs(c.d - d) > HD + 1)
      && !inLane(x, d - HD, HW + 0.5) && !inLane(x, d, HW + 0.5) && !inLane(x, d + HD, HW + 0.5)
      && !nearRamp(x, d, HD) && !inAnyCrev(x, d, HD + 2) && !reserved(x, d, HD);
  };
  const addHouse = h => { huts.push(h); block(h.x, h.d, HOUSE.rw * h.s * h.sx, HOUSE.rd * h.s); };
  // highlight "Roof chain": three rideable chalets in a row down the slope, hop from roof to roof
  for (const p of pieces) if (p.type === 'Roof chain') for (const hd of p.houses) {
    const h = newHouse(p.x + (r() - 0.5) * 1.5, hd, true, false, false);
    if (houseOk(h)) addHouse(h);
  }
  for (const z of new Set([zoneAt(d0), zoneAt(d0 + L / 2), zoneAt(d1 - 1)])) {
    if (!z || z.type !== VILLAGE) continue;
    const ma = Math.max(d0, z.a + 8), mb = Math.min(d1, z.b - 8);
    const cross = z.cross.filter(c => c >= d0 && c < d1);
    for (const c of cross) { // roads only across the slope, between tunnel portals in the valley walls
      roads.push([-PORTAL_X, c, PORTAL_X, c]); block(0, c, PLAY + 2, RW / 2);
      for (const s of [-1, 1]) P.portal.push({ x: s * PORTAL_X, d: c, y: height(s * PORTAL_X, c), ry: s > 0 ? 0 : Math.PI });
      // street lamps just outside the slope on both sides of the road, arm over the road
      for (const s of [-1, 1]) for (const k of [-1, 1]) P.lamp.push({ x: s * (PLAY + 1.6), d: c + k * (RW / 2 + 0.8), ry: k > 0 ? 0 : Math.PI });
      // a constant stream of cars, one lane each way, coming out of one tunnel and into the other; a hop clears them
      for (const [k, dir] of [[-1, 1], [1, -1]]) {
        const sp = 10 + r() * 3, gap = (9 + r() * 5) * world.theme.traffic, n = Math.floor(CAR_SPAN / gap), off = r() * CAR_SPAN;
        for (let j = 0; j < n; j++) {
          const type = [0, 1, 1, 2, 2, 3][Math.floor(r() * 6)], T = CAR_TYPES[type]; // sedans and SUVs most often
          cars.push(withTop({ kind: 'car', shape: 'box', x: 999, d: c + k * RW / 4, dir, sp, off: off + j * CAR_SPAN / n, hw: T.hw, hd: 0.95, ca: 1, sa: 0, h: T.h, rad: T.hw + 0.3, type, color: Math.floor(r() * CAR_COLORS.length) }, carTop)); // land on the roof
        }
      }
    }
    // church below the first cross road
    if (z.cross[0] >= d0 && z.cross[0] < d1) for (const s of [1, -1]) {
      const x = z.rx + s * (RW / 2 + CHURCH.hw + 2), d = z.cross[0] + RW / 2 + CHURCH.hd + 2;
      if (Math.abs(x) > PLAY - CHURCH.hw || !inChunk(d, CHURCH.hd) || boxInLane(x, d, CHURCH.hw, CHURCH.hd, 0, 0.5) || boxInLane(x, d - CHURCH.hd, CHURCH.hw, 1, 0, 0.5) || !free(x, d, CHURCH.hw, CHURCH.hd, 1)) continue;
      P.church.push({ x, d }); obs.push(withTop(boxObs('church', x, d, CHURCH.hw, CHURCH.hd, 0, 99), churchTop)); block(x, d, CHURCH.hw, CHURCH.hd); break;
    }
    // snowcat parked by the main road near the bottom of the village
    if (z.b - 30 >= d0 && z.b - 30 < d1) for (const s of [1, -1]) {
      const x = z.rx + s * (RW / 2 + 2.2), d = z.b - 30;
      if (!inChunk(d, 2) || boxInLane(x, d, 1.5, 2, 0, 0.5) || !free(x, d, 1.5, 2, 0.5)) continue;
      P.snowcat.push({ x, d, ry: 0, rx: -Math.atan((height(x, d - 2) - height(x, d + 2)) / 4), rz: Math.atan((height(x + 1.2, d) - height(x - 1.2, d)) / 2.4) }); // follows the slope
      obs.push(withTop(boxObs('snowcat', x, d, 1.5, 2.0, 0, 99), snowcatTop)); block(x, d, 1.5, 2); break;
    }
    // houses along the cross roads and the main road
    for (const c of cross) for (let x = -PLAY + 6; x < PLAY - 4; x += 10 + r() * 3) for (const s of [-1, 1]) {
      const h = newHouse(x + (r() - 0.5) * 2, c + s * (RW / 2 + 6 + r() * 1.5), r() < 0.4, false, false);
      if (r() < 0.95 && houseOk(h)) addHouse(h);
    }
    for (let k = 0; mb > ma && k < 12; k++) { // open village: houses scattered between the cross roads, now and then a big inn
      const h = newHouse(rx(6), ma + r() * (mb - ma), r() < 0.4, false, r() < 0.1);
      if (houseOk(h)) addHouse(h);
    }
    // fences in short runs below the cross roads
    for (const c of cross) for (let x = -PLAY + 2; x < PLAY - 2; x += 4) {
      const fd = c + RW / 2 + 1.4;
      const blocksRoof = huts.some(h => h.ride && Math.abs(x - h.x) < HOUSE.rw * h.s * h.sx + 2.6 && fd < h.d && h.d - fd < HOUSE.rd * h.s + 8); // keep the run-up to a rideable roof open
      if (r() < 0.45 || blocksRoof || inLane(x, fd, 2.6) || nearRamp(x, fd, 2.1) || !free(x, fd, 2.1, 0.3, 0.3)) continue;
      P.fence.push({ x, d: fd, rz: Math.atan((height(x + 2, fd) - height(x - 2, fd)) / 4) }); obs.push(boxObs('fence', x, fd, 2.05, 0.12, 0, 0.6)); block(x, fd, 2.1, 0.3);
    }
  }
  // lone cabins in the open, most of them rideable
  if (r() < 0.65) {
    const h = newHouse(rx(6), rd(), r() < 0.6, true, false);
    if (h.d > 140 && biome(h.x, h.d) <= PLAINS && houseOk(h)) addHouse(h);
  }
  // rocks, and logs and stumps in forests (a hop clears logs and stumps)
  // further down there is more in the way: 0.8x at the start, ~1.3x at the daily finish, up to 1.5x in endless
  const more = 0.8 + 0.5 * clamp((difficulty(d0) - 0.3) / 0.9, 0, 1.4);
  for (let k = 0; k < 14; k++) { // big snow-capped rocks: ride up the drift on their uphill side, or land on one from a jump and it catapults you up
    const x = rx(4), d = rd(), b = biome(x, d);
    const rr = (1 + r() * 1) * AS; // radius 1.5-3 m
    if (d < 120 || nearFinish(d) || r() > [0.3, 0.5, 0.55, 0.08][b] * more || inLane(x, d, rr + 1.2) || onRoad(x, d, rr + 1) || inAnyCrev(x, d, rr + 2) || nearRamp(x, d, rr + 1) || reserved(x, d, 1) || !free(x, d, rr, rr)) continue;
    const top = clamp(0.69 * rr, 0.6, ROCK_TOP); // flat enough that a hop gets you onto it (then it catapults you)
    rocks.push(withTop({ kind: 'rock', x, d, r: rr, sy: (top + 0.1 * rr) / 1.05, rad: rr * ROCK_HIT, h: top, drift: true }, driftTop)); block(x, d, rr, rr);
  }
  for (let k = 0; k < 5; k++) {
    const x = rx(4), d = rd(), len = (3.5 + r() * 3) * AS, rad = (0.26 + r() * 0.12) * AS, a = (r() - 0.5) * 0.9;
    if (d < 150 || nearFinish(d) || biome(x, d) !== FOREST || r() > 0.69 * more || boxInLane(x, d, len / 2, rad, a, 1.2) || nearRamp(x, d, len / 2) || reserved(x, d, 2) || !free(x, d, len / 2, len / 2, 0.5)) continue;
    const ea = height(x - Math.cos(a) * len / 2, d - Math.sin(a) * len / 2), eb = height(x + Math.cos(a) * len / 2, d + Math.sin(a) * len / 2); // both ends on the snow
    P.log.push({ x, d, y: (ea + eb) / 2 + rad * 0.7, ry: a, rz: Math.atan2(eb - ea, len), sx: len, sy: rad, sz: rad }); obs.push(withTop(boxObs('log', x, d, len / 2, rad + 0.05, a, 0.55), boxTop(Math.max(0.6, 1.74 * rad)))); block(x, d, len / 2, len / 2);
  }
  for (let k = 0; k < 8; k++) { // stumps
    const x = rx(4), d = rd();
    if (d < 120 || nearFinish(d) || biome(x, d) !== FOREST || r() > 0.6 * more || inLane(x, d, 1.6) || nearRamp(x, d, 1) || reserved(x, d, 1) || !free(x, d, 0.5, 0.5, 0.5)) continue;
    P.stump.push({ x, d, ry: r() * 6, sx: AS }); obs.push(withTop({ kind: 'stump', x, d, rad: 0.3 * AS, h: 0.45 * AS }, roundTop(0.6 * AS))); block(x, d, 0.5 * AS, 0.5 * AS);
  }
  // small boulder clusters (hop over them); the big snow-capped rocks come from the rock loop above
  if (r() < 0.7 * more) {
    const cx = rx(5), cd = rd();
    if (cd > 120 && !nearFinish(cd) && biome(cx, cd) <= PLAINS) for (let k = 0; k < 4; k++) {
      const x = cx + (r() - 0.5) * 5, d = cd + (r() - 0.5) * 5, rr = (0.45 + r() * 0.3) * AS;
      if (inLane(x, d, rr + 0.5) || nearRamp(x, d, 1) || reserved(x, d, 1) || onRoad(x, d, 1) || !free(x, d, rr, rr, 0.3)) continue;
      rocks.push(withTop({ kind: 'rock', x, d, r: rr, rad: rr * ROCK_HIT, h: rr * 0.6 }, domeTop)); block(x, d, rr, rr); // snow-covered: ride over
    }
  }
  // piste gear: orange safety nets (bounce), snow cannons, trail signs (marker poles come with the valley-side pistes)
  if (r() < 0.35) {
    const x = rx(6), d = rd(), a = (r() - 0.5) * 0.8;
    if (d > 120 && !nearFinish(d) && !boxInLane(x, d, 3, 0.2, a, 0.6) && !nearRamp(x, d, 3) && !reserved(x, d, 3) && !onRoad(x, d, 3) && free(x, d, 3, 1, 0.5)) {
      P.net.push({ x, d, ry: a, sx: AS }); obs.push(boxObs('net', x, d, 3 * AS, 0.15, a, 1.4 * AS)); block(x, d, 3 * AS, 1);
    }
  }
  if (r() < 0.3) {
    const x = (r() < 0.5 ? -1 : 1) * (14 + r() * 10), d = rd();
    if (d > 120 && !nearFinish(d) && biome(x, d) === PLAINS && !inLane(x, d, 1) && !nearRamp(x, d, 1) && !reserved(x, d, 1) && free(x, d, 0.6, 0.6, 0.5)) {
      P.cannon.push({ x, d, ry: x > 0 ? 0.5 : -0.5, sx: AS }); obs.push({ kind: 'cannon', x, d, rad: 0.3 * AS, h: 99 }); block(x, d, 0.6, 0.6);
    }
  }
  {
    const x = (r() < 0.5 ? -1 : 1) * (PLAY - 1.6), d = rd();
    if (d > 60 && !nearFinish(d) && !inLane(x, d, 0.5) && !onRoad(x, d, 1) && !reserved(x, d, 1) && free(x, d, 0.4, 0.4, 0.3)) {
      P.sign.push({ x, d, sx: AS }); obs.push({ kind: 'sign', x, d, rad: 0.15 * AS, h: 99 }); block(x, d, 0.4, 0.4);
    }
  }
  // snowmen: ride through them (soft, they only slow you down a little)
  for (let k = 0; k < 2; k++) {
    const x = rx(4), d = rd(), b = biome(x, d);
    if (r() > 0.45 || d < 80 || nearFinish(d) || b === GLACIER || inLane(x, d, 1) || nearRamp(x, d, 1) || reserved(x, d, 1) || onRoad(x, d, 1) || !free(x, d, 0.7, 0.7, 0.5)) continue;
    const o = { kind: 'snowman', x, d, rad: 0.7 * AS, h: 1.6 * AS, idx: P.snowman.length };
    P.snowman.push({ x, d, ry: r() * 0.6 - 0.3 + Math.PI, sx: AS }); obs.push(o); block(x, d, 0.7, 0.7);
  }
  // other skiers carving slowly down the slope (they keep out of the safe lanes) and snowmobiles crossing it
  if (d0 > 150 && !nearFinish(d1) && r() < 0.3 * more) {
    const d = rd(), cx = rx(8);
    // they wait outside the safe lanes until you come close
    if (!inLane(cx, d, 1.8)) animals.push({ kind: 'skier', x0: cx, x: cx, d0: d, d, amp: 3 + r() * 3, w: 0.8 + r() * 0.5, ph: r() * 6, sp: 7 + r() * 3, look: Math.floor(r() * 4), trig: false, t0: 0, rad: 0.55 * AS, h: 1.5 * AS });
  }
  if (d0 > 300 && !nearFinish(d1) && r() < 0.12 * more) {
    const d = rd(), dir = r() < 0.5 ? -1 : 1, x0 = -dir * (EDGE - 4), b = biome(0, d);
    if (b <= PLAINS) animals.push({ kind: 'sled', x0, x: x0, d, dir, sp: 11 + r() * 3, trig: false, t0: 0, rad: 1.1 * AS, h: 1.3 * AS });
  }
  // deer, they start walking when you come close
  if (d0 > 200 && r() < 0.32 * more) {
    const d = rd(), dir = r() < 0.5 ? -1 : 1, x0 = -dir * (PLAY + 4 + r() * 6), b = biome(-x0 * 0.5, d);
    if (!nearFinish(d) && b !== GLACIER && b !== VILLAGE) animals.push({ kind: 'deer', x0, x: x0, d, dir, sp: 3.5 + r() * 2.5, trig: false, t0: 0, rad: 0.8 * AS, h: 1.1 * AS });
  }
  huts.forEach((h, k) => {
    // rideable roofs start flush with the lowest snow along the uphill edge (+5 cm) whatever the local slope;
    // solid houses stand HOUSE.lift above the highest snow there
    const up = h.d - HOUSE.rd * h.s, rw = HOUSE.rw * h.s * h.sx, edge = [height(h.x - rw, up), height(h.x, up), height(h.x + rw, up)];
    const snow = h.ride ? Math.min(...edge) : Math.max(...edge); // solid: never ride onto it at a low corner
    Object.assign(h, { kind: 'hut', shape: 'box', ca: 1, sa: 0, hw: HOUSE.hw * h.s * h.sx, hd: HOUSE.hd * h.s, rad: Math.hypot(rw, HOUSE.rd * h.s), h: 99,
      y0: snow - h.s * HOUSE.eave + 0.05 + (h.ride ? 0 : HOUSE.lift * h.s), look: h.lone ? 3 : (k + i) % 3 });
    h.top = (x, d) => roofOff(h, x, d);
  });
  obs.push(...rocks, ...huts);

  // trees, density depends on the biome; forests have clearings and lanes
  const clearOf = (x, d) => coins.every(c => Math.abs(c.x - x) > 2 || Math.abs(c.d - d) > 2) && free(x, d, 0.6, 0.6, 1.2)
    && !nearRamp(x, d, 3) && !inAnyCrev(x, d, 2.5) && !onRoad(x, d, 1.5) && !reserved(x, d, 0.5) && !gates.some(q => Math.abs(q.x - x) < 5 && Math.abs(q.d - d) < 4);
  // Trees are spread evenly over the width so you have to weave through them: snow fields get almost as many as forests,
  // groups and clearings are only gentle, and no two trees stand closer than TREE_GAP. Same density along the whole run.
  const TREE_C = 0.05, TREE_GAP = 3 * AS, dens = [0.03, 0.025, 0, 0.007], N = Math.floor(2 * EDGE * L * TREE_C);
  // tree type weights (fir, spruce, snow-laden fir, old wide fir, bare larch) per biome, valley sides last
  const TW = [[3.5, 3, 2, 1.5, 0.3], [4, 0, 4, 0.5, 1.5], [1, 0, 1, 0, 0], [5, 0, 2, 0, 3], [4, 3.5, 2.5, 1, 0.5]];
  const wallLifts = wallLiftsIn(d0, d1);
  // valley sides: alp huts and barns scattered on the walls (scenery, on a stone base), kept off pistes, lifts, inns,
  // cliffs and the road cuts
  const sideHouses = [];
  for (let k = 0; k < 4; k++) {
    const side = r() < 0.5 ? -1 : 1, x = side * (PLAY + 13 + r() * (EDGE - PLAY - 21)), d = d0 + 7 + r() * (L - 14), s = 0.9 + r() * 0.35, type = r() < 0.4 ? 2 : r() < 0.5 ? 0 : 1, look = Math.floor(r() * 4), ry = (r() - 0.5) * 0.4;
    if (r() > 0.6 || pisteMask(x, d) > 0.05 || cliffAt(x, d) > 0.35 || crossRoadNear(d, 12)) continue;
    if (wallLifts.some(f => (Math.abs(x - f.x) < 10 && d > f.a - 14 && d < f.b + 14) || (f.inn && (q => Math.abs(x - q.x) < q.hw + 9 && Math.abs(d - q.d) < q.hd + 9)(innOf(f))))) continue;
    if (sideHouses.some(h => Math.hypot(h.x - x, h.d - d) < 16)) continue;
    sideHouses.push({ x, d, s, type, look, ry });
  }
  for (let k = 0; k < N; k++) {
    const x = (r() * 2 - 1) * EDGE, d = rd(), s = (0.75 + r() * 0.7) * AS, ry = r() * 6.28, roll = r(), ax = Math.abs(x), pick = r(), tint = Math.floor(r() * 4);
    const cl = 0.8 + 0.4 * smooth(0.5 + 0.6 * Math.sin(x * 0.11 + world.p[15]) * Math.sin(d * 0.07 + world.p[2])); // gentle groups
    let p = 0.85 * cl, b = 4;
    if (ax < PLAY - 1) {
      b = biome(x, d);
      p = dens[b] / TREE_C * cl;
      if (b === FOREST && Math.sin(x * 0.09 + world.p[10]) * Math.sin(d * 0.03 + world.p[11]) > 0.45) p *= 0.6; // soft clearings
    }
    if (roll > p) continue;
    if (ax < PLAY && inLane(x, d, 0.4 * s + 1.2)) continue; // safe lanes forgive some drift (~1 m beyond the lane edge)
    if (d > -18 && d < 28 && ax < 16) continue;
    if (world.finite && d > FIN - 6 && d < FIN + 60) continue; // open run-out after the finish
    if (ax < PLAY + 1 && cliffNear(d, 1)) continue; // cliff edge and landing stay open
    if (ax < PLAY + 1 && forkAt(d)) continue; // a fork is open ground, so you can see both ways
    if (ax > PLAY - 1 && ax < PORTAL_X + 4 && crossRoadNear(d, 3)) continue; // road cut and tunnel portal
    if (ax > PLAY + 6 && sideHouses.some(h => Math.abs(x - h.x) < HOUSE.rw * h.s + 2 && Math.abs(d - h.d) < HOUSE.rd * h.s + 2)) continue;
    if (ax > PLAY + 6 && (cliffAt(x, d) > 0.3 || pisteMask(x, d) > 0.2 || wallLifts.some(f => (Math.abs(x - f.x) < 4 && d > f.a - 8 && d < f.b + 8)
      || (f.inn && (q => Math.abs(x - q.x) < q.hw + 1.5 && Math.abs(d - q.d) < q.hd + 1.5)(innOf(f)))))) continue;
    if (!clearOf(x, d)) continue;
    if (ax < PLAY && trees.some(t => Math.abs(t.d - d) < TREE_GAP && Math.hypot(t.x - x, t.d - d) < TREE_GAP)) continue; // no clumps on the slope
    const w = TW[b].slice(); if (world.theme.snowTrees) w[2] *= 2; // more snow-laden trees on snowy days
    let v = 0, acc = pick * w.reduce((a, q) => a + q, 0); while (acc > w[v] && v < w.length - 1) acc -= w[v++];
    trees.push({ x, d, s, ry, v, color: tint, rx: (r() - 0.5) * 0.1, rz: (r() - 0.5) * 0.1 });
  }
  for (const t of trees) obs.push({ kind: 'tree', x: t.x, d: t.d, rad: 0.2 * t.s, h: 0.3 }); // the trunk foot only, any jump clears it

  const terrain = new THREE.Mesh(terrainGeo(i, focusNear(i) ? 1 : 2), matSnow); terrain.receiveShadow = true; g.add(terrain);
  const addStrip = (sg, mat) => { const m = new THREE.Mesh(sg, mat); m.receiveShadow = true; g.add(m); disposables.push(sg); return m; };

  // valley sides: chairlifts with stations, a piste with marker poles coming down the wall, an inn on a stone base,
  // avalanche barriers high up and big rocks on the cliff steps. Scenery only, outside the playable slope.
  const topOf = (x, d, hw, hd) => Math.max(height(x - hw, d - hd), height(x + hw, d - hd), height(x - hw, d + hd), height(x + hw, d + hd));
  const lowOf = (x, d, hw, hd) => Math.min(height(x - hw, d - hd), height(x + hw, d - hd), height(x - hw, d + hd), height(x + hw, d + hd), height(x, d));
  for (const f of wallLifts) {
    for (let pd = f.a; pd <= f.b; pd += 50) {
      if (pd < d0 || pd >= d1) continue;
      P.pylon.push({ x: f.x, d: pd });
      if (Math.min(pd + 50, f.b) > pd) addCable(f.x, pd, Math.min(pd + 50, f.b), f.ph);
    }
    for (const sd of [f.a, f.b]) if (sd >= d0 && sd < d1) { const y = topOf(f.x, sd, 3, 2.5); P.station.push({ x: f.x, d: sd, y }); P.plinth.push({ x: f.x, d: sd, y: y - 0.9, sx: 6.2, sy: y - lowOf(f.x, sd, 3, 2.5) + 2, sz: 5.2 }); }
    const inn = innOf(f);
    if (f.inn && inn.d >= d0 && inn.d < d1) {
      const y = topOf(inn.x, inn.d, inn.hw, inn.hd);
      inns.push({ x: inn.x, d: inn.d, y, sx: INN.s * INN.sx, sy: INN.s, sz: INN.s, color: 1, type: 0 });
      P.plinth.push({ x: inn.x, d: inn.d, y: y - 1, sx: 2 * HOUSE.hw * INN.s * INN.sx + 0.4, sy: y - lowOf(inn.x, inn.d, inn.hw, inn.hd) + 2, sz: 2 * HOUSE.hd * INN.s + 0.4 });
    }
    const pst = f.piste, da = Math.max(d0, pst.d0), db = Math.min(d1, pst.d1);
    if (db > da) {
      const px = dd => pst.x0 + (pst.x1 - pst.x0) * (dd - pst.d0) / (pst.d1 - pst.d0);
      addStrip(stripGeo(px(da), da, px(db), db, PISTE_W, 0.08, 1, 8), matPiste);
      for (let pd = Math.ceil(da / 20) * 20; pd < db; pd += 20) for (const sg of [-1, 1]) P.pistepole.push({ x: px(pd) + sg * (PISTE_W / 2 + 0.6), d: pd, color: f.grade });
    }
  }
  if (r() < 0.6) {
    const side = r() < 0.5 ? -1 : 1, x = side * (67 + r() * 8), z = zoneAt(d0 + L / 2), n = 3 + Math.floor(r() * 4), ds = d0 + 4 + r() * 20;
    if (!z || z.type !== VILLAGE) for (let k = 0; k < n; k++) {
      const d = ds + k * 4.3;
      if (d < d1 && pisteMask(x, d) < 0.2 && cliffAt(x, d) < 0.5) P.barrier.push({ x, d, ry: side > 0 ? -Math.PI / 2 : Math.PI / 2 });
    }
  }
  for (let k = 0; k < 14; k++) { // big rocks on the cliff steps, smaller boulders scattered on the snowy walls
    const x = (r() < 0.5 ? -1 : 1) * (PLAY + 9 + r() * (EDGE - PLAY - 11)), d = rd(), cliff = cliffAt(x, d) > 0.3, sc = cliff ? 1.5 + r() * 2.5 : 0.8 + r() * 1.4;
    if ((!cliff && r() > 0.45) || pisteMask(x, d) > 0.2 || (Math.abs(x) < PORTAL_X + 8 && crossRoadNear(d, 6))) continue;
    if (sideHouses.some(h => Math.abs(x - h.x) < HOUSE.rw * h.s + sc + 1 && Math.abs(d - h.d) < HOUSE.rd * h.s + sc + 1)) continue;
    wallRocks.push({ x, d, r: sc });
  }
  for (const h of sideHouses) { // on a stone base, like the inns
    const hw = HOUSE.rw * h.s, hd = HOUSE.rd * h.s, y = topOf(h.x, h.d, hw, hd);
    inns.push({ x: h.x, d: h.d, y, ry: h.ry, sx: h.s, sy: h.s, sz: h.s, color: h.look, type: h.type });
    P.plinth.push({ x: h.x, d: h.d, y: y - 1, ry: h.ry, sx: 2 * HOUSE.hw * h.s + 0.4, sy: y - lowOf(h.x, h.d, hw, hd) + 2, sz: 2 * HOUSE.hd * h.s + 0.4 });
  }

  const tiered = { near: focusNear(i), recs: [] };
  TREES.forEach((parts, v) => addTiered(tiered, parts, trees.filter(t => t.v === v).map((t, k) => ({ ...t, y: height(t.x, t.d) - 0.15, sx: t.s, sy: t.s * (0.9 + 0.25 * ((k * 0.618) % 1)), sz: t.s }))));
  // rocks with a drift: the boulder sits a bit downhill, so the drift covers its uphill side and its face shows below
  // the snowy top; the others keep a small snow cap
  const capped = [...rocks, ...wallRocks].filter(o => !o.drift), drifted = rocks.filter(o => o.drift);
  addTiered(tiered, [{ geo: rockGeo, mat: matRock }, { geo: rockCapGeo, mat: matCap }], capped.map(o => ({ x: o.x, d: o.d, y: height(o.x, o.d) - 0.1 * o.r, ry: o.d, sx: o.r * 1.2, sy: o.sy || o.r * 0.75, sz: o.r })));
  addTiered(tiered, [{ geo: rockGeo, mat: matRock }], drifted.map(o => { const bd = o.d + 0.25 * o.r; return { x: o.x, d: bd, y: height(o.x, o.d) - 0.15 * o.r, ry: o.d, sx: o.r * 1.15, sy: o.sy, sz: o.r }; }));
  if (drifted.length) { const geo = driftGeo(drifted), m = new THREE.Mesh(geo, matDrift); m.castShadow = true; m.receiveShadow = true; g.add(m); disposables.push(geo); }
  for (const [ax, ad, bx, bd] of roads) {
    addStrip(stripGeo(ax, ad, bx, bd, RW, 0.06), matRoad);
    for (const s of [-1, 1]) addStrip(stripGeo(ax, ad + s * (RW / 2 + 0.2), bx, bd + s * (RW / 2 + 0.2), 0.4, 0.12), matKerb); // kerbs
    for (const k of [0, 1]) { const lx = laneX(k, ad); addStrip(stripGeo(lx, ad - RW / 2 + 0.6, lx, ad + RW / 2 - 0.6, 3.2, 0.08), matZebra); } // zebra crossings on the safe lanes
  }
  for (const c of crevs) addCrevasse(g, disposables, c, P.warnsign);
  for (const e of secEdges(d0, d1)) {
    addStrip(stripGeo(-PLAY, e - 0.4, PLAY, e - 0.4, 0.45, 0.06, 19), RAMP_MATS[1]);
    for (const sx of [-1, 1]) P.warnsign.push({ x: sx * (PLAY - 1), d: e - 5 });
  }
  // creek water and its footbridges
  for (const c of [cell(i)]) if (c.creek) {
    const k = c.creek;
    for (let x = -PLAY - 4; x < PLAY + 4; x += 4) addStrip(stripGeo(x, creekD(k, x), x + 4, creekD(k, x + 4), 2.6, 0.22), matWater); // not up the valley walls
    for (const bx of k.bridges) P.bridge.push({ x: bx, d: creekD(k, bx), y: height(bx, creekD(k, bx)) });
  }
  HOUSE_TYPES.forEach((parts, type) => addTiered(tiered, parts, [...huts.filter(h => h.type === type).map(h => ({ x: h.x, d: h.d, y: h.y0, sx: h.s * h.sx, sy: h.s, sz: h.s, color: h.look })),
    ...inns.filter(q => q.type === type)]));
  const propMeshes = {}; // kept so smashed snowmen can be hidden
  const NO_SHADOW = new Set(['gate', 'pistepole', 'sign', 'warnsign']); // thin things: their shadows are barely visible
  for (const [type, items] of Object.entries(P)) propMeshes[type] = addInstances(g, PROPS[type], items, !NO_SHADOW.has(type));
  const chairMeshes = addInstances(g, PROPS.chair, chairs.map(ch => ({ x: ch.x, d: ch.ad, y: ch.ay })), false);
  for (const rp of ramps) {
    // kickers: sides and lip face in the size colour, bright stripe on the lip (box faces: +x, -x, top, bottom, back, lip)
    const col = rp.ice ? matIceRamp : RAMP_MATS[rp.size] || matRamp;
    const m = new THREE.Mesh(rampGeo, rp.lip ? matLip : [col, col, matRamp, matRamp, col, col]); m.position.set(rp.x, height(rp.x, rp.d) - 0.05, -rp.d); m.rotation.set(-Math.atan(slopeAt(rp.d)), 0, 0, 'YXZ');
    m.scale.set(rp.w / 1.6, rp.h, rp.len / 4.5); m.castShadow = !rp.lip; m.receiveShadow = true; g.add(m);
    if (rp.lip) continue;
    m.add(new THREE.Mesh(lipStripeGeo, col));
    const lip = rp.d + rp.len / 2; // poles with flags at the lip, coloured by size
    for (const s of [-1, 1]) {
      const px = rp.x + s * (rp.w + 0.25), p = new THREE.Mesh(poleGeo, col); p.scale.y = 1.4 + rp.size * 0.3;
      p.position.set(px, height(px, lip) + 0.8 * p.scale.y, -lip); g.add(p);
      const f = new THREE.Mesh(flagGeo, col); f.position.set(px, height(px, lip) + 1.6 * p.scale.y, -lip); g.add(f);
    }
  }
  for (const a of animals) {
    if (a.kind === 'deer') { const dm = makeDeer(); a.mesh = dm.g; a.legs = dm.legs; a.mesh.rotation.y = a.dir > 0 ? 0 : Math.PI; }
    else if (a.kind === 'skier') { a.mesh = makeNpcSkier(a.look); a.legs = []; }
    else { a.mesh = makeSnowmobile(); a.legs = []; a.mesh.rotation.y = a.dir > 0 ? 0 : Math.PI; }
    a.mesh.scale.setScalar(AS); a.mesh.position.set(a.x, height(a.x, a.d), -a.d); g.add(a.mesh); obs.push(a);
  }
  coins.forEach((c, k) => { c.idx = k; if (c.y === undefined) c.y = height(c.x, c.d) + 1.0; });
  const coinMeshes = addInstances(g, [{ geo: coinGeo, mat: matCoin }, { geo: coinStarGeo, mat: matCoinStar }], coins.map(c => ({ x: c.x, d: c.d, y: c.y, ry: c.d, sx: COIN_SCALE })), false);
  obs.push(...cars);
  const carMeshes = CAR_TYPES.map((T, type) => { // one instanced set per car type
    const mine = cars.filter(cr => cr.type === type); mine.forEach((cr, k) => { cr.idx = k; });
    return addInstances(g, T.parts, mine.map(cr => ({ x: 999, d: cr.d, y: -999, color: cr.color })), true);
  });
  if (world.finite && FIN >= d0 && FIN < d1) addFinish(g, disposables);
  if (cableSeg.length) { const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute(cableSeg, 3)); g.add(new THREE.LineSegments(cg, matCable)); disposables.push(cg); }
  scene.add(g);
  chunks.set(i, { i, g, obs, ramps, animals, coins, crevs, huts, gates, chairs, chairMeshes, cars, carMeshes, propMeshes, coinMeshes, inst: building, tiered, terrain, creek: cell(i).creek, disposables });
  building = null;
}
function hideInstance(handles, k) { for (const h of handles) { h.p.mesh.setMatrixAt(h.slots[k], _hidden); markDirty(h.p); } }
// move the chairs along their cables (2.2 m/s, up on one side, down on the other) and spin the coins
function updateChunkAnims(time, runT) {
  const it = { x: 0, d: 0, y: 0, ry: 0 };
  for (const c of chunks.values()) {
    if (c.cars.length) {
      for (const cr of c.cars) {
        const x = carX(cr, runT);
        const hs = c.carMeshes[cr.type];
        if (Math.abs(x) - cr.hw > PORTAL_X + 0.6) { for (const h of hs) h.p.mesh.setMatrixAt(h.slots[cr.idx], _hidden); continue; } // fully behind the tunnel mouth
        // the car follows the road: its tilt along the road and across it (the slope); past the portal it keeps the
        // road level (the wall behind the portal rises, the dark mouth hides the part already inside)
        const cx = clamp(x, -PORTAL_X, PORTAL_X), at = q => height(clamp(q, -PORTAL_X, PORTAL_X), cr.d);
        it.x = x; it.d = cr.d; it.y = at(cx) + 0.06; it.ry = cr.dir > 0 ? 0 : Math.PI; it.sx = 1;
        it.rz = Math.atan((at(cx + 2) - at(cx - 2)) / 4) * cr.dir;
        it.rx = -Math.atan((height(cx, cr.d - 1) - height(cx, cr.d + 1)) / 2);
        for (const h of hs) h.p.mesh.setMatrixAt(h.slots[cr.idx], itemMatrix(it));
        it.rz = 0; it.rx = 0;
      }
      for (const hs of c.carMeshes) for (const h of hs) markDirty(h.p);
    }
    c.chairs.forEach((ch, k) => {
      const len = ch.bd - ch.ad, u = (((ch.off + ch.dir * time * 2.2 / len) % 1) + 1) % 1;
      it.x = ch.x; it.d = lerp(ch.ad, ch.bd, u); it.y = lerp(ch.ay, ch.by, u) - 0.9 * 4 * u * (1 - u); it.ry = 0; it.sx = 1;
      for (const h of c.chairMeshes) h.p.mesh.setMatrixAt(h.slots[k], itemMatrix(it));
    });
    for (const h of c.chairMeshes) markDirty(h.p);
    for (const cn of c.coins) {
      if (cn.taken) continue;
      it.x = cn.x; it.d = cn.d; it.y = cn.y; it.ry = cn.d + time * 3; it.sx = COIN_SCALE;
      for (const h of c.coinMeshes) h.p.mesh.setMatrixAt(h.slots[cn.idx], itemMatrix(it));
    }
    for (const h of c.coinMeshes) markDirty(h.p);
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
  freeHandles(c.inst); // give the shared instance slots back
  for (const rec of c.tiered.recs) freeHandles(rec.handles);
  c.terrain.geometry.dispose();
  scene.remove(c.g);
}
function ensureChunks(from, to, focus = (from + to) / 2) {
  focusD = focus;
  const a = Math.floor(from / L), b = Math.floor(to / L);
  for (const [i, c] of chunks) if (i < a || i > b) { disposeChunk(c); chunks.delete(i); }
  for (let i = a; i <= b; i++) if (!chunks.has(i)) buildChunk(i);
  for (const [i, c] of chunks) setDetail(c, focusNear(i)); // full detail and shadows only around the rider
}
// build chunk i only for a moment so the shaders of everything on it get compiled (see warmShaders in main.js)
function warmChunk(i, compile) {
  if (chunks.has(i)) return;
  buildChunk(i); const c = chunks.get(i);
  compile(); disposeChunk(c); chunks.delete(i);
}
// a crevasse with a snow bridge for a moment (glaciers are not on every course, their stencil shaders still are needed)
function warmCrevasse(compile) {
  const g = new THREE.Group(), disposables = [];
  addCrevasse(g, disposables, { x: 0, d: 30, ca: 1, sa: 0, len: 8, wid: 2, bridge: { t: 0, w: 2 } }, []);
  scene.add(g); compile(); scene.remove(g);
  // the geometry goes, the materials stay: three.js drops a shader as soon as no material uses it any more
  for (const d of disposables) if (d.isBufferGeometry) d.dispose();
}
// from 90 m behind the start, like every caller keeps (more was built for the old intro and thrown away right after)
function resetChunks() { for (const c of chunks.values()) disposeChunk(c); chunks.clear(); ensureChunks(-90, 260); }

export { carX, traffic, hideInstance, chunks, stripGeo, crevDist, addCrevasse, inCrevasse, onSnowBridge, inBox, buildChunk, addFinish, disposeChunk, ensureChunks, resetChunks, updateChunkAnims, warmChunk, warmCrevasse };
