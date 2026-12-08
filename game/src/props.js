import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RW, S } from './world.js';
// ---------- props ----------
// Each prop is a list of parts { geo, mat, colors? } in a local frame (origin on the ground, +z uphill, +x right),
// drawn per chunk as one InstancedMesh per part.
const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, ...o });
const box = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const cyl = (rt, rb, h, x = 0, y = 0, z = 0, seg = 8) => new THREE.CylinderGeometry(rt, rb, h, seg).translate(x, y, z);
const merge = list => mergeGeometries(list);

const matBark = M(0x5b3a22, { flatShading: true }), matWoodEnd = M(0xc9a26b), matSnowCap = M(0xf6f9fc, { roughness: 0.95 });
const matSteel = M(0x6f7780, { metalness: 0.5, roughness: 0.5 }), matDarkSteel = M(0x30343a, { metalness: 0.4, roughness: 0.6 });
const matPlasterW = M(0xf3efe6), matRoofDark = M(0x4a3a35, { flatShading: true }), matGlassBlue = M(0x2a4a6a, { emissive: 0x0d1b2a, emissiveIntensity: 0.4 });
const matWarm = M(0xffe2a0, { emissive: 0xffb040, emissiveIntensity: 0.9 }), matRedPaint = M(0xc4282f), matIce = M(0xbfe3f7, { roughness: 0.25, metalness: 0.05, emissive: 0x16405e, emissiveIntensity: 0.25, flatShading: true });
const matFenceWood = M(0x7a5232), matWhiteFlag = M(0xffffff, { side: THREE.DoubleSide });
const matWarnOrange = M(0xff5a10, { emissive: 0x7a1e00, emissiveIntensity: 0.35, side: THREE.DoubleSide }), matConcrete = M(0x9ea3a8), matStone = M(0x77736c, { flatShading: true });

// cars: four types in everyday colours (body colour per instance), all low enough that a hop clears them
const CAR_COLORS = [0xb8bcc2, 0xb8bcc2, 0x6b7078, 0x6b7078, 0x23262b, 0x23262b, 0xe6e7e9, 0xe6e7e9, 0x2c3e5c, 0x6e2a33, 0xa89a80, 0x3d5243].map(c => new THREE.Color(c));
const matCarBody = M(0xffffff, { roughness: 0.45, metalness: 0.35 }), matTyre = M(0x1b1d21), matTrim = M(0x2a2d31, { roughness: 0.7 });
const matHead = M(0xfff6d8, { emissive: 0xfff0c0, emissiveIntensity: 1.2 }), matTail = M(0xd62a2a, { emissive: 0xb01010, emissiveIntensity: 0.8 });
// L x W body on wheels of radius wr, cabin cabL long at cabX (+x = front), optional open bed with snow (pickup)
function makeCar({ L, W, wr, bodyH, cabL, cabX, cabH, bed = false }) {
  const bot = wr * 0.75, top = bot + bodyH, cy = top + cabH / 2, wx = L / 2 - wr - 0.4;
  return [
    { geo: merge([box(L, bodyH, W, 0, bot + bodyH / 2, 0), box(cabL, cabH, W - 0.14, cabX, cy, 0)]), mat: matCarBody, colors: CAR_COLORS },
    { geo: merge([box(cabL + 0.04, cabH * 0.62, W - 0.34, cabX, cy + 0.02, 0), box(cabL - 0.36, cabH * 0.6, W - 0.1, cabX, cy + 0.02, 0)]), mat: matGlassBlue }, // windscreens and side windows
    { geo: merge([box(cabL - 0.2, 0.08, W - 0.34, cabX, top + cabH + 0.04, 0), ...(bed ? [box(L / 2 + cabX - cabL / 2 - 0.3, 0.12, W - 0.3, (cabX - cabL / 2 - L / 2) / 2, top + 0.02, 0)] : [])]), mat: matSnowCap },
    { geo: merge([box(0.08, 0.16, W + 0.02, L / 2, bot + 0.05, 0), box(0.08, 0.16, W + 0.02, -L / 2, bot + 0.05, 0)]), mat: matTrim }, // bumpers
    { geo: merge([-wx, wx].flatMap(x => [-1, 1].map(s => new THREE.CylinderGeometry(wr, wr, 0.26, 12).rotateX(Math.PI / 2).translate(x, wr, s * (W / 2 - 0.1))))), mat: matTyre },
    { geo: merge([-1, 1].map(s => box(0.05, 0.13, 0.32, L / 2 + 0.01, top - 0.15, s * (W / 2 - 0.3)))), mat: matHead },
    { geo: merge([-1, 1].map(s => box(0.05, 0.13, 0.28, -L / 2 - 0.01, top - 0.15, s * (W / 2 - 0.25)))), mat: matTail },
  ];
}
// hitbox per type: half length along the road, height (a hop clears all of them); body / roof: heights of the bonnet
// and boot and of the snowy cab roof you can land on, cabX / cabL: where the cab is along the car (+x = front)
const carType = (name, hw, h, p) => ({ name, hw, h, body: p.wr * 0.75 + p.bodyH, roof: p.wr * 0.75 + p.bodyH + p.cabH + 0.08, cabX: p.cabX, cabL: p.cabL, parts: makeCar(p) });
const CAR_TYPES = [
  carType('hatch', 1.85, 0.95, { L: 3.7, W: 1.7, wr: 0.3, bodyH: 0.58, cabL: 2.1, cabX: -0.4, cabH: 0.52 }),
  carType('sedan', 2.2, 0.95, { L: 4.4, W: 1.78, wr: 0.32, bodyH: 0.55, cabL: 2.2, cabX: -0.2, cabH: 0.48 }),
  carType('suv', 2.3, 1.05, { L: 4.6, W: 1.88, wr: 0.38, bodyH: 0.66, cabL: 2.9, cabX: -0.45, cabH: 0.5 }),
  carType('pickup', 2.6, 1.0, { L: 5.2, W: 1.88, wr: 0.38, bodyH: 0.62, cabL: 1.9, cabX: 0.75, cabH: 0.52, bed: true }),
];
const PROPS = {
  // street lamp by the road, arm over the road (+z = towards the road centre)
  lamp: [{ geo: merge([cyl(0.08, 0.11, 5.2, 0, 2.6, 0, 6), box(0.08, 0.08, 1.6, 0, 5.15, 0.75)]), mat: matDarkSteel },
    { geo: box(0.32, 0.12, 0.5, 0, 5.05, 1.45), mat: matWarm }],
  // fallen log lying along local x, unit length and radius (scaled per instance)
  log: [{ geo: new THREE.CylinderGeometry(1, 1, 1, 9).rotateZ(Math.PI / 2), mat: matBark },
    { geo: new THREE.CylinderGeometry(1.04, 1.04, 0.97, 9, 1, false, Math.PI / 2 - 0.75, 1.5).rotateZ(Math.PI / 2), mat: matSnowCap }, // snow along the top
    { geo: new THREE.CylinderGeometry(1.01, 1.01, 0.02, 9).rotateZ(Math.PI / 2).translate(0.5, 0, 0), mat: matWoodEnd },
    { geo: new THREE.CylinderGeometry(1.01, 1.01, 0.02, 9).rotateZ(Math.PI / 2).translate(-0.5, 0, 0), mat: matWoodEnd }],
  stump: [{ geo: cyl(0.32, 0.4, 0.5, 0, 0.2, 0), mat: matBark }, { geo: cyl(0.34, 0.34, 0.08, 0, 0.48, 0), mat: matSnowCap }],
  // 4 m fence segment along x: three posts and two rails
  fence: [{ geo: merge([...[-2, 0, 2].map(x => box(0.12, 0.8, 0.12, x, 0.3, 0)), box(4.1, 0.1, 0.06, 0, 0.5, 0), box(4.1, 0.1, 0.06, 0, 0.2, 0)]), mat: matFenceWood }],
  snowcat: [{ geo: merge([box(2.3, 1.1, 3.0, 0, 1.25, 0), box(1.9, 0.9, 1.5, 0, 2.2, 0.5), box(2.9, 0.9, 0.2, 0, 0.8, -1.9)]), mat: matRedPaint },
    { geo: merge([box(2.25, 0.1, 1.4, 0, 1.85, -0.8), box(1.85, 0.12, 1.45, 0, 2.71, 0.5)]), mat: matSnowCap }, // snow on the bonnet and the cab roof
    { geo: merge([box(0.65, 0.85, 3.6, -1.15, 0.45, 0), box(0.65, 0.85, 3.6, 1.15, 0.45, 0)]), mat: matDarkSteel },
    { geo: box(1.95, 0.6, 1.4, 0, 2.3, 0.45), mat: matGlassBlue }],
  // ice tower, unit size (scaled per instance)
  serac: [{ geo: new THREE.IcosahedronGeometry(1, 0).translate(0, 0.6, 0), mat: matIce }],
  pylon: [{ geo: merge([cyl(0.22, 0.3, 9, 0, 4.5, 0, 8), box(5, 0.3, 0.3, 0, 9, 0), cyl(0.5, 0.6, 0.3, 0, 0.15, 0, 8)]), mat: matSteel }],
  chair: [{ geo: merge([box(0.05, 1.6, 0.05, 0, -0.8, 0), box(1.3, 0.1, 0.55, 0, -1.6, 0), box(1.3, 0.6, 0.08, 0, -1.3, 0.27)]), mat: matDarkSteel },
    { geo: box(1.25, 0.08, 0.5, 0, -1.52, 0), mat: matRedPaint }],
  // slalom gate: pole with a flag panel (colour per instance)
  gate: [{ geo: cyl(0.03, 0.03, 1.9, 0, 0.95, 0, 6), mat: matDarkSteel }, { geo: box(0.02, 0.55, 0.75, 0, 1.55, 0), mat: matWhiteFlag, colors: [0xd8262f, 0x1f5fd0].map(c => new THREE.Color(c)) }],
  // wooden footbridge over a creek: deck spans local z (downhill) and is 7 m wide
  // orange warning triangle on a post uphill of each crevasse, facing uphill (+z); no collision
  warnsign: [{ geo: cyl(0.05, 0.05, 2.0, 0, 1.0, 0, 6), mat: matDarkSteel },
    { geo: new THREE.CylinderGeometry(0.75, 0.75, 0.06, 3).rotateX(Math.PI / 2).rotateZ(Math.PI).translate(0, 2.3, 0.04), mat: matWarnOrange },
    { geo: merge([box(0.1, 0.42, 0.03, 0, 2.38, 0.09), box(0.1, 0.1, 0.03, 0, 2.06, 0.09)]), mat: M(0x1a1a1a) }], // "!"
  // piste marker pole on the valley-side pistes (colour = grade: blue, red, black)
  pistepole: [{ geo: cyl(0.05, 0.05, 1.6, 0, 0.8, 0, 6), mat: M(0xffffff), colors: [0x1f5fd0, 0xd8262f, 0x1a1a1a].map(c => new THREE.Color(c)) }],
  // avalanche barrier: steel posts with a dark net, 4 m along local x, leaning uphill
  barrier: [{ geo: merge([...[-2, 0, 2].map(x => box(0.12, 3.2, 0.12, x, 1.6, 0)), box(4.1, 0.12, 0.12, 0, 3.1, 0), box(4.1, 0.12, 0.12, 0, 0.3, 0)]).rotateX(-0.25), mat: matDarkSteel },
    { geo: box(4, 2.7, 0.04, 0, 1.7, 0).rotateX(-0.25), mat: M(0x2a2e33, { transparent: true, opacity: 0.75 }) }],
  // lift station on the valley side: concrete base reaching down into the slope, wooden hall, bullwheel
  station: [{ geo: box(6, 2, 5, 0, 0, 0), mat: matConcrete },
    { geo: merge([box(5.6, 3, 4.6, 0, 2.5, 0)]), mat: matFenceWood },
    { geo: merge([new THREE.BoxGeometry(6.6, 0.3, 3.2).rotateX(0.4).translate(0, 4.6, 1.2), new THREE.BoxGeometry(6.6, 0.3, 3.2).rotateX(-0.4).translate(0, 4.6, -1.2)]), mat: matSnowCap },
    { geo: cyl(2.3, 2.3, 0.25, 0, 3.6, 0, 16).rotateX(Math.PI / 2), mat: matDarkSteel }],
  // tunnel portal of a cross road in the valley wall: two stone pillars, a lintel, a dark mouth set back towards +x, snow on top
  portal: [{ geo: merge([box(2, 8.5, 2.2, 0, 4.25, -(RW / 2 + 1.1)), box(2, 8.5, 2.2, 0, 4.25, RW / 2 + 1.1), box(2, 3, RW + 4.4, 0, 7, 0)]), mat: matStone },
    { geo: box(0.05, 5.6, RW + 0.1, 0.6, 2.75, 0), mat: new THREE.MeshBasicMaterial({ color: 0x07090c }) }, // the dark tunnel mouth
    { geo: box(0.2, 5.5, RW, 0.8, 2.75, 0), mat: M(0x0b0d10) },
    { geo: box(2.3, 0.35, RW + 4.8, 0, 8.6, 0), mat: matSnowCap }],
  // stone base under buildings on the steep valley sides (unit cube, top at y = 0, scaled per instance)
  plinth: [{ geo: box(1, 1, 1, 0, -0.5, 0), mat: matStone }],
  bridge: [{ geo: merge([box(7, 0.18, 4.6, 0, 0.1, 0), ...[-3.4, 3.4].flatMap(x => [box(0.12, 0.9, 0.12, x, 0.55, -2.1), box(0.12, 0.9, 0.12, x, 0.55, 2.1), box(0.1, 0.1, 4.4, x, 0.95, 0)])]), mat: matFenceWood }],
};
// church: nave across the slope, tower on the uphill end so you see it coming. Footprint 7 x 11 m.
const CHURCH = { hw: 3.6, hd: 5.6 };
PROPS.church = (() => {
  const base = -S * 6 - 3, wallTop = 6;
  const nave = box(7, wallTop - base, 11, 0, (wallTop + base) / 2, 0);
  const roof = [-1, 1].map(s => new THREE.BoxGeometry(4.3, 0.3, 11.6).rotateZ(-s * 0.75).translate(s * 1.55, wallTop + 1.45, 0));
  const tower = box(2.8, 15 - base, 2.8, 0, (15 + base) / 2, 4.2);
  const spire = new THREE.ConeGeometry(2.2, 6, 4).rotateY(Math.PI / 4).translate(0, 18, 4.2);
  const windows = [...[-2.5, 0, 2.5].flatMap(z => [box(0.06, 2.2, 0.9, 3.53, 3, z), box(0.06, 2.2, 0.9, -3.53, 3, z)]), box(1.2, 1.2, 0.06, 0, 12, 5.63), box(1.2, 1.2, 0.06, 0, 12, 2.77)];
  const snow = [-1, 1].map(s => new THREE.BoxGeometry(4.2, 0.14, 11.2).rotateZ(-s * 0.75).translate(s * 1.7, wallTop + 1.45 + 0.16, 0)); // 0.22 m out along the slope normal
  return [{ geo: merge([nave, tower]), mat: matPlasterW }, { geo: merge([...roof, spire]), mat: matRoofDark }, { geo: merge(snow), mat: matSnowCap }, { geo: merge(windows), mat: matGlassBlue },
    { geo: box(0.3, 0.3, 0.06, 0, 13.4, 5.65), mat: matWarm }];
})();

const matWater = M(0x2c5f6e, { roughness: 0.15, metalness: 0.2, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });
const matSnowBridge = new THREE.MeshStandardMaterial({ color: 0xf3f7fb, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -6, side: THREE.DoubleSide });
const matLip = M(0xeef4fa, { roughness: 0.95 });
const matCable = new THREE.LineBasicMaterial({ color: 0x2a2e33 });

const matSnowy = M(0xf3f7fb, { roughness: 0.95, flatShading: true });
// piste gear
const netTex = (() => { // one mesh cell: orange strings on the edges, see-through in the middle
  const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d');
  g.strokeStyle = '#ff6a00'; g.lineWidth = 6; g.strokeRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(14, 3); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const matNet = new THREE.MeshStandardMaterial({ map: netTex, color: 0xffffff, emissive: 0x7a2a00, emissiveIntensity: 0.6, roughness: 0.8, alphaTest: 0.4, side: THREE.DoubleSide });
const matNetFrame = new THREE.MeshStandardMaterial({ color: 0xff6a00, emissive: 0x7a2a00, emissiveIntensity: 0.6, roughness: 0.7 }); // glows a little so it reads orange in the shade
const matCannon = M(0xf2c21b, { metalness: 0.3, roughness: 0.5 }), matSign = M(0x1f5fd0);
PROPS.net = [{ geo: merge([cyl(0.05, 0.05, 1.7, -3, 0.85, 0, 6), cyl(0.05, 0.05, 1.7, 3, 0.85, 0, 6)]), mat: matDarkSteel }, { geo: box(6, 1.25, 0.02, 0, 0.95, 0), mat: matNet }, { geo: merge([box(6.05, 0.08, 0.06, 0, 1.58, 0), box(6.05, 0.08, 0.06, 0, 0.33, 0)]), mat: matNetFrame }];
PROPS.cannon = [{ geo: merge([cyl(0.08, 0.1, 4.4, 0, 2.2, 0, 6), box(0.8, 0.3, 0.8, 0, 0.15, 0)]), mat: matSteel },
  { geo: new THREE.CylinderGeometry(0.42, 0.32, 1.4, 10).rotateX(Math.PI / 2 - 0.35).translate(0, 4.5, -0.35), mat: matCannon }];
PROPS.sign = [{ geo: cyl(0.06, 0.06, 2.2, 0, 1.1, 0, 6), mat: matDarkSteel }, { geo: box(0.7, 0.7, 0.05, 0, 2.0, 0), mat: matSign }];
// ice spikes on glaciers and around frozen lakes: a cluster of sharp, tilted ice shards, unit size (scaled per instance)
const matSpike = new THREE.MeshStandardMaterial({ color: 0xa8dcf5, emissive: 0x1d5a80, emissiveIntensity: 0.35, roughness: 0.12, metalness: 0.1, flatShading: true, transparent: true, opacity: 0.92 });
PROPS.icespike = [{ geo: merge([[0, 0, 1.0, 0.26, 0], [0.42, 0.18, 0.62, 0.18, 0.35], [-0.38, 0.25, 0.7, 0.2, -0.3], [0.12, -0.45, 0.55, 0.16, 0.25], [-0.2, -0.35, 0.45, 0.14, -0.4], [0.5, -0.25, 0.38, 0.12, 0.5]]
  .map(([x, z, h, r, tilt]) => new THREE.ConeGeometry(r, h * 2, 5).translate(0, h, 0).rotateZ(-tilt * Math.sign(x || 1) * 0.6).rotateX(tilt * 0.4).translate(x, 0, z))), mat: matSpike }];
// snowman (smashable)
const matCarrot = M(0xff7a1a), matCoal = M(0x151515);
PROPS.snowman = [{ geo: merge([new THREE.SphereGeometry(0.62, 12, 9).translate(0, 0.55, 0), new THREE.SphereGeometry(0.45, 12, 9).translate(0, 1.38, 0), new THREE.SphereGeometry(0.32, 12, 9).translate(0, 1.98, 0)]), mat: matSnowy },
  { geo: new THREE.ConeGeometry(0.07, 0.4, 8).rotateX(-Math.PI / 2).translate(0, 1.98, -0.45), mat: matCarrot },
  { geo: merge([new THREE.SphereGeometry(0.05, 6, 5).translate(-0.11, 2.08, -0.28), new THREE.SphereGeometry(0.05, 6, 5).translate(0.11, 2.08, -0.28), ...[0, 1, 2].map(k => new THREE.SphereGeometry(0.05, 6, 5).translate(0, 1.25 + k * 0.17, -0.44))]), mat: matCoal }];

// ---------- moving obstacles (individual meshes, shared geometry) ----------
const NPC = { legs: box(0.32, 0.7, 0.18, 0, 0.4, 0), body: new THREE.CapsuleGeometry(0.21, 0.4, 4, 8).translate(0, 1.05, 0), head: new THREE.SphereGeometry(0.16, 10, 8).translate(0, 1.5, 0),
  skis: merge([box(0.09, 0.04, 1.6, -0.13, 0.02, 0), box(0.09, 0.04, 1.6, 0.13, 0.02, 0)]) };
const npcJackets = [0x1f5fd0, 0x2f9e44, 0xf2c21b, 0x8e44ad].map(c => M(c)), matPants = M(0x22262b), matHelmet = M(0xf4f4f4);
function makeNpcSkier(k) {
  const g = new THREE.Group();
  for (const [geo, mat] of [[NPC.legs, matPants], [NPC.body, npcJackets[k % npcJackets.length]], [NPC.head, matHelmet], [NPC.skis, matSteel]]) { const m = new THREE.Mesh(geo, mat); m.castShadow = true; g.add(m); }
  return g;
}
// snowmobile, driving along local +x
const SLED = { body: merge([box(2.2, 0.55, 1.0, 0, 0.6, 0), box(0.9, 0.5, 0.9, -0.3, 1.0, 0)]), glass: box(0.1, 0.45, 0.8, 0.45, 1.2, 0).rotateZ(-0.4),
  track: box(1.6, 0.45, 0.8, -0.35, 0.25, 0), skis: merge([box(1.1, 0.06, 0.12, 0.95, 0.05, -0.4), box(1.1, 0.06, 0.12, 0.95, 0.05, 0.4)]), rider: merge([box(0.4, 0.7, 0.5, -0.35, 1.55, 0), new THREE.SphereGeometry(0.2, 10, 8).translate(-0.3, 2.05, 0)]) };
function makeSnowmobile() {
  const g = new THREE.Group();
  for (const [geo, mat] of [[SLED.body, matRedPaint], [SLED.glass, matGlassBlue], [SLED.track, matDarkSteel], [SLED.skis, matSteel], [SLED.rider, matDarkSteel]]) { const m = new THREE.Mesh(geo, mat); m.castShadow = true; g.add(m); }
  return g;
}

export { CAR_COLORS, CAR_TYPES, PROPS, CHURCH, matWater, matSnowBridge, matLip, matCable, makeNpcSkier, makeSnowmobile };
