import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { $ } from './util.js';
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
// small / medium / big kicker / wind lip: width, length, lip height, launch speed (vy0 + v * vyk), clear landing zone, pole colour
const RAMPS = [
  { w: 1.4, len: 3.5, h: 0.6, vy0: 3, vyk: 0.12, clear: 22, mat: STD(0x3bb273) },
  { w: 1.6, len: 4.5, h: 1.0, vy0: 4, vyk: 0.18, clear: 32, mat: STD(0xff7a1a) },
  { w: 2.2, len: 7.0, h: 1.8, vy0: 5.5, vyk: 0.25, clear: 55, mat: STD(0xe3262f) },
  { w: 3.0, len: 6.0, h: 0.7, vy0: 3, vyk: 0.14, clear: 28, lip: true }, // natural wind lip (snow, no poles)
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


// palettes
const PALETTES = [
  { name: 'Clear Morning', top: '#4f86cf', fog: '#d6e5f4', sun: 0xfff1dc, sunI: 2.6, hs: 0xcfe2ff, hg: 0xeef2f8, hi: 1.0, sp: [-30, 45, 25], fn: 70, ff: 260, snow: false },
  { name: 'Overcast, Snowfall', top: '#8f9cab', fog: '#cdd3da', sun: 0xffffff, sunI: 1.1, hs: 0xe4e9ef, hg: 0xd9dee5, hi: 1.6, sp: [-10, 50, 10], fn: 35, ff: 170, snow: true },
  { name: 'Evening Sun', top: '#4e63a0', fog: '#efc3a2', sun: 0xffb27a, sunI: 2.8, hs: 0xb8c4e8, hg: 0xf3d9c8, hi: 0.8, sp: [45, 18, 20], fn: 60, ff: 240, snow: false },
];

// snowfall (shown for snowy palettes)
const SFN = 1400, sfPos = new Float32Array(SFN * 3);
for (let k = 0; k < SFN * 3; k++) sfPos[k] = (Math.random() - 0.5) * 60;
const sfGeo = new THREE.BufferGeometry(); sfGeo.setAttribute('position', new THREE.BufferAttribute(sfPos, 3));
const snowfall = new THREE.Points(sfGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.09, transparent: true, opacity: 0.9, depthWrite: false }));
snowfall.frustumCulled = false; scene.add(snowfall);

export { renderer, canvas, scene, camera, hemi, sun, canvasTex, skyTex, puffTex, checkerTex, bannerTex, pal, applyPalette, STD, matSnow, matTrunk, matFol, matCap, matRock, matCoin, matRamp, matOrange, matRed, matDeer, matWhite, OVERLAY, matRoad, trunkGeo, folGeo, capGeo, rockGeo, coinGeo, poleGeo, RAMPS, finishPostGeo, finishBannerGeo, matBanner, finishBannerMats, matFinish, rampGeo, PALETTES, SFN, sfPos, sfGeo, snowfall };
