import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { $, mulberry32 } from './util.js';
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
const bannerTex = canvasTex(1024, 96, (g, w, h) => { g.fillStyle = '#e3262f'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = 'italic 800 64px "Barlow Condensed", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('FINISH  ·  OUTSKI  ·  FINISH', w / 2, h / 2 + 2); });

let pal;
function applyPalette(p) {
  pal = p;
  if (scene.background) scene.background.dispose();
  scene.background = skyTex(p.top, p.fog);
  scene.fog = new THREE.Fog(p.fog, p.fn, p.ff);
  hemi.color.set(p.hs); hemi.groundColor.set(p.hg); hemi.intensity = p.hi;
  sun.color.set(p.sun); sun.intensity = p.sunI;
  snowfall.visible = p.snow;
  // peaks take on the haze of the day: far ring almost fog coloured, near ring a bit clearer
  matPeaksFar.color.set(p.fog).lerp(new THREE.Color(0xffffff), 0.35);
  matPeaksNear.color.set(p.fog).lerp(new THREE.Color(0xffffff), 0.2).multiplyScalar(0.95);
  if (p.peak) { matPeaksFar.color.lerp(new THREE.Color(p.peak), 0.5); matPeaksNear.color.lerp(new THREE.Color(p.peak), 0.35); } // alpenglow at sunrise / sunset
  if (p.night) { matPeaksFar.color.set(p.peaks ? p.peaks[0] : 0x26324f); matPeaksNear.color.set(p.peaks ? p.peaks[1] : 0x1b2540); } // moonlit silhouettes
}

// ---------- shared geometry ----------
const STD = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });
const matSnow = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, vertexColors: true });
const matTrunk = STD(0x4a3426, { roughness: 1 }), matFol = STD(0x1f3b2d, { flatShading: true }), matCap = STD(0xf2f6fa, { flatShading: true });
const matRock = STD(0xffffff, { roughness: 0.95, flatShading: true, vertexColors: true }); // granite grey from the vertex colours
const matCoin = new THREE.MeshStandardMaterial({ color: 0xf5bd35, metalness: 0.4, roughness: 0.3, emissive: 0xf0a000, emissiveIntensity: 0.55 }); // glows gold in the shade too
const matCoinStar = new THREE.MeshStandardMaterial({ color: 0xfff0a8, metalness: 0.55, roughness: 0.2, emissive: 0xffc640, emissiveIntensity: 0.55, flatShading: true }); // the embossed star, lighter
const matRamp = STD(0xdfe8f2, { flatShading: true }), matOrange = STD(0xff7a1a), matRed = STD(0xe3262f);
const matDeer = STD(0x8a5a33, { flatShading: true }), matWhite = STD(0xf4efe6);
const OVERLAY = { polygonOffset: true, side: THREE.DoubleSide };
// roads: one texture tile = 8 m of road (u along the road in metres, v across): grainy asphalt, white edge lines,
// a dashed yellow centre line and a bit of snow blown onto the edges
const roadTex = canvasTex(256, 128, (g, w, h) => {
  g.fillStyle = '#4f545b'; g.fillRect(0, 0, w, h);
  const r = mulberry32(5); // seeded: the same grain on every page load (the video frames must not change)
  for (let k = 0; k < 2600; k++) { const c = 60 + r() * 50; g.fillStyle = `rgba(${c},${c + 3},${c + 8},.55)`; g.fillRect(r() * w, r() * h, 2, 2); }
  g.fillStyle = '#3e4349'; g.fillRect(0, h * 0.30, w, h * 0.06); g.fillRect(0, h * 0.64, w, h * 0.06); // darker tyre tracks
  g.fillStyle = '#eef2f5'; g.fillRect(0, h * 0.08, w, h * 0.035); g.fillRect(0, h * 0.885, w, h * 0.035); // edge lines
  g.fillStyle = '#f2c21b'; g.fillRect(0, h * 0.485, w * 0.4, h * 0.03); // dashed centre line, 3.2 m dash per 8 m
  const sn = g.createLinearGradient(0, 0, 0, h); sn.addColorStop(0, 'rgba(240,245,250,.95)'); sn.addColorStop(0.06, 'rgba(240,245,250,0)'); sn.addColorStop(0.94, 'rgba(240,245,250,0)'); sn.addColorStop(1, 'rgba(240,245,250,.95)');
  g.fillStyle = sn; g.fillRect(0, 0, w, h);
});
roadTex.wrapS = THREE.RepeatWrapping; roadTex.repeat.set(1 / 8, 1); roadTex.anisotropy = 4;
const matRoad = new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.9, ...OVERLAY, polygonOffsetFactor: -2 });
// zebra crossing where the safe lanes cross a road (u along the crossing in metres: bars every metre)
const zebraTex = canvasTex(64, 8, (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = '#f4f6f8'; g.fillRect(0, 0, w * 0.55, h); });
zebraTex.wrapS = THREE.RepeatWrapping;
const matZebra = new THREE.MeshStandardMaterial({ map: zebraTex, transparent: true, roughness: 0.8, ...OVERLAY, polygonOffsetFactor: -3 });
const matKerb = STD(0xb9bec4, { ...OVERLAY, polygonOffsetFactor: -3 });
const trunkGeo = new THREE.CylinderGeometry(0.12, 0.2, 1.4, 6).translate(0, 0.7, 0);
const folGeo = mergeGeometries([new THREE.ConeGeometry(1.9, 3, 8).translate(0, 2.3, 0), new THREE.ConeGeometry(1.45, 3, 8).translate(0, 3.7, 0)]);
const capGeo = new THREE.ConeGeometry(0.75, 1.2, 8).translate(0, 4.75, 0);
// boulder: a lumpy, slightly flattened icosahedron (same lumps every time), cool granite grey, darker towards the
// ground, with a few warm and lichen-green facets
const rockGeo = (() => {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position, col = [];
  const hash = (x, y, z) => { const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return s - Math.floor(s); };
  const key = i => [p.getX(i), p.getY(i), p.getZ(i)].map(v => Math.round(v * 1000) / 1000); // shared corners move together
  const dark = new THREE.Color(0x4f5459), light = new THREE.Color(0x9a9fa4), warm = new THREE.Color(0x8b7d6b), moss = new THREE.Color(0x6f7a5a), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = key(i), n = 0.8 + 0.32 * hash(x, y, z);
    p.setXYZ(i, x * n, (y < 0 ? y * 0.7 : y) * n * 0.9, z * n);
  }
  for (let f = 0; f < p.count; f += 3) { // one colour per facet
    const y = (p.getY(f) + p.getY(f + 1) + p.getY(f + 2)) / 3, h = hash(p.getX(f), y, p.getZ(f));
    c.copy(dark).lerp(light, Math.min(1, Math.max(0, 0.45 + 0.5 * y + 0.25 * (h - 0.5))));
    if (h > 0.86) c.lerp(warm, 0.5); else if (h < 0.08 && y > -0.2) c.lerp(moss, 0.55);
    for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals(); return g;
})();
// snow cap on rocks: the upper part of a slightly bigger rock, flattened below
const rockCapGeo = (() => {
  const g = new THREE.IcosahedronGeometry(1.0, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { p.setY(i, Math.max(p.getY(i) * 0.9, 0.66)); } // only the top: the grey flanks stay visible
  g.computeVertexNormals(); return g;
})();
// tree variants, each a list of instanced parts; foliage is tinted per tree (colors)
const FOL_TINTS = [0x1f3b2d, 0x24432f, 0x1a3328, 0x2c4a33].map(c => new THREE.Color(c));
const matFolTint = STD(0xffffff, { flatShading: true }), matBareWood = STD(0x6b5644, { flatShading: true, roughness: 1 });
const cone = (r, h, y, seg = 8) => new THREE.ConeGeometry(r, h, seg).translate(0, y, 0);
const TREES = [
  // 0 fir (the classic)
  [{ geo: trunkGeo, mat: matTrunk }, { geo: folGeo, mat: matFolTint, colors: FOL_TINTS }, { geo: capGeo, mat: matCap }],
  // 1 slim tall spruce
  [{ geo: new THREE.CylinderGeometry(0.1, 0.17, 1.8, 6).translate(0, 0.9, 0), mat: matTrunk },
    { geo: mergeGeometries([cone(1.35, 3, 2.4), cone(1.05, 2.8, 3.9), cone(0.75, 2.6, 5.3)]), mat: matFolTint, colors: FOL_TINTS },
    { geo: cone(0.5, 1.1, 6.6), mat: matCap }],
  // 2 snow-laden fir: snow on every tier
  [{ geo: trunkGeo, mat: matTrunk }, { geo: folGeo, mat: matFolTint, colors: FOL_TINTS },
    { geo: mergeGeometries([cone(1.55, 1.0, 3.25), cone(1.15, 1.0, 4.65), cone(0.75, 1.2, 4.75)]), mat: matCap }],
  // 3 old wide fir
  [{ geo: new THREE.CylinderGeometry(0.16, 0.26, 1.2, 6).translate(0, 0.6, 0), mat: matTrunk },
    { geo: mergeGeometries([cone(2.4, 2.6, 2.0), cone(1.9, 2.4, 3.2), cone(1.3, 2.2, 4.3)]), mat: matFolTint, colors: FOL_TINTS },
    { geo: mergeGeometries([cone(1.4, 0.8, 3.95), cone(0.8, 1.0, 5.0)]), mat: matCap }],
  // 4 bare larch: trunk and a few branches with a little snow
  [{ geo: mergeGeometries([new THREE.CylinderGeometry(0.06, 0.18, 5.5, 6).translate(0, 2.75, 0),
      ...[1.6, 2.3, 3.0, 3.7, 4.4].map((y, k) => new THREE.BoxGeometry(1.8 - k * 0.25, 0.07, 0.07).rotateZ(0.35).rotateY(k * 1.3).translate(0, y, 0))]), mat: matBareWood },
    { geo: mergeGeometries([1.6, 3.0, 4.4].map((y, k) => new THREE.BoxGeometry(1.2 - k * 0.25, 0.05, 0.1).rotateZ(0.35).rotateY(k * 2.6).translate(0, y + 0.06, 0))), mat: matCap }],
];
// lift the branches of the firs by TREE_LIFT so the lower trunk is free and you can see the tree's foot and the gaps
const TREE_LIFT = 1.0;
for (const parts of TREES.slice(0, 4)) for (const p of parts) {
  if (p.mat === matTrunk) { const g = p.geo.clone(); g.computeBoundingBox(); const h = g.boundingBox.max.y; p.geo = g.scale(1, (h + TREE_LIFT) / h, 1); }
  else p.geo = p.geo.clone().translate(0, TREE_LIFT, 0);
}
// pistes on the valley sides: groomed corduroy lines along the run
const corduroyTex = canvasTex(4, 64, (g, w, h) => { for (let y = 0; y < h; y++) { const v = 236 + (y % 4 < 2 ? 12 : 0); g.fillStyle = `rgb(${v},${v + 2},${v + 6})`; g.fillRect(0, y, w, 1); } });
corduroyTex.wrapS = corduroyTex.wrapT = THREE.RepeatWrapping; corduroyTex.repeat.set(1, 6);
const matPiste = new THREE.MeshStandardMaterial({ map: corduroyTex, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide });
// distant peaks: two jagged rings around the camera beyond the valley walls, hazy and unaffected by fog.
// Each column has a rock base, a snow line and a (snowy if high enough) summit.
function peakRing(radius, amp, seed, snowLine) {
  const n = 220, pos = [], col = [], idx = [];
  let a = seed;
  const rnd = () => (a = (a * 16807) % 2147483647) / 2147483647;
  const ph = [...Array(5)].map(() => rnd() * 6.28), rock = [0.5, 0.57, 0.68], snow = [1, 1, 1], haze = [1, 1, 1];
  for (let k = 0; k <= n; k++) {
    const t = k / n * Math.PI * 2;
    const ridge = 1 - Math.abs(Math.sin(t * 9 + ph[0])), sharp = 1 - Math.abs(Math.sin(t * 23 + ph[1]));
    const hgt = amp * (0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * 3 + ph[2])) + 0.3 * ridge * ridge + 0.12 * sharp * sharp + 0.05 * rnd());
    const x = Math.sin(t) * radius, z = Math.cos(t) * radius, sl = Math.min(hgt, snowLine);
    pos.push(x, -115, z, x, sl, z, x, hgt, z);
    const f = Math.min(1, Math.max(0, (hgt - snowLine) / (0.3 * snowLine))), top = rock.map((c, q) => c + (snow[q] - c) * f);
    col.push(...haze, ...rock, ...top); // foot fades into the haze (material colour = fog), snow grows on the higher summits
    if (k < n) for (const r of [0, 1]) { const o = k * 3 + r; idx.push(o, o + 3, o + 1, o + 1, o + 3, o + 4); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); return g;
}
const matPeaksFar = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide });
const matPeaksNear = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide });
const peaks = new THREE.Group();
peaks.add(new THREE.Mesh(peakRing(570, 150, 12345, 85), matPeaksFar), new THREE.Mesh(peakRing(500, 110, 777, 70), matPeaksNear));
peaks.children.forEach((m, k) => { m.renderOrder = -2 + k; m.frustumCulled = false; });
scene.add(peaks);
// coin: a disc with a raised, bevelled rim (turned profile) standing upright, and an embossed star on both faces
const coinGeo = (() => {
  const prof = [[0, -0.028], [0.33, -0.028], [0.35, -0.046], [0.4, -0.05], [0.425, -0.03], [0.425, 0.03], [0.4, 0.05], [0.35, 0.046], [0.33, 0.028], [0, 0.028]];
  return new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), 32).rotateX(Math.PI / 2);
})();
const coinStarGeo = (() => {
  const sh = new THREE.Shape();
  for (let k = 0; k < 10; k++) { const a = Math.PI / 2 + k * Math.PI / 5, r = k % 2 ? 0.11 : 0.25; sh[k ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  const one = new THREE.ExtrudeGeometry(sh, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.01, bevelSegments: 1 });
  return mergeGeometries([one.clone().translate(0, 0, 0.024), one.clone().rotateY(Math.PI).translate(0, 0, -0.024)]);
})();
const poleGeo = new THREE.CylinderGeometry(0.05, 0.05, 1.6);
// pole colour per kicker size (small / medium / big); the kicker data itself is in world.js RAMPS
// jump colours by size (small green, medium orange, big red); they glow a little so jumps stand out on the snow
const RAMP_MATS = [0x3bb273, 0xff7a1a, 0xe3262f].map(c => STD(c, { emissive: c, emissiveIntensity: 0.35 }));
const flagGeo = new THREE.BoxGeometry(0.03, 0.42, 0.62).translate(0, -0.21, -0.31); // hangs from the pole top, pointing uphill
const lipStripeGeo = new THREE.BoxGeometry(3.24, 0.05, 0.4).rotateX(-Math.atan(1 / 4.5)).translate(0, 0.99, -2.05); // on top of the ramp at the lip
const finishPostGeo = new THREE.CylinderGeometry(0.25, 0.25, 6.5, 10), finishBannerGeo = new THREE.BoxGeometry(19.5, 1.5, 0.2);
const matBanner = new THREE.MeshStandardMaterial({ map: bannerTex }), finishBannerMats = [matRed, matRed, matRed, matRed, matBanner, matBanner];
checkerTex.wrapS = THREE.RepeatWrapping;
const matFinish = new THREE.MeshStandardMaterial({ map: checkerTex, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide });
const rampGeo = (() => {
  const g = new THREE.BoxGeometry(3.2, 1, 4.5); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getZ(i) > 0 && p.getY(i) > 0) p.setY(i, -0.5);
  g.translate(0, 0.5, 0); g.computeVertexNormals(); return g;
})();


// palettes
const PALETTES = [
  { name: 'Clear Morning', top: '#4f86cf', fog: '#d6e5f4', sun: 0xfff1dc, sunI: 2.6, hs: 0xcfe2ff, hg: 0xeef2f8, hi: 1.0, sp: [-30, 45, 25], fn: 70, ff: 260, snow: false },
  { name: 'Overcast, Snowfall', top: '#8f9cab', fog: '#cdd3da', sun: 0xffffff, sunI: 1.1, hs: 0xe4e9ef, hg: 0xd9dee5, hi: 1.6, sp: [-10, 50, 10], fn: 35, ff: 170, snow: true },
  { name: 'Evening Sun', top: '#4e63a0', fog: '#efc3a2', sun: 0xffb27a, sunI: 2.8, hs: 0xb8c4e8, hg: 0xf3d9c8, hi: 0.8, sp: [45, 18, 20], fn: 60, ff: 240, snow: false, peak: '#ffb08a' },
  { name: 'Fog', top: '#b9c2cb', fog: '#c8cfd6', sun: 0xffffff, sunI: 0.9, hs: 0xe8ecf0, hg: 0xd5dae0, hi: 1.7, sp: [-10, 50, 10], fn: 10, ff: 70, snow: false },
  { name: 'Night', top: '#050b1c', fog: '#0c1630', sun: 0x9db4ff, sunI: 0.55, hs: 0x5a6c9c, hg: 0x1c2640, hi: 0.55, sp: [-25, 40, 15], fn: 25, ff: 150, snow: false, night: true },
  { name: 'Crisp', top: '#2f6fd0', fog: '#e4eff9', sun: 0xf4f8ff, sunI: 2.7, hs: 0xc6dcff, hg: 0xe6f0fa, hi: 1.05, sp: [-35, 40, 30], fn: 75, ff: 280, snow: false },
  // 6 sunrise: the low sun ahead down the valley, long shadows towards you, pink peaks
  { name: 'Sunrise', top: '#55639f', fog: '#f2c4b8', sun: 0xffbd8c, sunI: 2.4, hs: 0xc9c2ee, hg: 0xf6dad0, hi: 0.85, sp: [-40, 14, -30], fn: 60, ff: 240, snow: false, peak: '#ffaaa0' },
  // 7 blue hour: the sun is gone, the sky still glows violet, lamps and headlamp on
  { name: 'Blue Hour', top: '#1b2454', fog: '#5f6699', sun: 0xb7a8ff, sunI: 0.75, hs: 0x8790cc, hg: 0x3a3f68, hi: 0.75, sp: [40, 16, 20], fn: 35, ff: 190, snow: false, night: true, peaks: [0x6a6a9e, 0x4b4f80] },
  // 8 night snowfall: dark, flakes in the headlamp
  { name: 'Night Snowfall', top: '#070d22', fog: '#151e3a', sun: 0x9db4ff, sunI: 0.45, hs: 0x5a6c9c, hg: 0x1c2640, hi: 0.6, sp: [-25, 40, 15], fn: 18, ff: 115, snow: true, night: true },
];

// snowfall (shown for snowy palettes)
const SFN = 1400, sfPos = new Float32Array(SFN * 3);
{ const r = mulberry32(9); for (let k = 0; k < SFN * 3; k++) sfPos[k] = (r() - 0.5) * 60; } // seeded, like the road grain
const sfGeo = new THREE.BufferGeometry(); sfGeo.setAttribute('position', new THREE.BufferAttribute(sfPos, 3));
const snowfall = new THREE.Points(sfGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.09, transparent: true, opacity: 0.9, depthWrite: false }));
snowfall.frustumCulled = false; scene.add(snowfall);

export { coinStarGeo, matCoinStar, matZebra, matKerb, flagGeo, lipStripeGeo, RAMP_MATS, rockCapGeo, TREES, matPiste, peaks, renderer, canvas, scene, camera, hemi, sun, canvasTex, skyTex, puffTex, checkerTex, bannerTex, pal, applyPalette, STD, matSnow, matTrunk, matFol, matCap, matRock, matCoin, matRamp, matOrange, matRed, matDeer, matWhite, OVERLAY, matRoad, trunkGeo, folGeo, capGeo, rockGeo, coinGeo, poleGeo, finishPostGeo, finishBannerGeo, matBanner, finishBannerMats, matFinish, rampGeo, PALETTES, SFN, sfPos, sfGeo, snowfall };
