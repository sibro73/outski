// ---------- moving things on the slope: NPC skiers, the snowmobile, deer ----------
// Low-poly models in the style of the trees and houses, one Group each (chunks.js scales them by AS and moves them).
// Parts with the same material are merged into one mesh, so a model costs a handful of draw calls.
// Frames: the NPC skier faces -z (downhill, like your skier); the snowmobile and the deer move along +x (chunks.js turns
// them round for the other direction); the deer's legs hang from pivots that main.js swings (rotation.z) while it walks.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, ...o });
const F = (c, o = {}) => M(c, { flatShading: true, ...o }); // faceted, like the trees

const _up = new THREE.Vector3(0, 1, 0), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
// geometries per material, merged into one mesh per material by build()
class Kit {
  constructor() { this.parts = new Map(); }
  put(mat, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    geo.applyMatrix4(_m.compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), new THREE.Vector3(1, 1, 1)));
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat).push(geo.index ? geo.toNonIndexed() : geo);
    return this;
  }
  box(mat, w, h, d, x, y, z, rx, ry, rz) { return this.put(mat, new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz); }
  ball(mat, r, [x, y, z], sx = 1, sy = 1, sz = 1, seg = 10) { return this.put(mat, new THREE.SphereGeometry(r, seg, Math.max(5, seg - 3)).scale(sx, sy, sz), x, y, z); }
  // a tapered limb from a to b (radius ra at a, rb at b)
  limb(mat, a, b, ra, rb, seg = 7) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), dir = B.clone().sub(A), len = dir.length();
    const geo = new THREE.CylinderGeometry(rb, ra, len, seg);
    geo.applyMatrix4(_m.compose(A.add(B).multiplyScalar(0.5), _q.setFromUnitVectors(_up, dir.normalize()), new THREE.Vector3(1, 1, 1)));
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat).push(geo.toNonIndexed());
    return this;
  }
  // a shape drawn in the x/y plane, extruded across z (centred)
  profile(mat, pts, depth, x = 0, y = 0, z = 0) {
    const geo = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([px, py]) => new THREE.Vector2(px, py))), { depth, bevelEnabled: false });
    return this.put(mat, geo.translate(0, 0, -depth / 2), x, y, z);
  }
  // merged geometries, made once per model and shared by every copy
  bake() { return [...this.parts].map(([mat, geos]) => [mergeGeometries(geos), mat]); }
}
const instance = (baked, parent = new THREE.Group()) => {
  for (const [geo, mat] of baked) { const m = new THREE.Mesh(geo, mat); m.castShadow = true; parent.add(m); }
  return parent;
};

// ---------- NPC skier ----------
// Like your skier, a little simpler: knees bent, leaning forward, poles, goggles. Four looks (jacket, pants, head wear).
const matDark = M(0x1c1f24, { roughness: 0.55 }), matSkin = M(0xe9b99a), matGoggle = M(0xff9a1f, { metalness: 0.6, roughness: 0.15, emissive: 0x401800 });
const NPC_LOOKS = [
  { jacket: 0x1f5fd0, pants: 0x1d2a3a, head: 'helmet', hat: 0xf4f4f4, accent: 0x1f5fd0, skis: 0xf2c21b },
  { jacket: 0x2f9e44, pants: 0x2b2f35, head: 'beanie', hat: 0xe3262f, accent: 0xffffff, skis: 0x23262b },
  { jacket: 0xf2c21b, pants: 0x23303f, head: 'helmet', hat: 0x10202f, accent: 0xf2c21b, skis: 0xe3262f },
  { jacket: 0x8e44ad, pants: 0x1d2a3a, head: 'beanie', hat: 0x17a2b8, accent: 0xf4f4f4, skis: 0xf4f4f4 },
].map(l => ({ ...l, mJacket: M(l.jacket), mPants: M(l.pants), mHat: M(l.hat), mAccent: M(l.accent), mSkis: M(l.skis, { roughness: 0.5 }) }));
const npcBaked = NPC_LOOKS.map(L => {
  const k = new Kit();
  for (const s of [-1, 1]) {
    const x = s * 0.14;
    k.box(L.mSkis, 0.1, 0.035, 1.55, x, 0.02, -0.02).box(L.mSkis, 0.1, 0.035, 0.28, x, 0.075, -0.9, 0.5).box(L.mSkis, 0.1, 0.035, 0.18, x, 0.04, 0.82, -0.3);
    k.box(matDark, 0.12, 0.2, 0.27, x, 0.16, 0, -0.12); // boot
    const ankle = [x, 0.26, -0.03], knee = [s * 0.15, 0.56, -0.18], hip = [s * 0.12, 0.84, 0.02];
    k.limb(L.mPants, ankle, knee, 0.07, 0.085).ball(L.mPants, 0.085, knee, 1, 1, 1, 8).limb(L.mPants, knee, hip, 0.09, 0.105);
    const sh = [s * 0.21, 1.3, -0.13], el = [s * 0.31, 1.06, -0.3], hand = [s * 0.3, 0.97, -0.52];
    k.ball(L.mJacket, 0.075, sh, 1, 1, 1, 8).limb(L.mJacket, sh, el, 0.068, 0.06).limb(L.mJacket, el, hand, 0.058, 0.05).ball(matDark, 0.062, hand, 1, 1, 1.2, 8);
    k.limb(matDark, [s * 0.3, 1.04, -0.55], [s * 0.42, 0, 0.34], 0.014, 0.01, 5).limb(matDark, [s * 0.392, 0.09, 0.27], [s * 0.394, 0.1, 0.28], 0.045, 0.045, 8);
  }
  k.ball(L.mPants, 0.13, [0, 0.86, 0.02], 1.6, 0.9, 1.25, 8);
  k.put(L.mJacket, new THREE.CapsuleGeometry(0.205, 0.34, 4, 10), 0, 1.09, -0.06, -0.35);
  k.put(L.mAccent, new THREE.CylinderGeometry(0.209, 0.209, 0.06, 12), 0, 1.17, -0.1, -0.35); // band round the chest
  k.limb(L.mJacket, [0, 1.34, -0.14], [0, 1.43, -0.15], 0.12, 0.1, 10); // collar
  k.ball(matSkin, 0.14, [0, 1.52, -0.14], 1, 1, 1, 12);
  k.box(matDark, 0.25, 0.085, 0.07, 0, 1.54, -0.26).box(matGoggle, 0.22, 0.062, 0.02, 0, 1.54, -0.3);
  if (L.head === 'helmet') {
    k.put(L.mHat, new THREE.SphereGeometry(0.168, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.55), 0, 1.54, -0.13);
    k.box(L.mAccent, 0.035, 0.02, 0.27, 0, 1.705, -0.12);
  } else {
    k.put(L.mHat, new THREE.SphereGeometry(0.164, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.6), 0, 1.57, -0.13);
    k.limb(L.mAccent, [0, 1.555, -0.13], [0, 1.605, -0.13], 0.168, 0.168, 14).ball(L.mAccent, 0.072, [0, 1.76, -0.13], 1, 1, 1, 8);
  }
  return k.bake();
});
function makeNpcSkier(look) { return instance(npcBaked[look % npcBaked.length]); }

// ---------- snowmobile ----------
// Red hood with a windscreen and a headlight, black seat and track, two front skis on struts, a rider holding the bars.
const matSledRed = F(0xd62828, { roughness: 0.45 }), matSledWhite = M(0xf4f4f4, { roughness: 0.5 }), matTrack = F(0x1f2226, { roughness: 0.9 });
const matScreen = M(0x9cc7e6, { metalness: 0.3, roughness: 0.1, transparent: true, opacity: 0.55 }), matLamp = M(0xfff1c4, { emissive: 0xffd27a, emissiveIntensity: 1.2 });
const matTail = M(0xff3030, { emissive: 0xb00000, emissiveIntensity: 0.8 }), matRiderJacket = M(0x2b3a4f), matRiderPants = matDark, matVisor = matDark;
const sledBaked = (() => {
  const k = new Kit();
  // track and tunnel with running boards
  k.box(matTrack, 1.45, 0.36, 0.52, -0.5, 0.2, 0);
  for (let i = 0; i < 9; i++) k.box(matTrack, 0.06, 0.05, 0.54, -1.15 + i * 0.165, 0.035, 0); // lugs
  for (const s of [-1, 1]) k.put(matTrack, new THREE.CylinderGeometry(0.16, 0.16, 0.06, 10), -1.12, 0.2, s * 0.24, Math.PI / 2).put(matTrack, new THREE.CylinderGeometry(0.16, 0.16, 0.06, 10), 0.12, 0.22, s * 0.24, Math.PI / 2);
  k.box(matSledWhite, 1.75, 0.05, 1.0, -0.45, 0.45, 0); // running boards
  k.box(matSledRed, 1.2, 0.42, 0.62, -0.72, 0.66, 0); // rear body under the seat
  // hood: side profile, extruded across; white side stripe; nose
  k.profile(matSledRed, [[-0.15, 0.45], [1.2, 0.42], [1.42, 0.58], [1.12, 0.92], [0.55, 1.08], [0.15, 1.02], [-0.15, 0.86]], 0.86);
  for (const s of [-1, 1]) k.box(matSledWhite, 1.1, 0.07, 0.02, 0.55, 0.66, s * 0.435, 0, 0, 0.12);
  k.box(matLamp, 0.06, 0.1, 0.3, 1.36, 0.68, 0, 0, 0, -0.6);
  // windscreen, handlebar, seat, tail light and grab bar
  k.box(matScreen, 0.04, 0.38, 0.62, 0.5, 1.22, 0, 0, 0, -0.55);
  k.limb(matDark, [0.32, 1.16, -0.38], [0.32, 1.16, 0.38], 0.022, 0.022, 6).limb(matDark, [0.42, 1.0, 0], [0.32, 1.16, 0], 0.03, 0.025, 6);
  k.box(matDark, 1.0, 0.2, 0.48, -0.55, 0.95, 0).box(matDark, 0.45, 0.14, 0.48, -1.05, 1.03, 0);
  k.box(matTail, 0.04, 0.08, 0.3, -1.33, 0.6, 0).limb(matDark, [-1.3, 0.5, -0.32], [-1.3, 0.5, 0.32], 0.03, 0.03, 6);
  // skis with upturned tips on struts
  for (const s of [-1, 1]) {
    const z = s * 0.46;
    k.box(matDark, 1.05, 0.05, 0.13, 1.0, 0.04, z).box(matDark, 0.25, 0.05, 0.13, 1.6, 0.11, z, 0, 0, 0.6);
    k.limb(matDark, [0.95, 0.07, z], [0.78, 0.5, s * 0.3], 0.03, 0.03, 6);
  }
  // rider: sitting, leaning into the bars, helmet with a dark visor
  for (const s of [-1, 1]) {
    const hip = [-0.45, 1.1, s * 0.13], knee = [-0.02, 1.18, s * 0.2], foot = [0.05, 0.55, s * 0.24];
    k.limb(matRiderPants, hip, knee, 0.1, 0.085).ball(matRiderPants, 0.085, knee, 1, 1, 1, 8).limb(matRiderPants, knee, foot, 0.075, 0.065).box(matDark, 0.26, 0.12, 0.13, 0.12, 0.53, s * 0.24);
    const sh = [-0.22, 1.66, s * 0.2], el = [0.05, 1.38, s * 0.3], hand = [0.32, 1.16, s * 0.34];
    k.ball(matRiderJacket, 0.08, sh, 1, 1, 1, 8).limb(matRiderJacket, sh, el, 0.075, 0.065).limb(matRiderJacket, el, hand, 0.065, 0.055).ball(matDark, 0.06, hand, 1, 1, 1, 8);
  }
  k.put(matRiderJacket, new THREE.CapsuleGeometry(0.21, 0.36, 4, 10), -0.33, 1.42, 0, 0, 0, -0.45);
  k.box(matSledWhite, 0.03, 0.3, 0.38, -0.12, 1.47, 0, 0, 0, -0.45); // chest stripe
  k.ball(matSledWhite, 0.17, [-0.15, 1.88, 0], 1.1, 1, 1, 12);
  k.box(matVisor, 0.08, 0.1, 0.24, 0.0, 1.88, 0, 0, 0, -0.2);
  return k.bake();
})();
function makeSnowmobile() { return instance(sledBaked); }

// ---------- deer ----------
// A roe buck: rounded faceted body, light belly and rump patch, slender legs, ears and small antlers.
const matFur = F(0x8b5a32), matRump = F(0xeadfcd), matHoof = F(0x2a1d14), matAntler = F(0xcdb894);
const deerBaked = (() => {
  const k = new Kit();
  k.ball(matFur, 0.3, [0, 1.12, 0], 2.0, 1.0, 0.8, 8);           // barrel
  k.ball(matFur, 0.26, [0.4, 1.17, 0], 1.0, 1.05, 0.9, 7);       // chest
  k.ball(matFur, 0.25, [-0.42, 1.15, 0], 1.0, 1.05, 0.95, 7);    // haunch
  k.ball(matRump, 0.22, [0.05, 0.98, 0], 2.0, 0.55, 0.85, 7);     // belly
  k.ball(matRump, 0.2, [-0.6, 1.15, 0], 0.4, 0.95, 0.9, 7);      // white rump patch
  k.limb(matFur, [0.42, 1.28, 0], [0.72, 1.72, 0], 0.14, 0.09, 7); // neck
  k.ball(matRump, 0.08, [0.66, 1.56, 0], 0.7, 1.4, 0.9, 6);      // throat patch
  k.ball(matFur, 0.12, [0.78, 1.8, 0], 1.35, 0.95, 0.85, 8);     // head
  k.limb(matFur, [0.86, 1.77, 0], [1.03, 1.7, 0], 0.075, 0.045, 7); // muzzle
  k.ball(matHoof, 0.035, [1.04, 1.7, 0], 1, 1, 1, 6);            // nose
  for (const s of [-1, 1]) {
    k.ball(matHoof, 0.02, [0.86, 1.84, s * 0.085], 1, 1, 1, 5); // eye
    k.put(matFur, new THREE.ConeGeometry(0.05, 0.16, 5).scale(1, 1, 0.45), 0.7, 1.95, s * 0.1, s * 0.6, 0, 0.2); // ear
    // small antler: beam up and back, one tine forward, one at the top
    const base = [0.76, 1.9, s * 0.05], mid = [0.74, 2.08, s * 0.08], top = [0.7, 2.24, s * 0.11];
    k.limb(matAntler, base, mid, 0.022, 0.018, 5).limb(matAntler, mid, top, 0.018, 0.01, 5).limb(matAntler, mid, [0.84, 2.16, s * 0.09], 0.014, 0.008, 5);
  }
  k.put(matFur, new THREE.ConeGeometry(0.05, 0.12, 5), -0.66, 1.3, 0, 0, 0, 0.9); // tail
  return k.bake();
})();
// one leg from its pivot (hip / shoulder) down: thigh, slim lower leg (one mesh: four legs swing on their own); back legs
// bend backwards at the hock
const legBaked = hind => {
  const k = new Kit(), hx = hind ? -0.07 : 0.04;
  k.limb(matFur, [0, 0.02, 0], [hx, -0.45, 0], 0.085, 0.045, 6).limb(matFur, [hx, -0.45, 0], [0, -0.86, 0], 0.035, 0.03, 5);
  k.limb(matFur, [0, -0.86, 0], [0.02, -0.93, 0], 0.04, 0.035, 5); // hoof
  return k.bake();
};
const LEGS = { front: legBaked(false), hind: legBaked(true) };
function makeDeer() {
  const g = instance(deerBaked), legs = [];
  for (const [lx, lz, hind] of [[0.42, 0.13, false], [0.42, -0.13, false], [-0.42, 0.13, true], [-0.42, -0.13, true]]) {
    const pivot = new THREE.Group(); pivot.position.set(lx, 0.95, lz); g.add(pivot);
    instance(hind ? LEGS.hind : LEGS.front, pivot); legs.push(pivot);
  }
  return { g, legs };
}

export { makeNpcSkier, makeSnowmobile, makeDeer };
