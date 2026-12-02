import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { matDeer, matWhite } from './render.js';
import { S, height } from './world.js';
// ---------- chalets ----------
// Two kinds share one model. Rideable chalets are dug into the slope: the uphill roof edge sits at snow level,
// so you can ride up onto the snowy roof, over the ridge and fly off the downhill edge. Solid houses stand
// HOUSE.lift higher: their uphill wall is a wall (bounce/crash), you can only land on the roof from a jump.
// Only the walls collide. Local frame: origin = ground at
// the house centre, +z = uphill. Roof height (top of the snow) at distance u from the ridge: ridge - pitch * u.
// Each house is scaled by s (uniformly, keeps the roof flush with the slope) and stretched by sx across the slope.
const HOUSE = { hw: 3, hd: 3.5, rw: 3.6, rd: 4.3, lift: 1.3 }; // wall half width/depth, roof half width/depth (with overhang); lift: a hop reaches the roof
HOUSE.eave = S * HOUSE.rd + 0.05; HOUSE.ridge = HOUSE.eave + 0.9; HOUSE.pitch = (HOUSE.ridge - HOUSE.eave) / HOUSE.rd;
const roofLocalY = z => HOUSE.ridge - HOUSE.pitch * Math.abs(z);
// height of the roof above the snow at (x, d), or -1 when not over the roof
function roofOff(h, x, d) {
  const s = h.s || 1;
  if (Math.abs(x - h.x) > HOUSE.rw * s * (h.sx || 1) || Math.abs(d - h.d) > HOUSE.rd * s) return -1;
  return h.y0 + s * roofLocalY((d - h.d) / s) - height(x, d);
}
// house types: 0 chalet with balcony, 1 chalet without balcony, 2 barn (dark wood, no windows)
const houseParts = ({ balcony, barn }) => {
  const { hw, hd, rw, rd, ridge, pitch } = HOUSE;
  const box = (w, h, dz, x, y, z, rx = 0) => { const g = new THREE.BoxGeometry(w, h, dz); if (rx) g.rotateX(rx); return g.translate(x, y, z); };
  const wallTop = roofLocalY(hd) - 0.4, base = -S * hd - 3.6, front = -hd; // front = downhill facade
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
  const windows = barn ? [...[-2, -0.7, 0.7, 2].map(x => box(0.5, 0.12, 0.06, x, 0.9, front - 0.03)), box(0.06, 0.12, 0.5, -hw - 0.03, 0.9, 0), box(0.06, 0.12, 0.5, hw + 0.03, 0.9, 0)] // air slits
    : [win(-1.5, winY[0], front - 0.03, true), win(1.5, winY[0], front - 0.03, true), win(-1.6, winY[1], front - 0.03, true),
      win(-hw - 0.03, winY[0], -1, false), win(hw + 0.03, winY[0], -1, false), win(-hw - 0.03, winY[0], 1.4, false), win(hw + 0.03, winY[0], 1.4, false)];
  const shutters = [];
  if (!barn) {
  for (const [x, y] of [[-1.5, winY[0]], [1.5, winY[0]], [-1.6, winY[1]]]) for (const sx of [-1, 1]) shutters.push(box(0.35, 0.8, 0.05, x + sx * 0.6, y, front - 0.05));
  for (const sx of [-1, 1]) for (const z of [-1, 1.4]) for (const sz of [-1, 1]) shutters.push(box(0.05, 0.8, 0.35, sx * (hw + 0.05), winY[0], z + sz * 0.6));
  // uphill facade: buried on rideable chalets, the face you ride towards on solid houses
  for (const x of [-1.5, 1.5]) { windows.push(win(x, 0.95, hd + 0.03, true)); for (const sx of [-1, 1]) shutters.push(box(0.35, 0.8, 0.05, x + sx * 0.6, 0.95, hd + 0.05)); }
  }
  const trim = [
    ...[-1, 1].flatMap(sx => [-1, 1].map(sz => box(0.22, wallTop - base, 0.22, sx * hw, (wallTop + base) / 2, sz * hd))), // corner posts
    box(2 * hw + 0.3, 0.18, 0.25, 0, wallTop - 0.1, front), box(2 * hw + 0.3, 0.18, 0.25, 0, -0.4, front),             // beams
    box(1.2, 0.1, 0.5, 1.4, -1.2 + 1.85, front - 0.25),                                                                   // canopy over the door
  ];
  if (balcony) trim.push(
    box(2 * hw - 0.4, 0.12, 1.0, 0, -0.42, front - 0.55),                                                                 // balcony floor
    box(2 * hw - 0.4, 0.09, 0.08, 0, 0.45, front - 1.02), box(2 * hw - 0.4, 0.09, 0.08, 0, -0.1, front - 1.02),          // balcony rails
    ...[...Array(11)].map((_, k) => box(0.07, 0.55, 0.06, -hw + 0.3 + k * (2 * hw - 0.6) / 10, 0.17, front - 1.02)));     // balusters
  const STDP = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, ...o });
  // strong, warm colours so houses stand out from the snow: barn red, ochre, dark and warm wood
  const walls = barn ? [0x8a2e22, 0x5a3d26, 0x7a2a20, 0x4a3220] : [0xa63a2b, 0xc7792f, 0x8a4a26, 0x6e4128];
  const door = barn ? box(2.2, 2.1, 0.08, 0.6, -1.2 + 1.05 - 0.1, front - 0.04) : box(1, 1.7, 0.08, 1.4, -1.2 + 0.85 - 0.1, front - 0.04);
  return [
    { geo: box(2 * hw, wallTop - base, 2 * hd, 0, (wallTop + base) / 2, 0), mat: STDP(0xffffff), colors: walls.map(c => new THREE.Color(c)) }, // wood / ochre plaster / log cabin
    { geo: mergeGeometries([...roof(0.32, 0, 0.2), ...trim, gable]), mat: STDP(0x5a3520, { flatShading: true, side: THREE.DoubleSide }) }, // dark wood gables, roof, trim
    { geo: mergeGeometries(roof(0.2, 0.8, 0)), mat: STDP(0xf6f9fc, { roughness: 0.95 }) },     // snow on the roof, inset so a dark roof rim outlines the house
    { geo: mergeGeometries(windows), mat: barn ? STDP(0x1c140f) : STDP(0xffd98a, { emissive: 0xc07a10, emissiveIntensity: 1.0 }) },
    shutters.length && { geo: mergeGeometries(shutters), mat: STDP(0xffffff), colors: [0x2f6b3a, 0x9c2a2a, 0x2c4f7a, 0x2f6b3a].map(c => new THREE.Color(c)) },
    { geo: mergeGeometries(barn ? [door] : [door, box(0.55, 1.2, 0.55, 2.1, ridge - 0.15, 1.2)]), mat: STDP(0x3a2a22) }, // door, chimney
  ].filter(Boolean);
};
const HOUSE_TYPES = [houseParts({ balcony: true }), houseParts({ balcony: false }), houseParts({ barn: true })];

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

export { HOUSE, roofLocalY, roofOff, HOUSE_TYPES, DEER, makeDeer };
