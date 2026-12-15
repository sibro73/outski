import { initAds, offerReward } from './ads.js';
import { AU, initAudio, setGain, sfx, toggleMute } from './audio.js';
import { carX, traffic, chunks, ensureChunks, hideInstance, inBox, inCrevasse, onSnowBridge, resetChunks, updateChunkAnims, warmChunk, warmCrevasse } from './chunks.js';
import { roofOff } from './houses.js';
import { PALETTES, SFN, applyPalette, camera, canvas, pal, peaks, puffTex, renderer, scene, sfGeo, sfPos, snowfall, sun } from './render.js';
import { $, DAYNUM, LS, TODAY, WEEK, clamp, ease, fmt, fmtTime, lerp, mulberry32, now, rngFor } from './util.js';
import { forkSpeed, baseSpeedAt, piecesIn, rampLaunchV, slopeSpeed, launchSec, laneHalf, sectionAt, slopeAt, BIOME_NAMES, EDGE, FIN, ICE, L, PLAY, ROAD, S, SNOW, STEP, biome, creekAt, height, laneX, makeWorld, mogulAt, setWorld, surface, world } from './world.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createApi } from './api.js';
import './legal.js';
import { botEndlessSeed, makeBot, simulateCrash, simulateRider } from './bot.js';
import { roomLink } from './room.js';
import { badgeTiers, TIER_NAMES } from './badges.js';
import { badgeIcon } from './badgeicons.js';
import { isNew, rarityOf, rarityRank } from './shopx.js';
import { initReplay, poseAt } from './replay.js';
import { jiggleOffset, stepJiggle } from './jiggle.js';
import { encodeTrace, decodeTrace, newTrace, traceEvent, traceSample } from './trace.js';
import { cleanRunTime as cleanRunTimeFor, dailyRiders, dailySeed, mockRoster as mockRosterFor, mockRows as mockRowsFor, withMocks as mergeMocks } from './mocks.js';
import RULES from '../../rules.json';
// the daily map comes from the date and rules.json dailySeed: change its suffix to roll a new mountain (today and every day after)
const MAP_SEED = dailySeed(TODAY);
import SHOP from '../../shop.json';


// ---------- skier ----------
// The look comes from the shop (shop.json): what you ride (skis, snowboard or sled: looks only, the physics is the same
// for everybody), jacket, pants, head (helmet / cap / bobble hat), the colour of the skis / board / sled and the trail.
// Each ride is its own figure (a group under body, only the worn one visible); the head wear sits in headWrap, which
// moves to where the head of the worn figure is.
const skier = new THREE.Group(), body = new THREE.Group();
skier.add(body);
const SHOP_ITEMS = new Map(SHOP.items.map(i => [i.id, i]));
const LOOK = (() => {
  const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, ...o });
  const L = { jacket: M(0xe3262f), pants: M(0x1d2a3a), head: M(0x10202f), headAccent: M(0xffffff), skis: M(0xf4f4f4), skiAccent: M(0xffffff), heads: {}, stripes: [], rides: {}, mirrors: [],
    goggle: M(0xff9a1f, { metalness: 0.6, roughness: 0.15, emissive: 0x401800 }), gogFrame: M(0x1c1f24, { roughness: 0.55 }), gloves: M(0x1c1f24, { roughness: 0.6 }),
    poles: M(0xb9c0c8, { metalness: 0.7, roughness: 0.3 }), back: M(0xc8202a), backAccent: M(0x1c1f24), backs: {} };
  const headWrap = new THREE.Group(); headWrap.name = 'headWrap'; body.add(headWrap);
  const backWrap = new THREE.Group(); backWrap.name = 'backWrap'; body.add(backWrap); // what you carry on your back, at the torso of the worn figure
  const BACK_AT = { ski: [[0, 1.08, -0.06], -0.35], snowboard: [[0.02, 1.1, 0], 0], sled: [[0, 0.72, 0.32], 0.25] }; // torso centre and lean per figure
  const HEAD_AT = { ski: [0, 0, 0], snowboard: [0, 0, 0.1], sled: [0, -0.4, 0.52] }; // head wear offset per figure
  const ride = name => { const g = new THREE.Group(); g.name = 'ride-' + name; g.visible = name === 'ski'; body.add(g); L.rides[name] = g; return g; };
  let T = ride('ski'); // the figure being built
  const dark = M(0x1c1f24, { roughness: 0.55 }), boot = M(0x2b3038, { roughness: 0.45 }), steel = M(0xb9c0c8, { metalness: 0.7, roughness: 0.3 });
  const skin = M(0xe9b99a), goggle = L.goggle;
  const add = (geo, mat, x, y, z, rx = 0, rz = 0, parent = T) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, 0, rz); m.castShadow = true; parent.add(m); return m; };
  // a limb from a to b, radius ra at a and rb at b
  const _up = new THREE.Vector3(0, 1, 0);
  const seg = (a, b, ra, rb, mat, n = 10) => {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), dir = B.clone().sub(A), len = dir.length();
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rb, ra, len, n), mat);
    m.position.copy(A).add(B).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(_up, dir.normalize()); m.castShadow = true; T.add(m); return m;
  };
  const ball = (p, r, mat, sx = 1, sy = 1, sz = 1) => add(new THREE.SphereGeometry(r, 14, 10).scale(sx, sy, sz), mat, ...p);
  // glutes: two cheeks in the pants colour on the back of the hips; they stay separate meshes (not baked) because they
  // jiggle on their own (jiggle.js). rest = where they sit, side = left / right (the two do not move in step)
  const glutes = [];
  // The shape: a sphere bent into a cheek (+z = back, side = which cheek): full and pushed back at the bottom, flatter at
  // the top where it runs into the lower back, flat on the inner face so the two meet in a cleft, a crease underneath
  // where it meets the thigh, tilted with the crouch. rotY turns it for the snowboarder, who stands sideways.
  const gluteGeo = side => {
    const g = new THREE.SphereGeometry(1, 22, 16), P = g.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i);
      const low = Math.max(0, -v.y), high = Math.max(0, v.y);
      if (v.z > 0) v.z *= (1 + 0.45 * low) * (1 - 0.4 * high);        // round and full below, flat into the back above
      else v.z *= 0.75;                                                 // the front sits inside the hips
      if (v.x * side < 0) v.x *= 0.5;                                   // inner face: flat, the cleft
      else v.x *= 1 + 0.12 * low;                                       // outer side: a little wider at the bottom
      if (v.y < -0.45) { v.y = -0.45 + (v.y + 0.45) * 0.45; v.z += 0.12 * low; } // the crease above the thigh
      P.setXYZ(i, v.x, v.y, v.z);
    }
    g.scale(0.115, 0.11, 0.105).rotateX(0.22); // tilted with the crouch: the top leans back with the hips
    g.computeVertexNormals();
    return g;
  };
  const glute = (p, side, rotY = 0) => {
    const m = add(gluteGeo(side), L.pants, ...p); m.rotation.y = rotY;
    m.name = 'glute'; m.userData = { rest: [...p], side }; glutes.push(m); return m;
  };
  for (const s of [-1, 1]) {
    const x = s * 0.14;
    // ski: plank with an upturned tip and tail, a top stripe in the accent colour and a binding
    add(new THREE.BoxGeometry(0.095, 0.035, 1.55), L.skis, x, 0.02, -0.02);
    add(new THREE.BoxGeometry(0.095, 0.035, 0.28), L.skis, x, 0.075, -0.91, 0.5);
    add(new THREE.BoxGeometry(0.095, 0.035, 0.18), L.skis, x, 0.04, 0.83, -0.3);
    L.stripes.push(add(new THREE.BoxGeometry(0.035, 0.008, 1.3), L.skiAccent, x, 0.041, -0.05));
    add(new THREE.BoxGeometry(0.1, 0.05, 0.38), dark, x, 0.06, 0.02);
    // boot with a buckle, bent leg (shin forward, thigh back), knee
    add(new THREE.BoxGeometry(0.13, 0.2, 0.3), boot, x, 0.17, 0.0, -0.12);
    add(new THREE.BoxGeometry(0.135, 0.025, 0.12), steel, x, 0.22, -0.11, -0.12);
    const ankle = [x, 0.25, -0.03], knee = [s * 0.15, 0.55, -0.18], hip = [s * 0.12, 0.82, 0.02];
    seg(ankle, knee, 0.07, 0.08, L.pants); ball(knee, 0.08, L.pants);
    seg(knee, hip, 0.085, 0.1, L.pants);
    // arm: shoulder, elbow out a little, glove forward; pole from the glove back to the snow behind the boots
    const sh = [s * 0.21, 1.29, -0.13], el = [s * 0.31, 1.05, -0.3], hand = [s * 0.3, 0.97, -0.52];
    ball(sh, 0.072, L.jacket); seg(sh, el, 0.066, 0.06, L.jacket); ball(el, 0.058, L.jacket); seg(el, hand, 0.056, 0.05, L.jacket);
    ball(hand, 0.06, L.gloves, 1, 1, 1.2);
    const top = [s * 0.3, 1.06, -0.55], tip = [s * 0.4, 0.0, 0.34];
    seg(top, [s * 0.302, 0.9, -0.5], 0.022, 0.02, dark, 8); // grip
    seg([s * 0.302, 0.9, -0.5], tip, 0.014, 0.01, L.poles, 6);
    const bk = new THREE.Vector3(...tip).lerp(new THREE.Vector3(...top), 0.1);
    seg([bk.x, bk.y - 0.004, bk.z], [bk.x, bk.y + 0.004, bk.z], 0.045, 0.045, dark, 10); // basket
  }
  // hips, torso leaning forward, jacket hem, zip, collar, neck
  ball([0, 0.84, 0.02], 0.13, L.pants, 1.6, 0.9, 1.25);
  for (const s of [-1, 1]) glute([s * 0.06, 0.77, 0.12], s);
  add(new THREE.CapsuleGeometry(0.2, 0.34, 6, 14), L.jacket, 0, 1.08, -0.06, -0.35);
  add(new THREE.CylinderGeometry(0.215, 0.205, 0.09, 14), L.jacket, 0, 0.9, 0.0, -0.35);
  add(new THREE.BoxGeometry(0.018, 0.4, 0.012), dark, 0, 1.1, -0.255, -0.35);
  add(new THREE.CylinderGeometry(0.1, 0.12, 0.1, 14), L.jacket, 0, 1.38, -0.15, -0.2);
  add(new THREE.CylinderGeometry(0.055, 0.06, 0.1, 10), skin, 0, 1.42, -0.15);
  // head with goggles (frame, lens, strap)
  add(new THREE.SphereGeometry(0.14, 16, 12), skin, 0, 1.5, -0.14);
  add(new THREE.BoxGeometry(0.25, 0.085, 0.07), L.gogFrame, 0, 1.52, -0.26);
  add(new THREE.BoxGeometry(0.22, 0.062, 0.02), goggle, 0, 1.52, -0.3);
  add(new THREE.CylinderGeometry(0.152, 0.152, 0.035, 18, 1, true), L.gogFrame, 0, 1.53, -0.13, 0.08);
  // head wear: one group per style, only the worn one is visible
  const head = style => { const g = new THREE.Group(); g.name = 'head-' + style; headWrap.add(g); L.heads[style] = g; return g; };
  const helmet = head('helmet');
  add(new THREE.SphereGeometry(0.165, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), L.head, 0, 1.52, -0.13, 0, 0, helmet);
  add(new THREE.BoxGeometry(0.03, 0.02, 0.26), L.headAccent, 0, 1.685, -0.12, 0, 0, helmet); // stripe over the top
  const cap = head('cap');
  add(new THREE.SphereGeometry(0.158, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), L.head, 0, 1.54, -0.13, 0, 0, cap);
  add(new THREE.BoxGeometry(0.22, 0.02, 0.16), L.head, 0, 1.555, -0.3, 0.12, 0, cap);
  const beanie = head('beanie');
  add(new THREE.SphereGeometry(0.162, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), L.head, 0, 1.55, -0.13, 0, 0, beanie);
  add(new THREE.CylinderGeometry(0.165, 0.165, 0.05, 16), L.headAccent, 0, 1.56, -0.13, 0, 0, beanie);
  add(new THREE.SphereGeometry(0.07, 10, 8), L.headAccent, 0, 1.74, -0.13, 0, 0, beanie);
  // back: one group per style around the torso centre (y up the torso, +z its back), only the worn one visible
  const back = style => { const g = new THREE.Group(); g.name = 'back-' + style; g.visible = false; backWrap.add(g); L.backs[style] = g; return g; };
  const pack = back('backpack');
  add(new THREE.BoxGeometry(0.3, 0.36, 0.14), L.back, 0, 0.0, 0.25, 0, 0, pack);
  add(new THREE.BoxGeometry(0.31, 0.11, 0.15), L.backAccent, 0, 0.15, 0.255, 0, 0, pack);              // lid
  add(new THREE.BoxGeometry(0.2, 0.12, 0.05), L.back, 0, -0.08, 0.335, 0, 0, pack);                    // front pocket
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.045, 0.34, 0.02), L.backAccent, s * 0.1, 0.02, 0.18, 0, 0, pack); // straps
  const scarf = back('scarf');
  add(new THREE.TorusGeometry(0.115, 0.045, 8, 18), L.back, 0, 0.27, -0.06, Math.PI / 2 - 0.2, 0, scarf);
  add(new THREE.BoxGeometry(0.09, 0.34, 0.03), L.back, 0.07, 0.1, 0.2, 0.35, 0.12, scarf);             // the end blowing back
  add(new THREE.BoxGeometry(0.095, 0.05, 0.035), L.backAccent, 0.09, -0.07, 0.26, 0.35, 0.12, scarf);  // fringe
  const cape = back('cape');
  add(new THREE.BoxGeometry(0.46, 0.66, 0.025), L.back, 0, -0.06, 0.25, 0.16, 0, cape);
  add(new THREE.BoxGeometry(0.44, 0.07, 0.1), L.backAccent, 0, 0.27, 0.13, 0, 0, cape);                // collar
  // snowboarder: standing sideways on the board (front foot downhill), knees bent, looking down the slope
  T = ride('snowboard');
  add(new THREE.BoxGeometry(0.28, 0.03, 1.2), L.skis, 0, 0.035, 0);
  for (const z of [-0.6, 0.6]) add(new THREE.CylinderGeometry(0.14, 0.14, 0.03, 18).scale(1, 1, 0.8), L.skis, 0, 0.045 + Math.abs(z) * 0.03, z); // round nose and tail
  L.stripes.push(add(new THREE.BoxGeometry(0.05, 0.008, 1.05), L.skiAccent, 0, 0.054, 0));
  for (const s of [-1, 1]) {
    const z = s * 0.24;
    add(new THREE.BoxGeometry(0.27, 0.05, 0.15), dark, 0, 0.07, z);                    // binding
    add(new THREE.BoxGeometry(0.06, 0.2, 0.15), dark, -0.12, 0.17, z);                 // highback
    add(new THREE.BoxGeometry(0.26, 0.17, 0.13), boot, 0.01, 0.17, z);                 // boot
    const ankle = [0.03, 0.26, z], knee = [0.14, 0.55, s * 0.2], hip = [0.0, 0.84, s * 0.12];
    seg(ankle, knee, 0.07, 0.08, L.pants); ball(knee, 0.08, L.pants); seg(knee, hip, 0.085, 0.1, L.pants);
  }
  ball([0, 0.86, 0], 0.13, L.pants, 1.25, 0.9, 1.6);
  for (const s of [-1, 1]) glute([-0.12, 0.79, s * 0.06], s, -Math.PI / 2); // sideways on the board: the back is -x (the highback side)
  add(new THREE.CapsuleGeometry(0.2, 0.34, 6, 14).scale(0.85, 1, 1.1), L.jacket, 0.02, 1.1, 0, 0, -0.12);
  add(new THREE.CylinderGeometry(0.1, 0.12, 0.1, 14), L.jacket, 0.04, 1.38, -0.04);
  for (const [s, el, hand] of [[-1, [0.12, 1.08, -0.42], [0.14, 0.98, -0.62]], [1, [0.12, 1.06, 0.36], [0.2, 0.92, 0.42]]]) { // front arm out downhill, back arm low
    const sh = [0.03, 1.3, s * 0.21];
    ball(sh, 0.072, L.jacket); seg(sh, el, 0.066, 0.06, L.jacket); ball(el, 0.058, L.jacket); seg(el, hand, 0.056, 0.05, L.jacket); ball(hand, 0.06, L.gloves, 1, 1, 1.2);
  }
  add(new THREE.CylinderGeometry(0.055, 0.06, 0.1, 10), skin, 0.03, 1.42, -0.05);
  add(new THREE.SphereGeometry(0.14, 16, 12), skin, 0, 1.5, -0.04);
  add(new THREE.BoxGeometry(0.25, 0.085, 0.07), L.gogFrame, 0, 1.52, -0.16);
  add(new THREE.BoxGeometry(0.22, 0.062, 0.02), goggle, 0, 1.52, -0.2);
  add(new THREE.CylinderGeometry(0.152, 0.152, 0.035, 18, 1, true), L.gogFrame, 0, 1.53, -0.03, 0.08);
  // sled: sitting on a Davos sledge (wooden slats in the skis colour on curled steel runners), feet forward, hands on the frame
  T = ride('sled');
  for (const s of [-1, 1]) {
    const x = s * 0.22;
    add(new THREE.BoxGeometry(0.035, 0.04, 1.05), dark, x, 0.03, 0.06);              // runner
    seg([x, 0.03, -0.46], [x, 0.2, -0.64], 0.02, 0.02, dark, 6); seg([x, 0.2, -0.64], [x, 0.31, -0.5], 0.02, 0.02, dark, 6); // curled front
    for (const z of [-0.36, 0.06, 0.46]) seg([x, 0.05, z], [x * 0.95, 0.27, z], 0.025, 0.025, L.skis, 6); // posts
    add(new THREE.BoxGeometry(0.05, 0.05, 1.08), L.skis, x * 0.95, 0.29, 0.05);       // side rail
  }
  for (const x of [-0.12, 0, 0.12]) add(new THREE.BoxGeometry(0.09, 0.025, 0.96), L.skis, x, 0.31, 0.05); // slats
  L.stripes.push(add(new THREE.BoxGeometry(0.03, 0.008, 0.9), L.skiAccent, 0, 0.327, 0.05));
  for (const z of [-0.36, 0.46]) add(new THREE.BoxGeometry(0.5, 0.03, 0.06), L.skis, 0, 0.28, z); // cross bars
  for (const s of [-1, 1]) {
    const hip = [s * 0.11, 0.44, 0.28], knee = [s * 0.14, 0.6, -0.06], ankle = [s * 0.16, 0.42, -0.4];
    seg(hip, knee, 0.1, 0.085, L.pants); ball(knee, 0.08, L.pants); seg(knee, ankle, 0.08, 0.07, L.pants);
    add(new THREE.BoxGeometry(0.13, 0.26, 0.2), boot, s * 0.16, 0.36, -0.5, 0.5);
    const sh = [s * 0.21, 0.94, 0.38], el = [s * 0.31, 0.68, 0.32], hand = [s * 0.25, 0.4, 0.14];
    ball(sh, 0.072, L.jacket); seg(sh, el, 0.066, 0.06, L.jacket); ball(el, 0.058, L.jacket); seg(el, hand, 0.056, 0.05, L.jacket); ball(hand, 0.06, L.gloves, 1, 1, 1.2);
  }
  ball([0, 0.45, 0.32], 0.13, L.pants, 1.6, 0.9, 1.25);
  add(new THREE.CapsuleGeometry(0.2, 0.34, 6, 14), L.jacket, 0, 0.72, 0.32, 0.25);
  add(new THREE.CylinderGeometry(0.1, 0.12, 0.1, 14), L.jacket, 0, 0.98, 0.39, 0.2);
  add(new THREE.CylinderGeometry(0.055, 0.06, 0.1, 10), skin, 0, 1.02, 0.38);
  add(new THREE.SphereGeometry(0.14, 16, 12), skin, 0, 1.1, 0.38);
  add(new THREE.BoxGeometry(0.25, 0.085, 0.07), L.gogFrame, 0, 1.12, 0.26);
  add(new THREE.BoxGeometry(0.22, 0.062, 0.02), goggle, 0, 1.12, 0.22);
  add(new THREE.CylinderGeometry(0.152, 0.152, 0.035, 18, 1, true), L.gogFrame, 0, 1.13, 0.39, 0.08);
  // fewer draw calls: the body never bends, so all parts of a figure with the same material become one mesh (about 50
  // meshes -> 10, each drawn twice with the shadow). The head wear stays in its groups and the stripes stay apart: they
  // are switched on and off with the shop items. The glutes stay apart too: they jiggle.
  const bake = (g, list) => { const geos = list.map(m => { m.updateMatrix(); return m.geometry.clone().applyMatrix4(m.matrix); }); for (const m of list) { g.remove(m); m.geometry.dispose(); } return mergeGeometries(geos); };
  const one = (g, geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; g.add(m); return m; };
  const stripes = [];
  for (const g of Object.values(L.rides)) {
    const byMat = new Map(), mine = g.children.filter(m => L.stripes.includes(m));
    for (const m of g.children) if (m.isMesh && !mine.includes(m) && !glutes.includes(m)) { if (!byMat.has(m.material)) byMat.set(m.material, []); byMat.get(m.material).push(m); }
    for (const [mat, list] of byMat) one(g, bake(g, list), mat);
    if (mine.length) stripes.push(one(g, bake(g, mine), L.skiAccent));
  }
  L.stripes = stripes;
  // shows one figure on the skier or a copy of it (the ghost, the video podium) and puts the head wear on its head
  L.showRide = (root, name) => root.traverse(o => {
    if (o.name && o.name.startsWith('ride-')) o.visible = o.name === 'ride-' + name;
    if (o.name === 'headWrap') o.position.set(...HEAD_AT[name]);
    if (o.name === 'backWrap') { o.position.set(...BACK_AT[name][0]); o.rotation.set(BACK_AT[name][1], 0, 0); }
  });
  return L;
})();
// ---------- patterns: a small canvas texture per pattern and colours, drawn once and shared ----------
const patternCache = new Map();
function patternTex(pattern, color, accent) {
  const key = pattern + color + accent; if (patternCache.has(key)) return patternCache.get(key);
  const N = 128, c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d');
  const rnd = mulberry32([...key].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7));
  x.fillStyle = color; x.fillRect(0, 0, N, N); x.fillStyle = accent; x.strokeStyle = accent;
  const star = (cx, cy, r) => { x.beginPath(); for (let k = 0; k < 10; k++) { const a = k * Math.PI / 5 - Math.PI / 2, rr = k % 2 ? r * 0.45 : r; x.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); } x.fill(); };
  if (pattern === 'stripes') for (let y = 8; y < N; y += 32) x.fillRect(0, y, N, 12);
  else if (pattern === 'dots') for (let y = 0; y < 4; y++) for (let i = 0; i < 4; i++) { x.beginPath(); x.arc(i * 32 + (y % 2 ? 24 : 8), y * 32 + 16, 7, 0, 7); x.fill(); }
  else if (pattern === 'check') for (let y = 0; y < 8; y++) for (let i = 0; i < 8; i++) { if ((i + y) % 2) x.fillRect(i * 16, y * 16, 16, 16); }
  else if (pattern === 'chevron') { x.lineWidth = 11; for (let y = -16; y < N + 32; y += 40) { x.beginPath(); for (let i = 0; i <= 4; i++) x.lineTo(i * 32, y + (i % 2 ? 22 : 0)); x.stroke(); } }
  else if (pattern === 'zigzag') { x.lineWidth = 7; for (let y = 10; y < N; y += 34) { x.beginPath(); for (let i = 0; i <= 8; i++) x.lineTo(i * 16, y + (i % 2 ? 12 : 0)); x.stroke(); } }
  else if (pattern === 'block') { x.fillRect(0, 0, N, N * 0.42); x.fillStyle = '#ffffff'; x.fillRect(0, N * 0.42, N, 6); }
  else if (pattern === 'camo') { for (let k = 0; k < 26; k++) { x.fillStyle = k % 3 ? accent : new THREE.Color(color).multiplyScalar(0.7).getStyle(); x.beginPath(); x.ellipse(rnd() * N, rnd() * N, 8 + rnd() * 16, 5 + rnd() * 10, rnd() * 3, 0, 7); x.fill(); } }
  else if (pattern === 'stars') { for (let k = 0; k < 22; k++) { x.globalAlpha = 0.5 + rnd() * 0.5; star(rnd() * N, rnd() * N, 2 + rnd() * 5); } x.globalAlpha = 1; }
  else if (pattern === 'flames') { // tongues of fire rising from the bottom edge
    const g = x.createLinearGradient(0, N, 0, N * 0.25); g.addColorStop(0, '#ffd23f'); g.addColorStop(0.45, accent); g.addColorStop(1, accent); x.fillStyle = g;
    x.beginPath(); x.moveTo(0, N); for (let i = 0; i <= 8; i++) { const fx = i * 16, top = N * (0.25 + rnd() * 0.35); x.quadraticCurveTo(fx - 6, N * 0.75, fx, top); x.quadraticCurveTo(fx + 4, N * 0.7, fx + 8, N * 0.8); } x.lineTo(N, N); x.fill();
  } else if (pattern === 'rainbow') ['#ff3fa4', '#ff7a1a', '#f2c21b', '#3bb273', '#1f5fd0', '#8e44ad'].forEach((col, i) => { x.fillStyle = col; x.fillRect(0, i * N / 6, N, N / 6 + 1); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  patternCache.set(key, t); return t;
}
// puts an item on a material: part 'main' (colour or pattern), 'accent', 'lens' (goggle glass) or 'frame'
function dress(mat, item, part = 'main') {
  const tex = part === 'main' && item.pattern ? patternTex(item.pattern, item.color, item.accent || '#ffffff') : null;
  if (!!mat.map !== !!tex) mat.needsUpdate = true;
  mat.map = tex;
  mat.color.set(tex ? '#ffffff' : part === 'accent' ? item.accent || '#ffffff' : part === 'frame' ? item.accent || '#1c1f24' : item.color);
  if (part === 'lens') { mat.metalness = item.mirror ? 0.95 : 0.6; mat.roughness = item.mirror ? 0.06 : 0.15; mat.emissive.set(item.color).multiplyScalar(item.mirror ? 0.1 : 0.25); return; }
  mat.metalness = item.metal && part !== 'frame' ? 0.8 : 0; mat.roughness = item.metal && part !== 'frame' ? 0.3 : 0.7;
}
// the sets you wear completely (every item of the set on): they make you glitter
function setsWorn(lo) {
  const ids = new Set(Object.values(lo));
  return (SHOP.sets || []).filter(st => { const items = SHOP.items.filter(i => i.set === st.id); return items.length && items.every(i => ids.has(i.id)); });
}
// trail effect of the worn trail item, read by the spray emitter in the frame loop
let trailLook = { color: new THREE.Color(0xffffff), accent: null, sparkle: false, rainbow: false, glitter: null }, lensRainbow = false;
const lookOf = (lo, slot) => SHOP_ITEMS.get(lo[slot]) || SHOP_ITEMS.get(SHOP.defaults[slot]);
// the materials of one figure dressed in a loadout (your skier: LOOK's own materials; others: copies)
function dressAll(m, lo) {
  const it = slot => lookOf(lo, slot);
  dress(m.jacket, it('jacket')); dress(m.pants, it('pants'));
  const h = it('helmet'); dress(m.head, h); dress(m.headAccent, h, 'accent');
  const sk = it('skis'); dress(m.skis, sk); dress(m.skiAccent, sk, 'accent');
  const g = it('goggles'); dress(m.goggle, g, 'lens'); dress(m.gogFrame, g, 'frame');
  dress(m.gloves, it('gloves')); dress(m.poles, it('poles'));
  const b = it('back'); dress(m.back, b); dress(m.backAccent, b, 'accent');
  return { h, sk, b };
}
function applyLoadout(lo) {
  const { h, sk, b } = dressAll(LOOK, lo), it = slot => lookOf(lo, slot);
  for (const [style, g] of Object.entries(LOOK.heads)) g.visible = style === (h.style || 'helmet');
  for (const [style, g] of Object.entries(LOOK.backs)) g.visible = style === b.style;
  for (const m of LOOK.stripes) m.visible = !!sk.accent && !sk.pattern;
  const rd = it('ride').ride || 'ski';
  for (const root of [skier, ...LOOK.mirrors]) LOOK.showRide(root, rd);
  const tr = it('trail'), sets = setsWorn(lo);
  trailLook = { color: new THREE.Color(tr.color), accent: tr.accent ? new THREE.Color(tr.accent) : null, sparkle: !!tr.sparkle, rainbow: !!tr.rainbow, glitter: sets.length ? new THREE.Color(sets[0].color) : null };
  lensRainbow = !!it('goggles').rainbow;
}
scene.add(skier);

// ---------- night: a headlamp lights the slope ahead of the skier (always in the scene, so no shader rebuilds) ----------
const headlamp = new THREE.SpotLight(0xfff1d6, 0, 60, 0.62, 0.6, 1.0);
scene.add(headlamp, headlamp.target);
let night = false;
function setNight(on) { night = on; headlamp.intensity = on ? 90 : 0; }

// ---------- particles: spray, snowfall, trail ----------
const SPN = 240, spPos = new Float32Array(SPN * 3).fill(-1e4), sp = [];
for (let k = 0; k < SPN; k++) sp.push({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
let spIdx = 0;
const spCol = new Float32Array(SPN * 3).fill(1); // per-particle colour: white snow, or the colour of the worn trail
const spGeo = new THREE.BufferGeometry(); spGeo.setAttribute('position', new THREE.BufferAttribute(spPos, 3)); spGeo.setAttribute('color', new THREE.BufferAttribute(spCol, 3));
const spray = new THREE.Points(spGeo, new THREE.PointsMaterial({ color: 0xffffff, vertexColors: true, size: 0.28, map: puffTex, transparent: true, depthWrite: false }));
spray.frustumCulled = false; scene.add(spray);
function emit(x, y, z, vx, vy, vz, col = null) {
  const k = spIdx, p = sp[k]; spIdx = (spIdx + 1) % SPN; Object.assign(p, { life: 0.5 + Math.random() * 0.35, x, y, z, vx, vy, vz });
  if (col) spCol.set([col.r, col.g, col.b], k * 3); else spCol.fill(1, k * 3, k * 3 + 3);
  spGeo.attributes.color.needsUpdate = true;
}
// colour of the next ski-spray particle from the worn trail item
const _tc = new THREE.Color();
function trailColor() {
  if (trailLook.rainbow) return _tc.setHSL((clock * 0.6 + Math.random() * 0.15) % 1, 0.9, 0.62);
  if (trailLook.accent) return _tc.copy(trailLook.color).lerp(trailLook.accent, Math.random());
  return _tc.copy(trailLook.color);
}


// ---------- shop effects: landing, finish and crash bursts (items with fx in shop.json) ----------
// Their own particles: longer lives, own gravity and drag (confetti floats, sparks fall, stardust rises).
const FXN = 600, fxPos = new Float32Array(FXN * 3).fill(-1e4), fxCol = new Float32Array(FXN * 3).fill(1), fxP = [], fxQueue = [];
for (let k = 0; k < FXN; k++) fxP.push({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, g: 0, drag: 0 });
let fxIdx = 0;
const fxGeo = new THREE.BufferGeometry(); fxGeo.setAttribute('position', new THREE.BufferAttribute(fxPos, 3)); fxGeo.setAttribute('color', new THREE.BufferAttribute(fxCol, 3));
const fxPoints = new THREE.Points(fxGeo, new THREE.PointsMaterial({ color: 0xffffff, vertexColors: true, size: 0.3, map: puffTex, transparent: true, depthWrite: false }));
fxPoints.frustumCulled = false; scene.add(fxPoints);
const _fc = new THREE.Color();
function fxOne(x, y, z, vx, vy, vz, col, life, g, drag) {
  const k = fxIdx; fxIdx = (fxIdx + 1) % FXN; Object.assign(fxP[k], { life, x, y, z, vx, vy, vz, g, drag });
  fxCol.set([col.r, col.g, col.b], k * 3);
}
// a burst of item's kind at (x, y, z) (y: the snow there); colours from the item (rainbow: every hue)
let fxBursts = 0; // how many bursts so far (tests)
function fxBurst(item, x, y, z) {
  if (!item || !item.fx || item.fx === 'none') return;
  fxBursts++;
  const c1 = new THREE.Color(item.color), c2 = new THREE.Color(item.accent || item.color);
  const col = (k, n) => item.rainbow ? _fc.setHSL((k / n + Math.random() * 0.05) % 1, 0.9, 0.6) : _fc.copy(Math.random() < 0.6 ? c1 : c2);
  const R = Math.random, ball = (n, sp, cy, life, g, drag) => { for (let k = 0; k < n; k++) { const u = R() * 2 - 1, a = R() * 6.283, r = Math.sqrt(1 - u * u), v = sp * (0.6 + R() * 0.4); fxOne(x, cy, z, Math.cos(a) * r * v, u * v, Math.sin(a) * r * v, col(k, n), life * (0.7 + R() * 0.5), g, drag); } };
  switch (item.fx) {
    case 'sparks': for (let k = 0; k < 46; k++) { const a = R() * 6.283, v = 3 + R() * 4; fxOne(x, y + 0.2, z, Math.cos(a) * v, 2 + R() * 4, Math.sin(a) * v, col(k, 46), 0.45 + R() * 0.3, 12, 0.5); } break;
    case 'ring': for (let k = 0; k < 56; k++) { const a = k / 56 * 6.283; fxOne(x, y + 0.15, z, Math.cos(a) * 7, 0.4, Math.sin(a) * 7, col(k, 56), 0.7, 0, 2.5); } break;
    case 'stardust': for (let k = 0; k < 50; k++) fxOne(x + (R() - 0.5) * 1.2, y + R() * 0.6, z + (R() - 0.5) * 1.2, (R() - 0.5) * 0.8, 1 + R() * 1.6, (R() - 0.5) * 0.8, col(k, 50), 1 + R() * 0.6, -0.6, 0.8); break;
    case 'confetti': for (let k = 0; k < 80; k++) { const a = R() * 6.283, v = 1 + R() * 3; fxOne(x, y + 1, z, Math.cos(a) * v, 3 + R() * 4, Math.sin(a) * v, col(k, 80), 1.6 + R() * 0.8, 3.5, 1.6); } break;
    case 'snow': ball(110, 7, y + 0.8, 1.1, 7, 1.2); break;
    case 'hearts': for (let k = 0; k < 36; k++) fxOne(x + (R() - 0.5) * 1.6, y + 0.8 + R(), z + (R() - 0.5) * 1.6, (R() - 0.5) * 0.6, 0.8 + R() * 1.2, (R() - 0.5) * 0.6, col(k, 36), 1.8 + R() * 0.6, -0.4, 0.6); break;
    case 'coins': for (let k = 0; k < 70; k++) fxOne(x + (R() - 0.5) * 3, y + 4 + R() * 2.5, z + (R() - 0.5) * 3, 0, -R() * 2, 0, col(k, 70), 1.6, 6, 0.3); break;
    case 'stars': for (let k = 0; k < 18; k++) { const a = k / 18 * 6.283; fxOne(x + Math.cos(a) * 0.4, y + 1.1, z + Math.sin(a) * 0.4, Math.cos(a) * 1.4, 0.4, Math.sin(a) * 1.4, col(k, 18), 1.3, 0, 1.2); } break;
    case 'feathers': for (let k = 0; k < 60; k++) { const a = R() * 6.283, v = 1 + R() * 2.5; fxOne(x, y + 0.6, z, Math.cos(a) * v, 1.5 + R() * 3, Math.sin(a) * v, col(k, 60), 2.2 + R(), 1.2, 2.2); } break;
    case 'fireworks': for (let b = 0; b < 3; b++) fxQueue.push({ at: clock + b * 0.45, run: () => { const bx = x + (R() - 0.5) * 4, bz = z + (R() - 0.5) * 3, by = y + 2.6 + R() * 1.4; const keep = item; const one = { ...keep, rainbow: false, color: keep.rainbow ? '#' + _fc.setHSL(R(), 0.9, 0.6).getHexString() : b % 2 ? keep.accent : keep.color, accent: null };
      for (let k = 0; k < 70; k++) { const u = R() * 2 - 1, a = R() * 6.283, r = Math.sqrt(1 - u * u), v = 5 * (0.8 + R() * 0.2); fxOne(bx, by, bz, Math.cos(a) * r * v, u * v, Math.sin(a) * r * v, _fc.set(one.color), 1.2 + R() * 0.4, 2.5, 1.4); } } }); break;
  }
  fxGeo.attributes.color.needsUpdate = true;
}
function updateFx(dt) {
  for (let q = fxQueue.length - 1; q >= 0; q--) if (clock >= fxQueue[q].at) { fxQueue[q].run(); fxQueue.splice(q, 1); fxGeo.attributes.color.needsUpdate = true; }
  for (let k = 0; k < FXN; k++) {
    const p = fxP[k];
    if (p.life > 0) {
      p.life -= dt; p.vy -= p.g * dt; const f = Math.max(0, 1 - p.drag * dt); p.vx *= f; p.vy *= f; p.vz *= f;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; fxPos[k * 3] = p.x; fxPos[k * 3 + 1] = p.y; fxPos[k * 3 + 2] = p.z;
      if (p.life <= 0) fxPos[k * 3 + 1] = -1e4;
    }
  }
  fxGeo.attributes.position.needsUpdate = true;
}

// ski tracks: two thin grooves, one per ski (0.28 m apart), each sample has 4 vertices (outer/inner edge of both)
const TN = 260, trail = [], SKI_GAP = 0.14, GROOVE = 0.035; // half distance between the skis, half width of a groove
const trPos = new Float32Array(TN * 4 * 3), trIdx = [];
for (let i = 0; i < TN - 1; i++) { const a = 4 * i, b = a + 4; trIdx.push(a, b, a + 1, a + 1, b, b + 1, a + 2, b + 2, a + 3, a + 3, b + 2, b + 3); }
const trGeo = new THREE.BufferGeometry(); trGeo.setAttribute('position', new THREE.BufferAttribute(trPos, 3)); trGeo.setIndex(trIdx);
const trailMesh = new THREE.Mesh(trGeo, new THREE.MeshBasicMaterial({ color: 0xa3b5ca, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }));
trailMesh.frustumCulled = false; scene.add(trailMesh);
function rebuildTrail() {
  for (let i = 0; i < trail.length; i++) {
    const s = trail[i], n = trail[Math.min(i + 1, trail.length - 1)], p = trail[Math.max(i - 1, 0)];
    let dx = n.x - p.x, dd = n.d - p.d; const l = Math.hypot(dx, dd) || 1; dx /= l; dd /= l;
    const y = height(s.x, s.d) + 0.04, g = GROOVE * s.w; // w = 0: no track (in the air)
    const off = [-SKI_GAP - g, -SKI_GAP + g, SKI_GAP - g, SKI_GAP + g];
    for (let k = 0; k < 4; k++) trPos.set([s.x + dd * off[k], y, -(s.d - dx * off[k])], (i * 4 + k) * 3);
  }
  trGeo.attributes.position.needsUpdate = true;
  trGeo.setDrawRange(0, Math.max(0, trail.length - 1) * 12);
}

// ---------- avalanche ----------
// The cloud is two batches of camera-facing quads (big puffs, small dust in front) instead of 190 sprites,
// so it costs two draw calls.
const puffs = [], dust = [], quad = new THREE.PlaneGeometry(1, 1);
const puffMat = new THREE.MeshBasicMaterial({ map: puffTex, transparent: true, depthWrite: false });
const dustMat = new THREE.MeshBasicMaterial({ map: puffTex, color: 0xf4f7fb, transparent: true, depthWrite: false, opacity: 0.8 });
const puffMesh = new THREE.InstancedMesh(quad, puffMat, 150), dustMesh = new THREE.InstancedMesh(quad, dustMat, 40);
{
  const ar = mulberry32(7), col = new THREE.Color();
  for (let k = 0; k < 150; k++) {
    puffs.push({ ox: (ar() * 2 - 1) * 64, oy: ar(), od: -ar() * 30, size: 9 + ar() * 16, ph: ar() * 6.28, sp: 0.5 + ar() });
    puffMesh.setColorAt(k, col.setHSL(0.6, 0.14, 0.74 + ar() * 0.16));
  }
  for (let k = 0; k < 40; k++) dust.push({ life: 0, x: 0, d: 0, y: 0 });
}
for (const m of [puffMesh, dustMesh]) { m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); }
const _bq = new THREE.Quaternion(), _bz = new THREE.Quaternion(), _bp = new THREE.Vector3(), _bs = new THREE.Vector3(), _bm = new THREE.Matrix4(), _zAxis = new THREE.Vector3(0, 0, 1);
// one quad facing the camera, turned by angle around the view direction
function billboard(mesh, k, x, y, z, size, angle) {
  _bq.copy(camera.quaternion).multiply(_bz.setFromAxisAngle(_zAxis, angle));
  mesh.setMatrixAt(k, _bm.compose(_bp.set(x, y, z), _bq, _bs.set(size, size, 1)));
}
let avaX = 0; // the avalanche front follows you sideways across the wide slope
function updateAvalanche(dt, gap) {
  const on = st.growth > 0;
  puffMesh.visible = dustMesh.visible = on;
  if (!on) return;
  avaX = lerp(avaX, st.x, 1 - Math.exp(-dt * 1.5));
  const aD = st.aD, growth = st.growth, time = clock;
  puffs.forEach((p, k) => {
    const d = aD + p.od, x = avaX + p.ox + Math.sin(time * p.sp + p.ph) * 2, front = 1 + p.od / 30;
    const hgt = growth * (3 + p.oy * 20 * (0.5 + 0.5 * front));
    const sc = p.size * (0.4 + 0.6 * growth) * (1 + 0.08 * Math.sin(time * 2 * p.sp + p.ph));
    billboard(puffMesh, k, x, height(x, d) + hgt * 0.6 + p.size * 0.25 * growth, -d, sc, time * 0.2 * p.sp + p.ph);
  });
  puffMat.opacity = 0.95 * Math.min(1, growth * 1.5);
  puffMesh.instanceMatrix.needsUpdate = true;
  const prox = clamp(1 - gap / 35, 0, 1);
  dust.forEach((q, k) => {
    if (q.life <= 0 && Math.random() < prox * dt * 4) { q.life = 1.6; q.d = aD; q.x = st.x + (Math.random() - 0.5) * 30; q.y = 1 + Math.random() * 7; q.v = st.aV + 8 + Math.random() * 6; q.sz = 4 + Math.random() * 5; }
    if (q.life > 0) { q.life -= dt; q.d += q.v * dt; }
    // fading out = shrinking (one shared opacity for the batch)
    billboard(dustMesh, k, q.x, height(q.x, q.d) + q.y, -q.d, q.life > 0 ? q.sz * Math.min(1, q.life) : 0, 0);
  });
  dustMesh.instanceMatrix.needsUpdate = true;
}

// ---------- input ----------
const keys = {}, touches = new Map();
let jumpQ = false, tL = false, tR = false, tUp = false;
addEventListener('keydown', e => {
  if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  if (/^Digit[1-6]$/.test(e.code) && link && roomState) { link.emote(+e.code.slice(5) - 1); return; } // a reaction to the room
  if (spec) { // watching the race: switch riders, Esc back to the results
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') specStep(-1); else if (e.code === 'ArrowRight' || e.code === 'KeyD') specStep(1);
    else if (e.code === 'Escape') stopSpectate();
    if (['ArrowLeft', 'ArrowRight', 'Escape'].includes(e.code)) e.preventDefault();
    return;
  }
  if ((e.code === 'Escape' || e.code === 'KeyP') && phase === 'play' && !adPlaying) { e.preventDefault(); setPause(!paused); return; }
  if (paused) { if (e.code === 'KeyR' && !roomRun) { setPause(false); restartRun(); } else if (e.code === 'KeyM') toggleMute(); return; }
  keys[e.code] = true;
  tutKey(e.code);
  if (['Space', 'ArrowUp', 'KeyW'].includes(e.code)) jumpQ = true;
  if (e.code === 'KeyM') toggleMute();
  // result screen: any key plays again (not M = sound, Tab / Escape / modifiers), once it has been up for a moment
  const onButton = document.activeElement && document.activeElement.tagName === 'BUTTON' && ['Enter', 'Space', 'NumpadEnter'].includes(e.code); // the button handles that itself
  if (phase === 'over' && e.code === 'KeyC' && !$('revive').hidden) { watchReviveAd(); return; }
  // R: restart right away, while riding or on the result screen (same mode; an unfinished run just ends)
  if (e.code === 'KeyR' && !adPlaying && !roomRun && (phase === 'play' || phase === 'over')) { e.preventDefault(); restartRun(); return; }
  if (phase === 'over' && !adPlaying && !$('over').hidden && !onButton && overT - overShownT > 0.25 && !['KeyM', 'Tab', 'Escape', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(e.code)) { e.preventDefault(); $('again').click(); }
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
// tUp = a swipe-up finger still held down (backflip in the air)
function updTouch() { tL = tR = tUp = false; for (const o of touches.values()) { if (o.j) { tUp = true; continue; } if (o.x < innerWidth / 2) tL = true; else tR = true; } }
canvas.addEventListener('touchstart', e => { e.preventDefault(); for (const t of e.changedTouches) touches.set(t.identifier, { x: t.clientX, y0: t.clientY, j: false }); if (tut.cur) tutDone(); updTouch(); }, { passive: false });
canvas.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) { const o = touches.get(t.identifier); if (!o) continue; o.x = t.clientX; if (!o.j && o.y0 - t.clientY > 45) { o.j = true; jumpQ = true; } } updTouch(); }, { passive: false });
const endTouch = e => { for (const t of e.changedTouches) touches.delete(t.identifier); updTouch(); };
canvas.addEventListener('touchend', endTouch); canvas.addEventListener('touchcancel', endTouch);
let autopilot = null; // debug only: a bot (bot.js) rides the live game, for gameplay clips (__dd.autopilot)
function readInput() {
  if (__DEBUG__ && autopilot) return autopilot(st);
  let steer = 0;
  if (keys.ArrowLeft || keys.KeyA) steer -= 1;
  if (keys.ArrowRight || keys.KeyD) steer += 1;
  if (!(tL && tR)) steer += (tR ? 1 : 0) - (tL ? 1 : 0); // both sides held = frontflip in the air
  const jump = jumpQ; jumpQ = false;
  // in the air: down / Shift / both sides = frontflip, up / held swipe = backflip, up + left/right = air roll
  const flip = (keys.ArrowDown || keys.KeyS || keys.ShiftLeft || keys.ShiftRight || (tL && tR) ? 1 : 0) - (keys.ArrowUp || keys.KeyW || tUp ? 1 : 0);
  const upKey = !!(keys.ArrowUp || keys.KeyW); // ↑ / W is hop and backflip at once (see flipHold)
  return { steer: clamp(steer, -1, 1), jump, flip, upKey };
}

// ---------- game state ----------
let boostVis = 0; // boost look 0..1
let phase = 'menu', mode = 'daily', st;
let overShownT = 0; // overT when the result appeared (keys right before that do not restart)
let overT = 0, overReason = '', shake = 0, lastIn = { steer: 0 }, clock = 0, lean = 0, tuckAmt = 0, acc = 0;
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
let GOD = false, MOVERS = true; // MOVERS: debug switch for tests about static obstacles
// speed limit: grows with distance (world.js baseSpeedAt), steep sections add to it (slopeSpeed)
const vmaxAt = baseSpeedAt;
const BRIDGE_V = 15;       // m/s (54 km/h) needed to make it across a snow bridge
const FLIP_RATE = 7;      // rad/s, a full flip takes ~0.9 s of air
const TURN_LOSS = 0.1;     // riding fully sideways costs 10% of the speed limit
const BOOST_V = 4;        // m/s above the limit while a boost lasts
const BOOST_TIME = 1.6;    // boosts last this much longer than their base duration
const BOOST_FADE = 1.2;    // m/s² at most: after a boost you slow down back to the limit gently
const ROLL_RATE = 7;       // rad/s, air roll (up + left/right after a trick jump)
const ROLL_DRIFT = 1.2;    // m/s sideways while rolling: the roll carries you a little towards its side
const ROAD_SPEED = 0.45;  // share of the speed limit on a cleared village road
const TH_MAX = 1.5;         // max heading off the fall line (~86°), you can traverse but not ski uphill
const SWITCH_RATE = Math.PI / 0.35; // rad/s of the half turn into / out of riding backwards
const TURN_RATE = 1.2;       // rad/s the heading turns while steering (was 1.7, 30% calmer)
const ROCK_V = 9;           // landing on a big rock from a jump catapults you up this fast (~3 m, time for a trick)
const G = 13.7;              // gravity in the air (m/s²)
const HOP_V = 6.2;          // hop take-off speed: ~1.4 m high, enough to get onto rocks, logs, solid house roofs
const STEP_UP = 0.5;        // on the snow you ride up onto surfaces up to this much higher (rideable roofs from uphill)
const AIR_ASSIST = 0.3;     // falling, you still land on a surface this much above you instead of hitting its edge
const OLLIE_V = 2.5;        // jump pressed on a kicker: this much more take-off speed at its lip
const FLIP_PTS = 1500;      // flips are the big tricks: points per flip (rolls 900, a 360 300) …
const FLIP_KICK = 2.5;      // … extra speed kick per flip (m/s) on top of every trick's …
const FLIP_BOOST = 1.0;     // … and extra boost time per flip (a 360 or Big Air get much less)
const BIG_AIR_H = 2.2;      // any flight this high above the snow (a plain hop is ~1.4 m) is Big Air: points or a speed boost …
const HUGE_AIR_H = 4.5;     // … and this high Huge Air
const DRIFT_POP = 3;        // riding over the top of a rock's snow drift lifts you at most this fast (~0.3 m)
const JUMP_BUFFER = 0.15;   // a jump pressed this long before you touch the snow still hops when you land
const POP_WINDOW = 0.2;     // a hill threw you up: a jump pressed this long after take-off still pops you higher (and allows tricks)
const CREST_V = 10;         // anywhere on the slope, from this speed a crest that curves away faster than gravity throws you up …
const CREST_GAP = 0.3;      // … if the flight would get at least this high above the snow (no micro hops on small waves)
const AIR_STEER = 0.7;      // rad/s of heading change in the air (hops, drops, roof launches) to aim the landing
const TRICK_STEER = 0.15;   // share of AIR_STEER after trick jumps: left/right spins you, the direction changes only a little
const GHOST_HZ = 20, GHOST_EVERY = Math.round(1 / STEP / GHOST_HZ);
// avalanche speed = share of the current speed limit (f, growing by acc per second up to cap)
const AVA = { daily: { f: 0.62, acc: 0.0015, cap: 0.8, max: 90 }, endless: { f: 0.66, acc: 0.002, cap: 0.9, max: 110 } };
function newState() {
  // th = where the skis point, md = where you actually move (lags behind th on ice)
  return { x: 0, d: 0, th: 0, md: 0, sv: 0, v: 0, yOff: 0, vy: 0, air: false, airT: 0, spin: 0, rampAir: false, stun: 0, inv: 0, t: 0, coins: 0, maxD: 0, surf: SNOW,
    aD: -130, aV: 12, growth: 0, drop: S, boost: 0, bonus: 0, mult: 1, multT: 0, finished: false, finishMs: 0, seen: new Set(), revived: false, settled: false, sw: false, swY: 0, landed: false, bestTrick: 0, flips: 0, closeCalls: 0,
    gvy: 0, flip: 0, roll: 0, swT: 0, swPts: 0, swSec: 0, soft: false, spinArm: false, crest: false, crestHold: 0, jumpBuf: 0, ollie: false, lastTrick: '', splash: 0, wob: 0, gates: 0, n: 0, rec: [0, 0, 0, 0], tr: newTrace() };
}
// the funpark rail you ride on at (x, d) and height y over the snow, or null
function railAt(near, x, d, y) {
  for (const c of near) for (const o of c.obs) if (o.kind === 'rail' && Math.abs(y - o.h) < 0.2 && inBox(o, x, d, 0.3)) return o;
  return null;
}
// highest snow surface on an obstacle (roof, rock, log, snowcat …) under (x, d) that is not above maxY, 0 = plain snow
function surfaceAt(near, x, d, maxY) {
  let y = 0;
  for (const c of near) for (const o of c.obs) if (o.top && Math.abs(o.d - d) < o.rad + 1 && Math.abs(o.x - x) < o.rad + 1) { const t = o.top(x, d); if (t > y && t <= maxY) y = t; }
  return y;
}
// a big snow-capped rock right under (x, d)
const rockAt = (near, x, d) => near.some(c => c.obs.some(o => o.kind === 'rock' && o.top && Math.hypot(o.x - x, o.d - d) < o.rad + 0.35));
// a car right under (x, d) (you landed on it)
const carAt = (near, x, d) => near.some(c => c.cars.some(cr => inBox(cr, x, d, 0.35)));
const nearChunks = () => { const ci = Math.floor(st.d / L), out = []; for (let i = ci - 1; i <= ci + 2; i++) { const c = chunks.get(i); if (c) out.push(c); } return out; };

// an event in the run trace (trace.js), at the current run time
const tev = (type, arg) => { if (!st.finished || type === 'end') traceEvent(st.tr, st.t, type, arg); }; // nothing after the finish line
function award(label, pts, kick, boostT) {
  tev('award', label); liveAward(label);
  st.v = Math.min(vmaxAt(st.d) + BOOST_V, st.v + kick); st.boost = Math.min(4, st.boost + boostT * BOOST_TIME);
  if (mode === 'endless') {
    const p = Math.round(pts * st.mult); st.bonus += p;
    popup(label, `+${fmt(p)}${st.mult > 1 ? ` · ×${st.mult}` : ''}`);
    st.mult = Math.min(5, st.mult + 1); st.multT = 4;
  } else popup(label, kick > 0 ? 'Speed boost' : '');
  sfx('boost');
}
// ramp: a trick jump (kicker, wind lip, roof): left/right spins, up/down flips, it scores
function launch(vy, ramp, vyAbs, soft = false) {
  st.soft = soft; st.spinArm = false; st.crest = false; st.airTop = 0; // soft: a hill threw you up (spins need a fresh press, see step)
  // the flight is tracked in absolute height (yA): over an even slope this is the same as before, but when the ground
  // drops away (cliff, roller crest) you really fly. vy is relative to the ground you leave, vyA absolute.
  st.yA = height(st.x, st.d) + st.yOff; st.vyA = vyAbs !== undefined ? vyAbs : vy + (st.tgv || 0);
  st.air = true; st.vy = vy; st.airT = 0; st.spin = 0; st.flip = 0; st.roll = 0; st.flipArm = true; st.rampAir = ramp; st.ollie = false; st.flipHold = false;
  tev('jump', ramp ? 1 : 0);
  const l = trail[trail.length - 1]; if (l) l.w = 0;
}
// how high above the snow a flight from here would get if you left the ground now (keeping your vertical speed)
function crestGap(hNow) {
  const vx = st.v * Math.sin(st.md), vd = st.v * Math.cos(st.md);
  let gap = 0;
  for (let t = 0.04; t < 1; t += 0.04) {
    const g = hNow + st.tgv * t - G * t * t / 2 - height(st.x + vx * t, st.d + vd * t);
    if (g < 0) break;
    gap = Math.max(gap, g);
  }
  return gap;
}
function land() {
  tev('land');
  if (st.airT > 0.5) fxBurst(lookOf(profile.loadout, 'land'), st.x, height(st.x, st.d), -st.d); // your landing effect
  st.vy = 0; st.gvy = 0; st.air = false; st.landed = true;
  if (!st.rampAir) { st.spin = st.flip = st.roll = 0; bigAir(); return; } // plain flights score only when they get high
  // a little leftover rotation (less than ~100°, e.g. still steering when the ground threw you up) is just straightened
  const QUARTER = 1.75;
  if (Math.abs(st.spin) < QUARTER) st.spin = 0;
  if (Math.abs(st.flip) < QUARTER) st.flip = 0;
  if (Math.abs(st.roll || 0) < QUARTER) st.roll = 0;
  // spins count in half turns: a 180 (or 540, 900 …) lands you backwards, or forward again if you were backwards
  const halves = st.spin / Math.PI, n = Math.round(halves), err = Math.abs(halves - n);
  const fturns = st.flip / (Math.PI * 2), f = Math.round(fturns), ferr = Math.abs(fturns - f);
  const rturns = (st.roll || 0) / (Math.PI * 2), rl = Math.round(rturns), rerr = Math.abs(rturns - rl);
  st.spin = st.flip = st.roll = 0;
  if (err > 0.28 || ferr > 0.16 || rerr > 0.16) { crash(st.x, st.d - 1, 'Crashed the landing'); return; }
  if (n % 2) { setSwitch(!st.sw, true); st.swY = st.sw ? Math.PI : 0; } // already turned in the air: no half-turn animation
  const k = Math.abs(n), fl = Math.abs(f), ro = Math.abs(rl), times = q => ['', '', 'Double ', 'Triple '][Math.min(q, 3)];
  if (k >= 1 || fl >= 1 || ro >= 1) {
    st.bestTrick = Math.max(st.bestTrick, k * 180);
    if (fl) st.flips += fl;
    const flipName = fl ? `${times(fl)}${f > 0 ? 'Frontflip' : 'Backflip'}` : '';
    const rollName = ro ? `${times(ro)}Air Roll ${rl > 0 ? 'right' : 'left'}` : '';
    st.lastTrick = [flipName, rollName, k ? `${k * 180}°${n % 2 ? (st.sw ? ' to switch' : ' to forward') : ''}` : ''].filter(Boolean).join(' + ');
    const tricks = Math.ceil(k / 2) + fl + ro; // a 180 and a 360 are one trick each, a 540 two …
    // flips are the hardest: more points and a bit more speed than spins and rolls
    const pts = [0, 200, 300, 600, 800, 1100, 1500, 1900, 2500][Math.min(k, 8)] + fl * FLIP_PTS + ro * 900 + (tricks > 1 ? 500 : 0) + Math.round(st.airT * 100);
    award(st.lastTrick, pts, 1 + tricks + fl * FLIP_KICK, 0.6 + 0.3 * tricks + fl * FLIP_BOOST);
  } else bigAir();
}
// high flights from anywhere (crests, pops, cliffs, roofs, kickers): by height above the snow, kickers also by air time
function bigAir() {
  const top = st.airTop || 0, pts = Math.round(st.airT * 150 + top * 60);
  if (top >= HUGE_AIR_H) award('Huge Air', pts * 2, 1.6, 0.9);
  else if (top >= BIG_AIR_H || (st.rampAir && st.airT > (st.soft ? 1.0 : 0.9))) award('Big Air', pts, 0.9, 0.5);
}
// ---------- riding backwards (switch) ----------
// Points grow the longer you stay backwards (endless); they are paid out when you turn forward again and lost if you
// crash first. Daily: a speed boost after at least 2 s backwards.
const SWITCH_PTS = 60, SWITCH_PTS_GROW = 30, SWITCH_PTS_MAX = 250; // points per second, growing per second backwards
function setSwitch(on, quiet = false) {
  if (on === st.sw) return;
  tev('switch', on ? 1 : 0);
  if (!on && st.swT > 0) { // back to forward: pay out
    const t = st.swT, pts = Math.round(st.swPts);
    st.swT = 0; st.swPts = 0;
    st.sw = false;
    if (t >= 1) { award(`Switch ${t.toFixed(1)} s`, pts, t >= 2 ? 1.2 : 0, t >= 2 ? 0.5 : 0); return; }
  }
  st.sw = on; st.swT = 0; st.swPts = 0; st.swSec = 0;
  if (!quiet) popup(on ? 'Switch!' : 'Forward', on ? 'Riding backwards: points every second' : '');
}
function switchTick(dt) {
  st.swT += dt;
  st.swPts += Math.min(SWITCH_PTS_MAX, SWITCH_PTS + SWITCH_PTS_GROW * st.swT) * dt;
  const sec = Math.floor(st.swT);
  if (sec >= 2 && sec % 2 === 0 && sec !== st.swSec) { st.swSec = sec; popup(`Switch ${sec} s`, mode === 'endless' ? `+${fmt(Math.round(st.swPts))} so far` : 'Keep going'); }
}

function step(dt, inp) {
  const prevD = st.d;
  st.t += dt;
  if (st.inv > 0) st.inv -= dt;
  if (st.boost > 0) st.boost -= dt;
  if (st.multT > 0) { st.multT -= dt; if (st.multT <= 0) st.mult = 1; }
  if (st.stun > 0 || st.finished) { st.stun -= dt; inp = { steer: 0, jump: false, flip: 0 }; st.jumpBuf = 0; }
  // a jump press is kept for a moment: pressed a little too early (still in the air) it hops when you touch the snow,
  // pressed a little too late (a crest already threw you up) it pops you off the crest, see below
  if (inp.jump) st.jumpBuf = JUMP_BUFFER; else if (st.jumpBuf > 0) st.jumpBuf -= dt;
  const wantJump = st.jumpBuf > 0;
  if (st.finished) st.th += ((Math.sign(st.md) || 1) * 1.35 - st.th) * Math.min(1, 7 * dt); // skis turn sideways to brake
  // riding backwards: the camera stays behind you as always, only the steering is inverted (left steers right) – that
  // is what makes it hard. Every second backwards earns points (see switchTick).
  if (st.sw) inp = { ...inp, steer: -inp.steer };
  if (st.sw && !st.air && phase === 'play' && !st.finished) switchTick(dt);
  // the half turn of a switch hop: 180° in ~0.35 s, one way into backwards, the other way back
  st.swY += clamp((st.sw ? Math.PI : 0) - st.swY, -SWITCH_RATE * dt, SWITCH_RATE * dt);
  const svRate = inp.steer === 0 || inp.steer * st.sv < 0 ? 10 : 4; // let go = skis stop turning quickly
  st.sv += clamp(inp.steer - st.sv, -svRate * dt, svRate * dt);
  const surf = st.air ? SNOW : surface(st.x, st.d), ice = surf === ICE;
  st.surf = surf;
  if (!st.air) {
    // free steering: the heading stays where you leave it
    st.th = clamp(st.th + st.sv * TURN_RATE * (ice ? 0.8 : 1) * dt, -TH_MAX, TH_MAX);
    st.md += (st.th - st.md) * Math.min(1, (ice ? 1.6 : 9) * dt); // on ice you drift
  } else {
    // off hills (rollers, cliffs) spins need a fresh press in the air: steering you hold at take-off keeps steering
    if (!inp.steer) st.spinArm = true;
    const spinOK = !st.soft || st.spinArm;
    st.th = clamp(st.th + st.sv * AIR_STEER * (st.rampAir && spinOK ? TRICK_STEER : 1) * dt, -TH_MAX, TH_MAX); st.md = st.th; // left/right steers a little in the air, hardly at all on trick jumps
    if (st.flipHold && inp.flip >= 0) st.flipHold = false; // let go of ↑: the next press flips
    if (st.rampAir) { // tricks after kickers, wind lips, roof launches and hills
      const flipIn = st.flipHold && inp.flip < 0 ? 0 : inp.flip || 0;
      // flips and rolls start as soon as you hold ↑ / ↓ in the air, also when you held it already at take-off
      if (st.flipArm && flipIn < 0 && inp.steer) { // up + left/right = air roll towards that side, and it carries you that way
        st.roll += inp.steer * ROLL_RATE * dt; st.x += inp.steer * ROLL_DRIFT * dt;
      } else {
        if (spinOK) st.spin += inp.steer * 8 * dt;
        if (st.flipArm) st.flip += flipIn * FLIP_RATE * dt;
      }
    }
  }

  const sx = Math.sin(st.md), cz = Math.cos(st.md), e = 0.6;
  const drop = (height(st.x - sx * e, st.d - cz * e) - height(st.x + sx * e, st.d + cz * e)) / (2 * e);
  st.drop = drop;
  // One speed mode: you always accelerate towards the current speed limit (it grows with distance, see vmaxAt).
  // Riding sideways costs at most TURN_LOSS; boosts push you above the limit for a moment.
  const onRoadNow = !st.air && surf === ROAD; // cleared road: at most ROAD_SPEED of the limit, hop over it
  const vm = vmaxAt(st.d) * slopeSpeed(st.d) * forkSpeed(st.x, st.d) * world.theme.speed, target = vm * (1 - TURN_LOSS * Math.abs(Math.sin(st.md))) * (onRoadNow ? ROAD_SPEED : 1) + (st.boost > 0 && !onRoadNow ? BOOST_V : 0);
  // above the normal limit (after a boost) you slow down gently; powder, steering etc. brake normally
  const fade = st.v > vmaxAt(st.d) * slopeSpeed(st.d) ? BOOST_FADE : 3;
  let a = clamp((target - st.v) * (onRoadNow ? 3 : 0.6), onRoadNow ? -14 : -fade, 3.5);
  if (!st.air) {
    // mogul fields shake you and slow you down unless you ride straight through
    st.wob = mogulAt(st.x, st.d) * (Math.abs(st.th) < 0.3 ? 0.25 : 1);
    if (st.wob > 0.2) a -= 6 * st.wob;
  }
  if (st.finished) a = -16; // hockey stop after the finish line
  st.v = clamp(st.v + a * dt, st.finished ? 0 : 2, vm + BOOST_V);
  st.x += st.v * sx * dt; st.d += st.v * cz * dt;
  if (Math.abs(st.x) > PLAY) { st.x = Math.sign(st.x) * PLAY; st.th *= 0.85; st.md *= 0.85; st.v *= 0.985; }
  st.maxD = Math.max(st.maxD, st.d);
  const near = nearChunks();
  // ground height under you and how fast it moves up/down along your path (tgv); a jump in position (tests, revive)
  // just resyncs instead of looking like a cliff
  const hNow = height(st.x, st.d);
  if (st.lastD === undefined || Math.abs(st.d - st.lastD) > 3 || Math.abs(st.x - st.lastX) > 3) {
    st.hPrev = hNow; st.tgv = -slopeAt(st.d) * st.v; st.crestHold = 0.1; // tgv is only a guess here: no crest take-off for a moment
    if (st.air) { st.yA = hNow + st.yOff; st.vyA = st.vy + st.tgv; }
  }
  const gv = (hNow - st.hPrev) / dt;

  // ramps, hops, air
  if (!st.air) {
    let rampY = 0;
    for (const c of near) for (const r of c.ramps) {
      if (Math.abs(st.x - r.x) > r.w) continue;
      const s0 = r.d - r.len / 2, s1 = r.d + r.len / 2;
      if (st.d >= s0 && st.d < s1) rampY = r.h * (st.d - s0) / r.len;
      // the faster you hit the kicker, the more it throws you up (up to 1.6x the linear launch at top speed)
      // a jump pressed on the kicker is an ollie off its lip: a bit higher (and never a plain hop that loses the trick flight)
      if (prevD < s1 && st.d >= s1) { st.yOff = r.h; launch(rampLaunchV(r, st.v) + (st.ollie ? OLLIE_V : 0), true); }
    }
    if (!rampY) st.ollie = false; // left the kicker without reaching its lip
    if (!st.air) {
      const roof = surfaceAt(near, st.x, st.d, st.yOff + STEP_UP), target = Math.max(rampY, roof);
      // on a roof: if the surface drops away faster than gravity can pull you down (ridge, edges), you fly
      const free = st.yOff + st.gvy * dt - 6.85 * dt * dt;
      // tricks only off roofs, not off rocks and logs; the snow drift up a rock is no kicker: it lifts you only a little
      if (rampY === 0 && st.yOff > 0.4 && target < free - 0.01) launch(rockAt(near, st.x, st.d) ? Math.min(st.gvy, DRIFT_POP) : st.gvy, st.yOff > 1.5);
      else {
        st.gvy = clamp((target - st.yOff) / dt, 0, 0.6 * st.v);
        st.yOff = target;
        if (wantJump && st.stun <= 0 && !st.finished && rampY > 0) { st.ollie = true; st.jumpBuf = 0; } // on a kicker: ollie at the lip
        else if (wantJump && st.stun <= 0 && !st.finished) { // you can hop again as soon as you touch the snow
          st.jumpBuf = 0;
          // Space + Down: hop with a half turn and ride backwards; any hop while backwards turns you forward again
          if (st.sw || inp.flip > 0) setSwitch(!st.sw);
          // hopping on a hill (rollers, cliff) gives real air: tricks allowed, a long flight is Big Air
          const hill = launchSec(st.d) && !st.sw;
          launch(HOP_V, hill, undefined, hill);
          if (hill && inp.upKey) st.flipHold = true; // the key that hopped is still down: no backflip until it is pressed again
        }
      }
    }
    // the ground curves away faster than gravity can follow: you take off, like in real life. On rollers and cliffs
    // (built to throw you) from 8 m/s; on any other crest, bump or bank from CREST_V when the flight gets at least
    // CREST_GAP high (not in mogul fields: they shake you instead)
    const sec = !st.air && st.yOff < 0.05 && launchSec(st.d), curve = (gv - st.tgv) / dt;
    if (st.crestHold > 0) st.crestHold -= dt;
    else if (!st.air && st.yOff < 0.05 && (sec ? st.v > 8 && curve < -G * 1.15
      : st.v > CREST_V && curve < -G * 1.05 && mogulAt(st.x, st.d) < 0.05 && crestGap(hNow) > CREST_GAP)) {
      // keep the vertical speed you had; off a cliff you can do tricks, a hill that throws you up is plain air (tricks on
      // hills when you hopped yourself, see the hop above, or popped right after take-off, see below)
      const cliff = sectionAt(st.d) === 'Cliff';
      launch(0, cliff, st.tgv, cliff);
      st.crest = true;
    }
  } else {
    // pop: jump right after a crest threw you up (a moment late is fine): extra height, and tricks like a hop on a hill
    if (st.crest && st.airT < POP_WINDOW && wantJump && st.stun <= 0 && !st.finished && !st.sw) {
      st.crest = false; st.jumpBuf = 0; st.vyA += HOP_V; st.rampAir = true; st.soft = true; st.spinArm = false;
      if (inp.upKey) st.flipHold = true;
      tev('jump', 1);
    }
    const above = st.yOff;
    st.vyA -= G * dt; st.yA += st.vyA * dt; st.airT += dt;
    st.yOff = st.yA - hNow; st.vy = st.vyA - gv; // height and vertical speed relative to the snow below
    st.airTop = Math.max(st.airTop || 0, st.yOff);
    // you land on a surface up to a step above you, as on the snow you would ride up onto it: jumping just before a house
    // the roof rises faster than the hop (the slope drops away under it), and only counting surfaces below you made the
    // roof edge a wall you hit from inside
    const ground = surfaceAt(near, st.x, st.d, Math.max(above, st.yOff) + Math.max(st.vy <= 0 ? AIR_ASSIST : 0, STEP_UP));
    if (st.yOff <= ground) {
      st.yOff = ground; const rock = ground > 0.3 && rockAt(near, st.x, st.d), car = ground > 0.3 && carAt(near, st.x, st.d);
      land();
      if (car && phase === 'play' && !st.finished) award('Car Surf', 150, 0.6, 0.3);
      if (rock && phase === 'play' && st.stun <= 0 && !st.finished) { launch(ROCK_V, true); popup('Catapult!', 'Trick time'); sfx('boost'); } // tricks allowed
    }
  }

  st.tgv = gv; st.hPrev = hNow; st.lastD = st.d; st.lastX = st.x;
  // funpark rails: grinding = riding along a rail's top (sparks); leaving it pays by the metres ground
  const railNow = !st.air && st.yOff > 0.4 ? railAt(near, st.x, st.d, st.yOff) : null;
  if (railNow) {
    if (!st.grind || st.grind.o !== railNow) st.grind = { o: railNow, d0: st.d };
    if (!SIM && Math.random() < 0.7) emit(st.x, height(st.x, st.d) + st.yOff, -st.d, (Math.random() - 0.5) * 3, 1 + Math.random() * 2.5, 2 + Math.random() * 3, 0xffc65a);
  } else if (st.grind) {
    const m = st.d - st.grind.d0; st.grind = null;
    if (m > 2 && phase === 'play' && !st.finished) award(`Rail Grind ${Math.round(m)} m`, 200 + Math.round(m * 45), 0.8, 0.5);
  }
  for (const p of piecesIn(st.d + 20, st.d + 22)) if (!st.seen.has(p.a)) { st.seen.add(p.a); popup(p.type + '!', p.type === 'Fork' ? `${p.risky < 0 ? 'Left' : 'Right'}: fast & icy · ${p.risky < 0 ? 'right' : 'left'}: safe powder` : 'Coming up'); } // highlight ahead

  // obstacles, close calls, coins (nothing can hit you after the finish line)
  if (!st.finished) for (const c of near) {
    for (const cr of c.cars) cr.x = carX(cr, st.t); // cars stream along the roads
    if (MOVERS) for (const an of c.animals) {
      if (an.kind === 'skier') {
        if (!an.trig && st.d > an.d0 - 90) { an.trig = true; an.t0 = st.t; }
        if (an.trig) moveNpc(an, st.t - an.t0);
        continue;
      }
      const reach = an.kind === 'sled' ? 60 : 55;
      if (!an.trig && st.d > an.d - reach && Math.abs(st.x - an.x0) < 90) { an.trig = true; an.t0 = st.t; }
      if (an.trig) { const x = an.x0 + an.dir * an.sp * (st.t - an.t0); if (Math.abs(x) < EDGE) an.x = x; }
    }
    if (!GOD && !st.air && st.yOff < 0.2) for (const cv of c.crevs) if (inCrevasse(cv, st.x, st.d)) {
      const bridge = onSnowBridge(cv, st.x, st.d);
      if (bridge && st.v >= BRIDGE_V) continue; // snow bridges only hold if you are fast
      wipeout(bridge ? 'bridge' : 'spalte'); return;
    }
    for (const o of c.obs) {
      if (Math.abs(o.d - st.d) > o.rad + 3.5) continue;
      if (o.kind === 'snowman') { // soft: ride through, small slowdown, no bounce and no warning
        if (!o.smashed && st.yOff < o.h && Math.hypot(o.x - st.x, o.d - st.d) < o.rad + 0.35) {
          o.smashed = true; hideInstance(c.propMeshes.snowman, o.idx); st.v *= 0.85; shake = Math.max(shake, 0.2);
          const y = height(o.x, o.d); for (let k = 0; k < 40; k++) emit(o.x, y + 0.5 + Math.random() * 1.5, -o.d, (Math.random() - 0.5) * 6, 1 + Math.random() * 4, (Math.random() - 0.5) * 6);
          award('Smash!', 80, 0, 0);
        }
        continue;
      }
      const dx = Math.abs(o.x - st.x);
      if (dx > o.rad + 2) continue;
      const touching = o.shape === 'box' ? inBox(o, st.x, st.d, 0.35) : Math.hypot(o.x - st.x, o.d - st.d) < o.rad + 0.35;
      // things with snow on top only hit you when you are below their surface (more than a step on the snow, a little in the air)
      const limit = o.kind === 'car' && st.air ? o.h : o.top ? o.top(st.x, st.d) - (st.air ? AIR_ASSIST : STEP_UP) : o.h; // over a car in the air: its old hit height, so a hop clears it
      if (!GOD && st.inv <= 0 && st.yOff < limit && touching) {
        wipeout('crash'); return; // every hit ends the run
      }
      if (!o.shape && !o.cc && prevD < o.d && st.d >= o.d && !st.air && st.stun <= 0 && st.inv <= 0 && dx > o.rad + 0.35 && dx < o.rad + 1.3) {
        o.cc = true; st.closeCalls++; award('Close Call', 50, 0.4, 0.25); // a small push only
      }
    }
    for (const gt of c.gates) if (!gt.passed && prevD < gt.d && st.d >= gt.d && Math.abs(st.x - gt.x) < gt.w) { gt.passed = true; st.gates++; award('Gate', 60, 0.8, 0.4); }
    for (const cn of c.coins) {
      if (!cn.taken && Math.abs(cn.d - st.d) < 1.4 && Math.abs(cn.x - st.x) < 1.4 && Math.abs(hNow + st.yOff + 0.9 - cn.y) < 1.6) { /* by height: also the arcs high over kickers */ cn.taken = true; hideInstance(c.coinMeshes, cn.idx); st.coins++; sfx('coin'); pulse('coins'); }
    }
  }

  // creeks: riding into the water stops you hard (bridges or a hop get you across)
  if (st.splash > 0) st.splash -= dt;
  if (!GOD && !st.air && st.yOff < 0.2 && st.splash <= 0 && creekAt(st.x, st.d)) {
    st.v = Math.max(2, st.v * 0.35); st.stun = 0.6; st.splash = 1.5; st.mult = 1; st.multT = 0; shake = Math.max(shake, 0.35); sfx('bump'); tev('splash'); popup('Splash!', 'Use a bridge or hop', true);
    const y = height(st.x, st.d); for (let k = 0; k < 30; k++) emit(st.x, y + 0.3, -st.d, (Math.random() - 0.5) * 5, 2 + Math.random() * 3, (Math.random() - 0.5) * 5);
  }

  if (st.finished) return;
  if (++st.n % GHOST_EVERY === 0) {
    st.rec.push(+st.x.toFixed(2), +st.d.toFixed(2), +st.yOff.toFixed(2), +(st.th + st.spin - st.swY).toFixed(2));
    traceSample(st.tr, st.x, st.d, st.yOff, st.th + st.spin - st.swY, st.flip, st.roll || 0); // the video trace (same rate)
  }
  const cfg = AVA[mode];
  st.aV = vmaxAt(st.d) * Math.min(cfg.cap, cfg.f + st.t * cfg.acc);
  st.aD += st.aV * dt;
  if (st.d - st.aD > cfg.max) st.aD = st.d - cfg.max;
  if (st.aD >= st.d - 0.5) { endRun('lawine'); return; }
  if (mode === 'daily' && st.d >= FIN) {
    const over = (st.d - FIN) / Math.max(0.1, st.v * cz);
    st.finishMs = Math.round((st.t - over) * 1000); st.finished = true;
    sfx('finish'); fxBurst(lookOf(profile.loadout, 'finish'), st.x, height(st.x, st.d), -st.d); endRun('finish');
  }
}
// NPC skier: slow carving down the slope, pushed out of the safe lanes so they never block them
// Both lanes (plus a margin) are blocked bands, merged when they touch. A skier never crosses a band: coming from the
// left it waits at the left edge until its carve swings back, same on the right (snapping to the nearest edge made
// it jump across the band as soon as the carve passed the middle). One caught between two lanes that join further
// down stops where the gap closes instead of jumping across a lane; only on its first frame (or with a lane drifting
// onto it, a small step) does it go to the nearest edge.
const NPC_MAX_STEP = 1; // m sideways per physics step, more than that would be a visible jump
function moveNpc(an, t) {
  const first = an.lt === undefined, dt = first ? 0 : t - an.lt; an.lt = t;
  const d = first ? an.d0 + an.sp * t : an.d + an.sp * dt; let x = an.x0 + an.amp * Math.sin(an.w * t + an.ph);
  const m = laneHalf(d) + 1.2, bands = [0, 1].map(k => [laneX(k, d) - m, laneX(k, d) + m]).sort((p, q) => p[0] - q[0]), merged = [];
  for (const bd of bands) { const l = merged[merged.length - 1]; if (l && bd[0] <= l[1]) l[1] = Math.max(l[1], bd[1]); else merged.push([...bd]); }
  const px = first ? x : an.x;
  for (const [lo, hi] of merged) {
    const okLo = Math.abs(lo) <= PLAY - 1, okHi = Math.abs(hi) <= PLAY - 1;
    if (px <= lo && x > lo && okLo) x = lo;
    else if (px >= hi && x < hi && okHi) x = hi;
    else if (x > lo && x < hi || (px > lo && px < hi && (x <= lo ? px - lo > hi - px : px - lo < hi - px))) { // into the band, or the band moved under it and the wish is across it
      const ok = [okLo && lo, okHi && hi].filter(v => v !== false);
      if (!ok.length) continue;
      const to = ok.reduce((p, q) => (Math.abs(q - px) < Math.abs(p - px) ? q : p));
      if (!first && Math.abs(to - px) > NPC_MAX_STEP) { an.heading = 0; return; } // squeezed: stand still at the end of the gap
      x = to;
    }
  }
  x = clamp(x, -PLAY + 1, PLAY - 1);
  an.heading = Math.atan2(x - an.x, Math.max(0.01, d - an.d)); an.x = x; an.d = d;
}
// fatal: hit something or fell into a crevasse
function wipeout(reason) {
  startFall(reason, st.v);
  st.crashN = (st.crashN || 0) + 1; st.v = 0; st.air = false; st.yOff = 0; st.spin = 0; st.flip = 0; st.roll = 0;
  shake = 1; sfx('crash');
  const f = $('flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
  const y = height(st.x, st.d);
  for (let k = 0; k < 60; k++) emit(st.x, y + 0.5, -st.d, (Math.random() - 0.5) * 8, 2 + Math.random() * 5, (Math.random() - 0.5) * 8);
  endRun(reason);
}
// ---------- crash in slow motion ----------
// After a fatal hit the skier is thrown up and forward, tumbles in slow motion and lands in the snow (or drops into
// the crevasse). The run is already over at that point; this is only the show. The result appears when it is done.
let fall = null;
const SLOWMO = 0.5; // time scale while flying (the whole fall takes about 2.5-3 s)
const nearestTurn = (cur, target) => target + Math.PI * 2 * Math.round((cur - target) / (Math.PI * 2));
function startFall(reason, v0) {
  // thrown up and sideways towards the middle of the slope, only a little forward (not into what you just hit)
  const into = reason === 'spalte' || reason === 'bridge', fx = Math.sin(st.md), fz = Math.cos(st.md), side = st.x > 0 ? -1 : 1;
  fall = { into, ts: SLOWMO, x: st.x, d: st.d, y: st.yOff, side, yaw: -st.th, rx: 0, rz: 0, landed: false, after: 0, done: false,
    vx: into ? fx * 2 : side * (2.5 + v0 * 0.12), vd: into ? fz * 2 : fz * v0 * 0.15, vy: into ? 0.5 : 6 + v0 * 0.1,
    wx: into ? 1.5 : -(7 + Math.random() * 4), wz: into ? 0 : side * (3 + Math.random() * 3) };
}
function updateFall(dt) {
  const f = fall;
  f.ts = f.landed ? Math.min(1, SLOWMO + f.after * 3) : SLOWMO; // slow while flying, back to normal after the landing
  const h = dt * f.ts;
  f.vy -= 13.7 * h; f.x = clamp(f.x + f.vx * h, -PLAY, PLAY); f.d += f.vd * h; f.y += f.vy * h;
  if (!f.landed) { f.rx += f.wx * h; f.rz += f.wz * h; }
  // ground = snow or the top of whatever is below (roofs, rocks, logs), like when riding
  const ground = f.into ? -Infinity : Math.max(0, surfaceAt(nearChunks(), f.x, f.d, Math.max(f.y, 0) + 0.3));
  if (f.into) { if (f.y < -7) { f.done = true; skier.visible = false; } } // down into the crevasse
  else if (f.y <= ground && f.vy < 0) {
    if (!f.landed) { // impact: big snow puff
      f.landed = true; shake = Math.max(shake, 0.8); sfx('bump');
      const gy = height(f.x, f.d) + ground; for (let k = 0; k < 60; k++) emit(f.x, gy + 0.3, -f.d, (Math.random() - 0.5) * 7, 1 + Math.random() * 4, (Math.random() - 0.5) * 7);
      if (!SIM) fxBurst(lookOf(profile.loadout, 'crash'), f.x, gy, -f.d);
    }
    f.y = ground; f.vy = 0;
  }
  if (f.landed) { // slide to a stop and settle face down
    f.after += dt; const k = 1 - Math.exp(-h * 6);
    f.vx *= Math.exp(-h * 2.5); f.vd *= Math.exp(-h * 2.5);
    f.rx = lerp(f.rx, nearestTurn(f.rx, -Math.PI / 2), k); f.rz = lerp(f.rz, nearestTurn(f.rz, 0), k);
    if (Math.hypot(f.vx, f.vd) > 1 && Math.random() < 0.5) emit(f.x, height(f.x, f.d) + 0.2, -f.d, (Math.random() - 0.5) * 2, 1 + Math.random(), (Math.random() - 0.5) * 2);
    if (f.after > 0.55) f.done = true;
  }
  st.x = f.x; st.d = f.d; // avalanche, chunks and camera follow the body
  const lie = f.landed ? Math.min(1, f.after * 4) : 0, pivot = lerp(0.9, 0.3, lie); // turn around the body centre, lie low at the end
  skier.position.set(f.x, height(f.x, f.d) + f.y + pivot, -f.d);
  skier.rotation.set(f.rx, f.yaw, f.rz, 'YXZ');
  body.rotation.set(0, 0, 0); body.position.y = -pivot; body.scale.y = 1;
}
function crash(ox, od, label = 'Crash') {
  tev('crash', label);
  st.swT = 0; st.swPts = 0; // a crash costs the points collected backwards
  st.stun = 0.85; st.inv = 1.6; st.crashN = (st.crashN || 0) + 1; st.v *= 0.3; st.md = st.th = -st.th * 0.5; st.sv = 0; st.mult = 1; st.multT = 0;
  st.air = false; st.yOff = 0; st.spin = 0; st.flip = 0; st.roll = 0;
  const dx = st.x - ox, dd = st.d - od, l = Math.hypot(dx, dd) || 1; st.x += dx / l * 0.5;
  shake = Math.max(shake, 0.6); sfx('crash'); popup(label, '', true);
  const f = $('flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
  const y = height(st.x, st.d);
  for (let k = 0; k < 40; k++) emit(st.x, y + 0.5, -st.d, (Math.random() - 0.5) * 6, 2 + Math.random() * 4, (Math.random() - 0.5) * 6);
  fxBurst(lookOf(profile.loadout, 'crash'), st.x, y, -st.d);
}
function tpTarget() {
  // always behind the skier looking downhill, also when riding backwards (then only the skier is turned round)
  const hd = st.md * 0.75, back = 3.3, cd = st.d - Math.cos(hd) * back, cx = st.x - Math.sin(hd) * back;
  const sy = height(st.x, st.d) + st.yOff;
  return {
    pos: new THREE.Vector3(cx, height(cx, cd) + 1.8 + st.yOff * (st.yOff > 3 ? 0.85 : 0.4), -cd), // close behind the skier; high jumps: stay above, see the landing
    look: new THREE.Vector3(st.x + Math.sin(hd) * 8, sy + 1.0, -(st.d + Math.cos(hd) * 8)),
  };
}
const V = (x, d, up) => new THREE.Vector3(x, height(x, d) + up, -d);

// ---------- popups / banner ----------
function popup(title, sub, bad = false) {
  if (SIM) return;
  const el = document.createElement('div');
  el.className = 'pop' + (bad ? ' bad' : '');
  const b = document.createElement('b'); b.textContent = title; el.appendChild(b);
  if (sub) { const s = document.createElement('span'); s.textContent = sub; el.appendChild(s); }
  const box = $('pops'); box.appendChild(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => el.remove(), 1300);
}
function pulse(id) { const el = $(id); el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse'); }

// ---------- backend ----------
let api = null, profile = { name: LS.get('dd2:name') || '', coins: 0, owned: [], loadout: { ...SHOP.defaults } };
const lbCache = { daily: null, endless: null }, lbReal = { daily: null, endless: null }; // lbCache = real + mock riders
let lbTab = 'daily';
// friends: the leaderboard shows everyone or just you and your friends (rest backend only, no mock riders there)
let lbScope = 'all', friendsData = null, pendingFriends = false;
const lbFriends = { daily: null, endless: null };
let runReq = Promise.resolve(null), runStartErr = null; // runReq resolves to the server's runId for the current run (null when offline)
const apiReady = createApi();
apiReady.then(async a => {
  api = a;
  await loadProfile();
  if (!profile.name && LS.get('dd2:name')) profile.name = LS.get('dd2:name');
  renderMenu(); refreshBoards();
});
async function loadProfile() {
  try {
    const p = await api.profile(); profile = { ...p, name: p.name || profile.name };
    if (p.name && api.kind === 'rest') LS.set('dd2:name', p.name); // the server may have renamed the player (name filter)
  } catch (e) {}
  if (phase === 'menu' && menuView === 'shop') renderShop(); else applyLoadout(profile.loadout);
}
// ---------- MOCK leaderboard entries (mocks.js): made-up riders so the board lives, client side only ----------
const mockRoster = m => mockRosterFor(m, m === 'daily' ? TODAY : WEEK);
// share of the current day (UTC, like TODAY) or ISO week (from Monday) that has passed
function periodShare(m) {
  const t = Date.now(), day = 864e5, d0 = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (m === 'daily') return clamp((t - d0) / day, 0, 1);
  return clamp((t - (d0 - ((now.getUTCDay() + 6) % 7) * day)) / (7 * day), 0, 1);
}
const mockRows = m => mockRowsFor(m, m === 'daily' ? TODAY : WEEK, periodShare(m));
const withMocks = (m, real) => mergeMocks(m, real, mockRows(m), m === 'daily' ? Math.min(100, ridersToday()) : 100); // the daily board: as many as rode today
const cleanRunTime = () => cleanRunTimeFor(TODAY);
async function refreshBoards() {
  if (!api) return;
  for (const m of ['daily', 'endless']) {
    try { lbReal[m] = await api.list(m, m === 'daily' ? TODAY : WEEK); } catch (e) { lbReal[m] = lbReal[m] || []; }
    lbCache[m] = withMocks(m, lbReal[m]);
  }
  if (api.kind === 'rest' && LS.get('dd2:token')) {
    for (const m of ['daily', 'endless', 'rooms']) {
      try { lbFriends[m] = await api.listFriends(m, m === 'daily' ? TODAY : WEEK); } catch (e) { lbFriends[m] = lbFriends[m] || []; }
    }
    try { friendsData = await api.friends(); } catch (e) {}
    loadQuests(); loadSeason();
  }
  updateFriendBadge();
  renderBoard();
}
function renderBoard() {
  const friends = lbScope === 'friends', online = api && api.kind === 'rest', list = $('lbList');
  if (!friends && lbTab === 'rooms') lbTab = 'daily'; // room wins: only among friends
  const rows = friends ? (online && LS.get('dd2:token') ? lbFriends[lbTab] : []) : lbCache[lbTab];
  $('tabDaily').setAttribute('aria-selected', String(lbTab === 'daily'));
  $('tabEndless').setAttribute('aria-selected', String(lbTab === 'endless'));
  $('tabRooms').hidden = !friends; $('tabRooms').setAttribute('aria-selected', String(lbTab === 'rooms'));
  $('scopeAll').setAttribute('aria-pressed', String(!friends)); $('scopeFriends').setAttribute('aria-pressed', String(friends));
  list.textContent = '';
  const note = (text, button) => {
    const li = document.createElement('li'); li.className = 'empty'; li.textContent = text;
    if (button) { const b = document.createElement('button'); b.className = 'lnk'; b.textContent = ' ' + button; b.onclick = openFriends; li.appendChild(b); }
    list.appendChild(li);
  };
  if (friends && api && !online) { note('Friends need the online leaderboard (offline right now).'); return; }
  if (!rows) { note('Loading leaderboard …'); return; }
  const lonely = friends && !(friendsData && friendsData.friends.length);
  if (!rows.length) { note(friends ? (lbTab === 'daily' ? 'No times from you or your friends today.' : lbTab === 'rooms' ? 'No room races with your friends this week yet.' : 'No scores from you or your friends this week.') : lbTab === 'daily' ? 'Nobody has finished yet. Be the first!' : 'No scores this week yet.', lonely ? 'Add friends →' : null); return; }
  rows.slice(0, 100).forEach((r, i) => {
    const li = document.createElement('li'); if (r.me) li.className = 'me';
    li.style.animationDelay = `${Math.min(i, 14) * 30}ms`; // the first rows come in one after the other
    const a = document.createElement('span'); a.className = 'rk'; a.textContent = i + 1;
    const n = document.createElement('span'); n.className = 'nm'; n.textContent = r.name + (r.me ? ' (you)' : '');
    const ld = document.createElement('span'); ld.className = 'ld'; // dotted leader, like a results board
    const v = document.createElement('span'); v.className = 'vl'; v.textContent = lbTab === 'daily' ? fmtTime(r.value) : lbTab === 'rooms' ? `${fmt(r.value)} ${r.value === 1 ? 'win' : 'wins'}` : fmt(r.value);
    li.append(a, n, ld, v); list.appendChild(li);
  });
  if (lonely) note('Compare your times with friends:', 'Add friends →');
}
// ---------- daily quests (QuestService) and badges (badges.js) ----------
let questsData = null;
async function loadQuests() {
  if (!api || api.kind !== 'rest' || !LS.get('dd2:token') || !api.quests) { questsData = null; renderQuestLine(); return; }
  try { const q = await api.quests(); questsData = q && Array.isArray(q.quests) ? q : null; } catch (e) { /* keep what we had */ }
  renderQuestLine(); if (!$('questPanel').hidden) renderQuests();
}
function renderQuestLine() {
  const q = questsData, b = $('questBtn'); b.hidden = !q;
  if (!q) return;
  const n = q.quests.filter(x => x.done).length;
  $('questCount').textContent = n === 3 ? '✓ all done' : `${n} / 3`; b.classList.toggle('all', n === 3);
  $('questIcon').innerHTML = badgeIcon('quester', n); // the frame turns bronze, silver, gold with each quest done
  [...$('questPips').children].forEach((el, k) => { const x = q.quests[k]; el.style.setProperty('--p', `${x ? Math.round((x.done ? 1 : Math.min(1, x.progress / x.target)) * 100) : 0}%`); });
}
function renderQuests() {
  const q = questsData, ul = $('questList'); ul.textContent = '';
  if (!q) { $('questMsg').textContent = 'Quests need the online leaderboard.'; return; }
  $('questMsg').textContent = '';
  const li = (cls, text, reward, pct, note) => {
    const l = document.createElement('li'); l.className = cls;
    const t = document.createElement('span'); t.className = 'qt'; t.textContent = text;
    const r = document.createElement('span'); r.className = 'qr'; r.textContent = `+${reward} coins`;
    const bar = document.createElement('span'); bar.className = 'qbar'; const i = document.createElement('i'); i.style.width = `${Math.round(pct * 100)}%`; bar.appendChild(i);
    const n = document.createElement('span'); n.className = 'qn'; n.textContent = note;
    l.append(t, r, bar, n); ul.appendChild(l);
  };
  for (const x of q.quests) li(x.done ? 'done' : '', x.text, x.reward, x.done ? 1 : x.progress / x.target, x.done ? 'Done – coins paid' : `${fmt(x.progress)} / ${fmt(x.target)}`);
  const n = q.quests.filter(x => x.done).length;
  li('bonus' + (q.bonusDone ? ' done' : ''), 'Bonus: all three', q.bonus, n / 3, q.bonusDone ? 'Done – coins paid' : `${n} / 3 quests`);
  const h = Math.max(0, Math.floor(q.endsInMs / 3600000)), mi = Math.max(0, Math.floor(q.endsInMs / 60000) % 60);
  $('questEnds').textContent = `New quests in ${h} h ${mi} min`;
}
function openQuests() { showSettings(false); $('menu').hidden = true; $('questPanel').hidden = false; renderQuests(); loadQuests(); }
function closeQuests() { $('questPanel').hidden = true; $('menu').hidden = false; }
// the badges grid on a stats card; yours also shows how far the next tier is
function renderBadges(box, stats, self) {
  box.textContent = '';
  for (const b of badgeTiers(stats)) {
    if (!self && !b.tier) continue; // a friend's card: only what they have
    const d = document.createElement('div'), i = document.createElement('i'), w = document.createElement('div'), n = document.createElement('b'), s = document.createElement('small');
    d.className = 'badge t' + b.tier; d.title = `${b.name}: ${b.tiers.map((t, k) => `${TIER_NAMES[k + 1]} ${fmt(t)}`).join(' · ')} ${b.unit}`;
    i.innerHTML = badgeIcon(b.id, b.tier); n.textContent = b.name;
    s.textContent = (b.tier ? TIER_NAMES[b.tier] : 'Locked') + (self && b.next != null ? ` · ${fmt(b.value)} / ${fmt(b.next)}` : '');
    w.append(n, s); d.append(i, w); box.appendChild(d);
  }
  if (!box.children.length) { const p = document.createElement('small'); p.textContent = 'No badges yet.'; p.style.opacity = '.8'; box.appendChild(p); }
}
// after a run: new badge tiers since last time (the first look only remembers them)
async function newBadges() {
  const id = LS.get('dd2:pid'); if (!id || !api || api.kind !== 'rest') return [];
  let j; try { j = await api.friendStats(id); } catch (e) { return []; }
  const now = Object.fromEntries(badgeTiers(j.stats).map(b => [b.id, b.tier]));
  let seen = null; try { seen = JSON.parse(LS.get('dd2:badges') || 'null'); } catch (e) {}
  LS.set('dd2:badges', JSON.stringify(now));
  if (!seen) return [];
  return badgeTiers(j.stats).filter(b => b.tier > (seen[b.id] || 0));
}
// ---------- in a run: a popup the moment a quest is done or a season tier reached ----------
// The measures mirror QuestService.POOL / RunFacts and RunService.xpFor; the server stays the judge and pays. "runs5"
// and "room2" only count after the run (result screen).
const FLIP_RE = /(?:(Double|Triple) )?(?:Front|Back)flip/g;
const QUEST_LIVE = {
  flips2: f => f.flips, flips4: f => f.flips, tricks8: f => f.tricks, tricks20: f => f.tricks, close5: f => f.close, gates6: f => f.gates,
  huge2: f => f.huge, coins150: f => f.coins, coins400: f => f.coins, finish: f => f.mode === 'daily' && f.finished ? 1 : 0,
  dist1500: f => f.mode === 'endless' ? f.dist : 0, dist3000: f => f.mode === 'endless' ? f.dist : 0,
};
const QUEST_BEST_RUN = new Set(['flips2', 'flips4', 'gates6', 'dist1500', 'dist3000']); // the others add up over the day
const announced = new Set(); // never the same popup twice (the data may be a run behind when you restart right away)
let live = null, liveAt = 0, achCount = 0;
function liveStart() {
  live = SIM || (!questsData && !seasonData) ? null : { mode, flips: 0, tricks: 0, close: 0, gates: 0, huge: 0, coins: 0, dist: 0, finished: false, done: new Set() };
}
function liveAward(label) {
  const f = live; if (!f || st.finished) return; // nothing after the finish line counts (tev)
  if (label === 'Close Call') f.close++; else if (label === 'Gate') f.gates++; else if (label === 'Huge Air') f.huge++;
  else {
    let n = 0; for (const m of label.matchAll(FLIP_RE)) n += !m[1] ? 1 : m[1] === 'Double' ? 2 : 3;
    f.flips += n; if (n > 0 || label.includes('Air Roll') || label.startsWith('Rail Grind') || /\d+°/.test(label)) f.tricks++;
  }
  liveCheck();
}
function liveCheck() {
  const f = live; if (!f || !st) return;
  f.coins = st.coins; f.dist = Math.floor(st.maxD); f.finished = f.finished || !!st.finished;
  const q = questsData;
  if (q) for (const x of q.quests) {
    const m = QUEST_LIVE[x.id], key = `q:${q.day}:${x.id}`; if (x.done || !m || f.done.has(x.id)) continue;
    if ((QUEST_BEST_RUN.has(x.id) ? Math.max(x.progress, m(f)) : x.progress + m(f)) < x.target) continue;
    f.done.add(x.id);
    if (announced.has(key)) continue;
    announced.add(key); achieve('quest', 'Quest complete', x.text, `+${fmt(x.reward)}`);
    if (!q.bonusDone && q.quests.every(y => y.done || f.done.has(y.id)) && !announced.has(`q:${q.day}:bonus`)) { announced.add(`q:${q.day}:bonus`); achieve('quest', 'All quests done', 'Daily bonus', `+${fmt(q.bonus)}`); }
  }
  const s = seasonData; if (!s) return;
  const xp = s.xp + 10 + Math.min(20, Math.floor(f.dist / 100)) + 50 * f.done.size, tier = Math.min(s.tiers.length, Math.floor(xp / s.xpPerTier));
  for (let n = s.tier + 1; n <= tier; n++) {
    const key = `s:${s.season}:${n}`; if (announced.has(key)) continue;
    announced.add(key);
    const t = s.tiers[n - 1], free = rewardText(t.free).name;
    achieve('season', `Season tier ${n}`, s.premium ? `${free} + ${rewardText(t.premium).name}` : free, '', 'Claim it in the pass');
  }
}
function liveTick() { if (live && performance.now() - liveAt > 250) { liveAt = performance.now(); liveCheck(); } }
const achQ = []; let achOn = false;
function achieve(kind, title, text, reward, sub) {
  achCount++; achQ.push({ kind, title, text, reward, sub });
  if (!achOn) achNext();
}
function achNext() {
  const a = achQ.shift(), box = $('achv');
  if (!a) { achOn = false; box.hidden = true; return; }
  achOn = true;
  box.className = 'k-' + a.kind; box.hidden = false;
  $('achvIcon').innerHTML = badgeIcon(a.kind === 'season' ? 'season' : 'quester', 3);
  $('achvTitle').textContent = a.title; $('achvText').textContent = a.text;
  const r = $('achvReward'); r.className = a.sub ? 'sub' : ''; r.textContent = '';
  if (a.reward) { const c = document.createElement('i'); c.className = 'coin'; r.append(a.reward, ' ', c); } else if (a.sub) r.textContent = a.sub;
  void box.offsetWidth; box.classList.add('in'); sfx('achieve');
  setTimeout(() => { box.classList.remove('in'); setTimeout(achNext, 380); }, 3300);
}
// ---------- season pass and packs (SeasonController, season.json) ----------
// Real money (Stripe) only on outski.ch itself: not in the CrazyGames upload (window.DD_API_BASE is set there).
const MONEY = !window.DD_API_BASE;
let seasonData = null;
const chf = c => `CHF ${(c / 100).toFixed(2)}`;
async function loadSeason() {
  if (!api || api.kind !== 'rest' || !LS.get('dd2:token') || !api.season) { seasonData = null; renderSeasonLine(); return; }
  try { const s = await api.season(); seasonData = s && Array.isArray(s.tiers) ? s : null; } catch (e) { /* keep what we had */ }
  renderSeasonLine(); if (!$('seasonPanel').hidden) renderSeason();
}
const seasonClaimable = s => Math.max(0, s.tier - s.claimedFree) + (s.premium ? Math.max(0, s.tier - s.claimedPremium) : 0);
function renderSeasonLine() {
  const s = seasonData, b = $('seasonBtn'); b.hidden = !s; if (!s) return;
  const n = seasonClaimable(s);
  $('seasonTier').textContent = n ? `${n} to claim` : `Tier ${s.tier}`; b.classList.toggle('ready', n > 0);
  if (!$('seasonIcon').firstChild) $('seasonIcon').innerHTML = badgeIcon('season', 3);
  $('seasonMini').style.setProperty('--p', `${s.tier >= s.tiers.length ? 100 : Math.round((s.xp % s.xpPerTier) / s.xpPerTier * 100)}%`);
}
function rewardText(r) { const it = r.item && SHOP_ITEMS.get(r.item); return { name: it ? it.name : `${fmt(r.coins)} coins`, color: it ? it.color : null, more: it ? `+ ${fmt(r.coins)} coins` : '' }; }
function renderSeason() {
  const s = seasonData; if (!s) { $('seasonMsg').textContent = 'The season pass needs the online leaderboard.'; return; }
  $('seasonName').textContent = s.name;
  const inTier = s.tier >= s.tiers.length ? s.xpPerTier : s.xp % s.xpPerTier;
  $('seasonFill').style.width = `${Math.round(100 * inTier / s.xpPerTier)}%`;
  $('seasonXp').textContent = s.tier >= s.tiers.length ? `All ${s.tiers.length} tiers reached` : `Tier ${s.tier} · ${inTier} / ${s.xpPerTier} points to tier ${s.tier + 1}`;
  const days = Math.max(0, Math.ceil(s.endsInMs / 86400000)); $('seasonEnds').textContent = `Ends in ${days} day${days === 1 ? '' : 's'}`;
  const n = seasonClaimable(s); $('seasonClaim').disabled = !n; $('seasonClaim').textContent = n ? `Claim ${n} reward${n === 1 ? '' : 's'}` : 'Nothing to claim';
  const buy = $('seasonBuy'); buy.hidden = s.premium || !MONEY || !s.buyEnabled; buy.textContent = `Premium · ${chf(s.passChfCents)}`;
  const track = $('seasonTrack'); track.textContent = '';
  for (const t of s.tiers) {
    const col = document.createElement('div'); col.className = 'tier' + (t.n <= s.tier ? ' got' : '');
    const h = document.createElement('b'); h.textContent = t.n; col.appendChild(h);
    for (const [track2, r, done, locked] of [['free', t.free, t.n <= s.claimedFree, false], ['prem', t.premium, t.n <= s.claimedPremium, !s.premium]]) {
      const ready = !done && !locked && t.n <= s.tier; // reached but not picked up yet: it glows, a tap claims
      const c = document.createElement('div'), x = rewardText(r); c.className = 'rw ' + track2 + (done ? ' done' : locked ? ' lock' : ready ? ' ready' : '');
      if (ready) { c.title = 'Tap to claim'; c.onclick = () => $('seasonClaim').click(); }
      if (x.color) { const i = document.createElement('i'); i.style.background = x.color; c.appendChild(i); }
      c.append(x.name); if (x.more) { const sm = document.createElement('div'); sm.style.opacity = '.75'; sm.textContent = x.more; c.appendChild(sm); }
      col.appendChild(c);
    }
    track.appendChild(col);
  }
  const cur = track.children[Math.max(0, s.tier - 2)]; if (cur) track.scrollLeft = cur.offsetLeft - track.offsetLeft;
  const ul = $('packList'); ul.textContent = '';
  for (const p of s.packs) {
    const li = document.createElement('li'), nm = document.createElement('div'); nm.className = 'pn';
    const b = document.createElement('b'); b.textContent = p.name; nm.appendChild(b);
    for (const id of p.items) { const it = SHOP_ITEMS.get(id), sw = document.createElement('span'); sw.style.background = it ? it.color : '#888'; sw.title = it ? it.name : id; nm.appendChild(sw); }
    const pv = document.createElement('em'); pv.className = 'pv'; pv.textContent = packOpen === p.id ? 'Hide preview' : 'Preview'; nm.appendChild(pv);
    nm.tabIndex = 0; nm.setAttribute('role', 'button'); nm.setAttribute('aria-expanded', String(packOpen === p.id));
    nm.onclick = () => { packOpen = packOpen === p.id ? null : p.id; renderSeason(); };
    nm.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); nm.click(); } };
    li.appendChild(nm);
    if (p.owned) { const o = document.createElement('span'); o.className = 'pill done'; o.textContent = 'Owned'; li.appendChild(o); }
    else {
      const bc = document.createElement('button'); bc.type = 'button'; bc.className = 'act'; bc.textContent = `${fmt(p.coins)} coins`; bc.disabled = profile.coins < p.coins;
      bc.onclick = () => seasonDo(() => api.buyPack(p.id), `${p.name} pack is yours – find it in the shop.`); li.appendChild(bc);
      if (MONEY && s.buyEnabled) { const bm = document.createElement('button'); bm.type = 'button'; bm.className = 'act ok'; bm.textContent = chf(p.chfCents); bm.onclick = () => payFor('pack', p.id); li.appendChild(bm); }
    }
    ul.appendChild(li);
    if (packOpen === p.id) ul.appendChild(packPreview(p));
  }
}
// a pack opened in the list: you, turning, in everything the pack has (on top of what you wear), and its items
let packOpen = null, packStop = null;
function packPreview(p) {
  if (packStop) { packStop(); packStop = null; }
  const li = document.createElement('li'); li.className = 'pprev';
  const cv = document.createElement('canvas'); cv.width = 180; cv.height = 225;
  const list = document.createElement('ul');
  const look = { ...profile.loadout };
  for (const id of p.items) {
    const it = SHOP_ITEMS.get(id); if (!it) continue;
    look[it.slot] = id;
    const r = rarityOf(it), row = document.createElement('li'), sw = document.createElement('span'), n = document.createElement('b'), k = document.createElement('small');
    sw.style.background = it.color; n.textContent = it.name; k.textContent = `${r.name} · ${it.slot}`; k.style.color = r.color;
    row.append(sw, n, k); list.appendChild(row);
  }
  li.append(cv, list);
  try { packStop = riderStage(cv, look, 180, 225); } catch (e) { cv.remove(); } // no WebGL for a second canvas: the list is enough
  return li;
}
// a small turning 3D rider on its own canvas (friend card, pack preview); returns the function that stops it
function riderStage(canvas, look, w, h) {
  const r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  r.setPixelRatio(Math.min(devicePixelRatio, 2)); r.setSize(w, h, false); r.toneMapping = THREE.ACESFilmicToneMapping;
  const sc = new THREE.Scene(), cam = new THREE.PerspectiveCamera(32, w / h, 0.1, 50);
  sc.add(new THREE.HemisphereLight(0xdfe9f5, 0x8090a0, 2.2)); const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(2, 4, -3); sc.add(sun);
  const model = makeRiderModel(look); model.visible = true; sc.add(model);
  cam.position.set(0, 1.25, -4.4); cam.lookAt(0, 0.8, 0);
  let raf = 0, on = true;
  const spin = () => { if (!on) return; model.rotation.y += 0.012; r.render(sc, cam); raf = requestAnimationFrame(spin); };
  spin();
  return () => { on = false; cancelAnimationFrame(raf); r.dispose(); };
}
async function seasonDo(fn, ok) {
  $('seasonMsg').classList.remove('err'); $('seasonMsg').textContent = '…';
  try { seasonData = await fn(); $('seasonMsg').textContent = ok; await refreshProfile(); } catch (e) { $('seasonMsg').textContent = e.message || 'That did not work.'; $('seasonMsg').classList.add('err'); }
  renderSeason(); renderSeasonLine();
}
async function refreshProfile() { try { const p = await api.profile(); profile = { ...p, name: p.name || profile.name }; renderMenu(); } catch (e) {} }
let paying = false;
async function payFor(kind, id) { // the message sits right under the buttons, so a refusal is seen, not a dead button
  if (paying) return; paying = true;
  const m = $('seasonMsg'); m.classList.remove('err'); m.textContent = 'Opening the payment page …'; m.scrollIntoView({ block: 'nearest' });
  try { const j = await api.checkout(kind, id); location.href = j.url; }
  catch (e) { m.textContent = e.message || 'The payment page could not be opened.'; m.classList.add('err'); m.scrollIntoView({ block: 'nearest' }); }
  finally { paying = false; }
}
function openSeason() { showSettings(false); $('menu').hidden = true; $('seasonPanel').hidden = false; renderSeason(); loadSeason(); }
function closeSeason() { $('seasonPanel').hidden = true; $('menu').hidden = false; packOpen = null; if (packStop) { packStop(); packStop = null; } }
// back from Stripe: the webhook grants it a moment later, so look again a few times
if (/[?&]pay=(ok|cancel)/.test(location.search)) {
  const paid = /pay=ok/.test(location.search); history.replaceState(null, '', location.pathname + location.hash);
  apiReady.then(() => { openSeason(); $('seasonMsg').textContent = paid ? 'Thank you! Your purchase is on its way …' : 'Payment cancelled – nothing was charged.';
    if (paid) loginReady.then(() => { if (!loginOn || profile.email) return; // a purchase on a browser alone is easily lost: offer to save it
      const b = document.createElement('button'); b.type = 'button'; b.className = 'lnk'; b.textContent = 'Save it with your email'; b.onclick = () => { closeSeason(); openAccount(); };
      $('seasonMsg').append(' ', b);
    });
    if (paid) [2000, 5000, 10000].forEach(ms => setTimeout(() => { loadSeason(); refreshProfile(); }, ms)); });
}
// ---------- account: save your progress with an email, log in on other devices by code or link (LoginController) ----------
// Not in the CrazyGames upload (a link would open outski.ch, not the game there).
let loginOn = false;
const loginReady = apiReady.then(async a => { if (a.kind === 'rest' && MONEY && a.loginOn) { loginOn = await a.loginOn(); renderMenu(); } });
function renderAccount() {
  const e = profile.email, sub = $('accountSub'); sub.textContent = '';
  if (e) {
    const b = document.createElement('b'); b.textContent = e;
    sub.append('Your progress is saved to ', b, '. To ride on another device, enter this email there and type in the code we send.');
  } else sub.textContent = 'Save your coins, items and season pass: enter your email and type in the code we send you. On another device, do the same to log in there – what you rode there comes along.';
  $('accountForm').hidden = !!e; $('accountLogout').hidden = !e; $('accountCodeForm').hidden = !!e || !codeFor;
}
let codeFor = null; // the email a code was sent to
// logged in by code or link: this device is now that rider (its own rider was merged in by the server)
async function loggedIn(j) {
  LS.set('dd2:badges', ''); // the badges seen so far were another rider's
  profile.name = j.name; codeFor = null; await loadProfile(); renderMenu(); refreshBoards();
  showToastMsg(j.merged ? `Welcome back, ${j.name}! What you rode on this device was added.` : `Welcome back, ${j.name}! You're logged in on this device.`);
}
function openAccount() { showSettings(false); $('menu').hidden = true; $('accountPanel').hidden = false; $('accountMsg').textContent = ''; $('accountMsg').classList.remove('err'); renderAccount(); if (!profile.email) $('accountEmail').focus(); }
function closeAccount() { $('accountPanel').hidden = true; $('menu').hidden = false; }
$('accountForm').onsubmit = async ev => {
  ev.preventDefault();
  const m = $('accountMsg'), email = $('accountEmail').value.trim();
  m.classList.remove('err');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) { m.textContent = 'That does not look like an email address.'; m.classList.add('err'); return; }
  m.textContent = 'Sending …'; $('accountSend').disabled = true;
  try {
    await api.loginLink(email); codeFor = email; renderAccount();
    m.textContent = `Check your inbox: we sent a code to ${email}. Type it in here (or open the link in the mail). It works for 30 minutes.`;
    $('accountCode').value = ''; $('accountCode').focus();
  } catch (e) { m.textContent = e.message || 'That did not work, try again.'; m.classList.add('err'); }
  $('accountSend').disabled = false;
};
$('accountCodeForm').onsubmit = async ev => {
  ev.preventDefault();
  const m = $('accountMsg'), code = $('accountCode').value.replace(/\s/g, '');
  m.classList.remove('err');
  if (!/^\d{6}$/.test(code)) { m.textContent = 'The code has 6 digits.'; m.classList.add('err'); return; }
  m.textContent = 'Checking …'; $('accountVerify').disabled = true;
  try { const j = await api.verifyCode(codeFor, code); m.textContent = ''; closeAccount(); await loggedIn(j); }
  catch (e) { m.textContent = e.message || 'That did not work, try again.'; m.classList.add('err'); }
  $('accountVerify').disabled = false;
};
$('accountLogout').onclick = async () => {
  await api.logout();
  for (const k of ['dd2:token', 'dd2:pid', 'dd2:name', 'dd2:badges']) LS.set(k, '');
  location.reload();
};
$('accountBack').onclick = closeAccount;
$('accountBtn').onclick = openAccount;
// opening the link from the mail: this device becomes that rider
if (/[?&]login=/.test(location.search)) {
  const secret = new URLSearchParams(location.search).get('login'); history.replaceState(null, '', location.pathname + location.hash);
  apiReady.then(async a => {
    if (a.kind !== 'rest' || !a.verifyLogin) return;
    try {
      await loggedIn(await a.verifyLogin(secret));
    } catch (e) { showToastMsg(e.message || 'This login link did not work – ask for a new one.'); }
  });
}
// ---------- friends panel: your code, requests in and out, your friends ----------
function updateFriendBadge() {
  const n = friendsData ? friendsData.incoming.length : 0;
  $('friendBadge').hidden = !n; $('friendBadge').textContent = n;
}
function openFriends() {
  showSettings(false); $('menu').hidden = true; $('friendsPanel').hidden = false;
  closeFriendCard(); $('friendsMsg').textContent = ''; loadFriends();
}
function closeFriends() {
  closeFriendCard(); $('friendsPanel').hidden = true; $('menu').hidden = false; refreshBoards();
}
async function loadFriends() {
  const a = await apiReady;
  if (a.kind !== 'rest') { friendsMsg('Friends need the online leaderboard (offline right now).', true); renderFriends(); return; }
  if (!LS.get('dd2:token')) {
    // friends belong to a player: pick a name first (then we come back here), or register the one you have
    if (!profile.name) { pendingFriends = true; $('friendsPanel').hidden = true; $('namePanel').hidden = false; $('nameInput').value = ''; $('nameInput').focus(); return; }
    try { await a.setName(profile.name); } catch (e) { friendsMsg(e.message || 'Could not sign you up.', true); return; }
  }
  try { friendsData = await a.friends(); } catch (e) { friendsMsg(e.message || 'Could not load your friends.', true); }
  renderFriends(); updateFriendBadge();
}
function friendsMsg(text, err = false) { const m = $('friendsMsg'); m.textContent = text; m.classList.toggle('err', err); }
// a row of a list: colour dot (jacket), name (a button when it opens something), pill, action buttons
function row({ name, color, nameClick, cls, pill, pillCls, acts = [] }) {
  const li = document.createElement('li');
  if (color) { const dot = document.createElement('span'); dot.className = 'dot'; dot.style.background = color; li.appendChild(dot); }
  const nm = document.createElement(nameClick ? 'button' : 'span'); nm.className = 'nm' + (cls ? ' ' + cls : ''); nm.textContent = name;
  if (nameClick) { nm.type = 'button'; nm.onclick = nameClick; }
  li.appendChild(nm);
  if (pill) { const p = document.createElement('span'); p.className = 'pill ' + (pillCls || ''); p.textContent = pill; li.appendChild(p); }
  for (const [label, fn, kind] of acts) { const b = document.createElement('button'); b.type = 'button'; b.className = 'act' + (kind ? ' ' + kind : ''); b.textContent = label; b.onclick = fn; li.appendChild(b); }
  return li;
}
const none = text => { const li = document.createElement('li'); li.className = 'none'; li.textContent = text; return li; };
function renderFriends() {
  const d = friendsData || { code: '', friends: [], incoming: [], outgoing: [] }, a = api;
  $('myCode').textContent = d.code || '······';
  const fill = (ul, people, mk, empty) => { const el = $(ul); el.textContent = ''; if (!people.length && empty) el.appendChild(none(empty)); for (const f of people) el.appendChild(mk(f)); };
  fill('incomingList', d.incoming, f => row({ name: f.name, acts: [['Accept', () => friendDo(() => a.acceptFriend(f.playerId), `You and ${f.name} are friends now.`), 'ok'], ['Decline', () => friendDo(() => a.removeFriend(f.playerId), 'Request declined.'), 'no']] }));
  fill('friendsList', d.friends, f => row({ name: f.name, nameClick: () => openFriendCard(f), acts: [['Stats', () => openFriendCard(f)]] }), 'No friends yet – share your code!');
  fill('outgoingList', d.outgoing, f => row({ name: f.name, pill: 'waiting', pillCls: 'wait', acts: [['Cancel', () => friendDo(() => a.removeFriend(f.playerId), 'Request taken back.'), 'no']] }));
  $('incomingBox').hidden = !d.incoming.length; $('outgoingBox').hidden = !d.outgoing.length;
  $('friendCount').textContent = d.friends.length ? d.friends.length : '';
}
let friendBusy = false;
async function friendDo(fn, okText) {
  if (friendBusy) return; friendBusy = true;
  try { friendsData = await fn(); if (okText) friendsMsg(okText); } catch (e) { friendsMsg(e.message || 'That did not work.', true); }
  friendBusy = false; renderFriends(); updateFriendBadge();
}
// ---------- a friend's card: their skier turning in 3D, today / week / best / activity ----------
let card = null; // { id, renderer, scene, cam, model, raf }
async function openFriendCard(f) {
  closeFriendCard();
  const self = f.playerId === LS.get('dd2:pid');
  $('friendsMain').hidden = true; $('friendCardBox').hidden = false; $('fcRemove').hidden = self;
  $('fcName').textContent = f.name; $('fcStats').textContent = ''; $('fcBadges').textContent = ''; $('fcMsg').textContent = 'Loading …'; $('fcMsg').classList.remove('err');
  if (card && card.stop) card.stop(); // another card was still turning
  card = { id: f.playerId, name: f.name };
  $('fcRemove').onclick = () => { closeFriendCard(); friendDo(() => api.removeFriend(f.playerId), `${f.name} removed.`); };
  let j;
  try { j = await api.friendStats(f.playerId); } catch (e) { $('fcMsg').textContent = e.message || 'Could not load the stats.'; $('fcMsg').classList.add('err'); return; }
  if (!card || card.id !== f.playerId) return; // closed meanwhile
  $('fcMsg').textContent = '';
  const s = j.stats, dash = '–';
  const cells = [
    ['Today', s.todayMs != null ? `${fmtTime(s.todayMs)} <small>#${s.todayRank}</small>` : dash],
    ['Endless this week', s.weekScore != null ? `${fmt(s.weekScore)} <small>pts</small>` : dash],
    ['Best daily ever', s.bestDailyMs != null ? fmtTime(s.bestDailyMs) : dash],
    ['Best endless ever', s.bestEndless != null ? `${fmt(s.bestEndless)} <small>pts</small>` : dash],
    ['Dailies finished', fmt(s.dailies)],
    ['Days in a row', s.streak ? `${s.streak} 🔥` : '0'],
    ['Runs played', fmt(s.played || 0)],
    ['Died', s.played ? `${fmt(s.died || 0)} <small>${Math.round(100 * (s.died || 0) / s.played)}%</small>` : fmt(s.died || 0)],
    ['Room races', s.roomRaces ? `${fmt(s.roomWins)} won · ${fmt(s.roomRaces - s.roomWins)} lost` : dash],
    ['Riding since', s.since ? new Date(s.since).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : dash],
    ['Rides on', { ski: 'Skis', snowboard: 'Snowboard', sled: 'Sled' }[lookItem(j.look, 'ride').ride || 'ski']],
  ];
  for (const [k, v] of cells) { const div = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.innerHTML = v; div.append(dt, dd); $('fcStats').appendChild(div); }
  renderBadges($('fcBadges'), s, self);
  // the 3D figure: its own small renderer, gone again when the card closes
  try {
    card.stop = riderStage($('fcCanvas'), j.look, 200, 250);
  } catch (e) { /* no WebGL for a second canvas: the numbers are enough */ }
}
function closeFriendCard() {
  if (card && card.stop) card.stop();
  card = null;
  $('friendsMain').hidden = false; $('friendCardBox').hidden = true; $('fcRemove').hidden = true;
}
// ---------- race rooms (room.js): lobby, countdown, the other riders on your slope ----------
// The room is on the server; here: the lobby panel, the countdown, a normal run on the room's map (no tutorial, ghost,
// revive or R restart: everyone rides the same race), your position 10 times a second, and the others drawn from
// theirs (a little behind, smoothed). Your fall goes on being sent for a few seconds, so the others see it, and a rider
// who crashed stays lying in the snow. The result goes to the room; for the leaderboards the run counts like any other.
let link = null, roomState = null, roomRun = null, roomMe = null, roomSentAt = 0;
const others = new Map(); // player id -> { g, buf: [{t, x, d, y, r, f, o, b, h, v}] }
const invitedNow = new Set(); // friends invited from this lobby
const INVITE_BASE = window.DD_API_BASE ? 'https://outski.ch' : location.origin; // the CrazyGames upload links to the site
const ROOM_MAX = 10; // riders per room (RoomService.MAX_PLAYERS)
let pubStartAt = null; // quick race: when the next round starts (performance.now() time)
const pubLeft = () => Math.max(0, Math.ceil((pubStartAt - performance.now()) / 1000));
setInterval(() => { // the seconds to the start of a quick race, in the lobby and on the result screen
  if (!roomState || !roomState.pub || pubStartAt == null || roomState.state === 'race') return;
  if (!$('roomPanel').hidden) roomMsg(`The race starts in ${pubLeft()} s – riders from everywhere can still join.`);
  if (!$('overRoom').hidden) $('overRoomHead').textContent = `Room · next race in ${pubLeft()} s`;
}, 250);
const EMOTES = ['👍', '😂', '😮', '🔥', '👏', '😭']; // by number (RoomService.EMOTES); keys 1–6 in a room
document.querySelectorAll('.emotes').forEach(bar => EMOTES.forEach((ch, i) => {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = ch; b.title = `Key ${i + 1}`;
  b.onclick = () => { if (link) link.emote(i); }; bar.appendChild(b);
}));
function showEmote(id, e) {
  const ch = EMOTES[e]; if (!ch) return;
  const p = statusOf(id), feed = $('emoteFeed'), div = document.createElement('div'), i = document.createElement('i');
  div.textContent = id === roomMe ? 'You' : p ? p.name : '…'; i.textContent = ch; div.appendChild(i);
  feed.appendChild(div); while (feed.children.length > 5) feed.firstChild.remove();
  setTimeout(() => div.remove(), 3000);
  // on the slope: a bubble over the rider for a moment
  const o = others.get(id); if (!o) return;
  if (o.bubble) { o.g.remove(o.bubble); o.bubble.material.map.dispose(); }
  const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = c.height = 128;
  x.font = "96px 'Segoe UI Emoji','Apple Color Emoji','Noto Color Emoji',sans-serif"; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(ch, 64, 70);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(1.1, 1.1, 1); s.position.set(0, 3.2, 0); s.renderOrder = 11; s.name = 'emote';
  o.g.add(s); o.bubble = s;
  setTimeout(() => { if (o.bubble === s) { o.g.remove(s); t.dispose(); o.bubble = null; } }, 2600);
}
function roomMsg(text, err = false) { const m = $('roomMsg'); m.textContent = text; m.classList.toggle('err', err); }
let roomOpening = Promise.resolve();
function openRoom(joinCode) { roomOpening = openRoomNow(joinCode); return roomOpening; } // buttons wait for it (slow sign-up)
async function openRoomNow(joinCode) {
  showSettings(false); $('menu').hidden = true; $('roomPanel').hidden = false; $('friendsPanel').hidden = true; roomMsg('');
  const a = await apiReady;
  if (a.kind !== 'rest') { roomMsg('Rooms need the online server (offline right now).', true); renderRoom(); return; }
  if (!LS.get('dd2:token')) {
    if (!profile.name) { pendingRoom = joinCode || true; $('roomPanel').hidden = true; $('namePanel').hidden = false; $('nameInput').value = ''; $('nameInput').focus(); return; }
    try { await a.setName(profile.name); } catch (e) { roomMsg(e.message || 'Could not sign you up.', true); return; }
  }
  if (!friendsData) a.friends().then(d => { friendsData = d; renderRoom(); }).catch(() => {}); // for "invite friends"
  let made = null; // this connection: messages of an old one (left, kicked) change nothing
  if (!link) made = link = roomLink({ base: String(window.DD_API_BASE || ''), token: LS.get('dd2:token'), on: {
    room: m => {
      if (!roomState || roomState.code !== m.code) invitedNow.clear();
      if (spec && m.state === 'results' && (!roomState || roomState.state === 'race')) stopSpectate(); // everyone is in: back to the scoreboard
      if (roomState && roomState.code === m.code) othersEnded(roomState, m);
      roomState = m; roomMe = m.you; pubStartAt = m.startsIn != null ? performance.now() + m.startsIn : null; addRacingRiders(); renderRoom(); renderOverRoom(); renderSpec(); },
    go: m => { if (!roomRun || roomRun.round !== m.round) startCountdown(m); },
    pos: m => {
      // a rider without a figure yet (the room update came after the countdown on a busy device): make it now
      if (!others.has(m.id) && roomRun && roomState) { const p = roomState.players.find(q => q.id === m.id); if (p && p.id !== roomMe) others.set(p.id, { g: makeRoomRider(p), buf: [], rep: roomRun.reps && roomRun.reps.get(p.id) }); }
      const o = others.get(m.id); if (o) { o.buf.push({ ...m, t: performance.now() }); if (o.buf.length > 30) o.buf.shift(); }
    },
    kicked: () => { // the host removed you: a race still running goes on, but only for you
      if (link) link.leave(); link = null; roomState = null; roomRun = null; stopSpectate(); clearOthers();
      renderRoom(); roomMsg('The host removed you from the room – you can join again with the code.', true);
      if (phase !== 'play' && $('roomPanel').hidden) openRoom();
    },
    invited: m => { invitedNow.add(m.id); renderRoom(); const f = friendsData && friendsData.friends.find(q => q.playerId === m.id); roomMsg(`Invite sent${f ? ' to ' + f.name : ''} – it pops up on their screen.`); },
    emote: m => showEmote(m.id, m.e),
    error: m => roomMsg(m.message, true),
    status: s => {
      if (s === 'lost') roomMsg('Connection lost – trying again …', true);
      else if (s === 'open' && $('roomMsg').textContent.startsWith('Connection')) roomMsg('');
      else if (s === 'closed' && link === made) { roomMsg('No connection to the room server.', true); link = null; roomState = null; renderRoom(); }
    },
  } });
  if (joinCode && joinCode !== true) link.join(joinCode);
  renderRoom();
}
const lookItem = (look, slot) => SHOP_ITEMS.get((look || {})[slot]) || SHOP_ITEMS.get(SHOP.defaults[slot]);
const roomValue = (p, m) => p.out && m === 'daily' ? 'DNF' : p.value == null ? '' : m === 'daily' ? fmtTime(p.value) : fmt(p.value) + ' pts';
function renderRoom() {
  const r = roomState, inRoom = !!r;
  $('roomStart').hidden = inRoom; $('roomLobby').hidden = !inRoom;
  if (!inRoom) return;
  $('roomCode').textContent = r.code;
  $('roomMode').textContent = r.pub ? 'Quick race' : r.mode === 'daily' ? 'Daily' : 'Endless'; $('roomMode').className = 'chip ' + r.mode;
  $('roomCount').textContent = `${r.players.length} / ${ROOM_MAX}`;
  const host = r.host === r.you, inRoomIds = new Set(r.players.map(p => p.id));
  const isFriend = id => friendsData && [...friendsData.friends, ...friendsData.outgoing].some(f => f.playerId === id);
  const ul = $('roomPlayers'); ul.textContent = '';
  for (const p of r.players) {
    const [pill, pillCls] = !p.connected ? ['away', 'away'] : p.status === 'racing' ? ['riding', 'riding'] : r.state === 'race' ? ['next race', 'wait'] : ['ready', 'ready'];
    const acts = [];
    if (!r.pub && p.id !== r.you && api && api.kind === 'rest' && !isFriend(p.id)) acts.push(['+ Friend', async () => { try { friendsData = await api.addFriendById(p.id); roomMsg(`Friend request sent to ${p.name} – it pops up on their screen.`); } catch (e) { roomMsg(e.message, true); } renderRoom(); }]);
    if (host && !r.pub && p.id !== r.you) acts.push(['Kick', () => { if (link) link.kick(p.id); }, 'kick']);
    ul.appendChild(row({ name: p.name + (p.id === r.you ? ' (you)' : ''), color: lookItem(p.look, 'jacket').color, cls: (p.id === r.host ? 'host' : '') + (p.id === r.you ? ' you' : ''), pill, pillCls, acts }));
  }
  // friends who are not here yet: invite them (a pop-up on their screen, a click takes them in)
  const inv = $('roomInvite'); inv.textContent = '';
  const free = friendsData ? friendsData.friends.filter(f => !inRoomIds.has(f.playerId)) : [];
  $('roomInviteBox').hidden = r.pub || !free.length || r.players.length >= ROOM_MAX;
  for (const f of free) {
    const sent = invitedNow.has(f.playerId);
    inv.appendChild(row({ name: f.name, pill: sent ? 'invited' : null, pillCls: 'done', acts: sent ? [] : [['Invite', () => { if (link) link.invite(f.playerId); }, 'ok']] }));
  }
  const go = $('roomGo');
  go.hidden = !host || r.pub; go.disabled = r.state === 'race';
  go.textContent = r.state === 'race' ? 'Race on …' : r.round ? 'Race again' : 'Start race';
  if (r.pub) { if (r.state === 'race') roomMsg('A race is on – you join the next one.'); else if (pubStartAt != null) roomMsg(`The race starts in ${pubLeft()} s – riders from everywhere can still join.`); }
  else if (!host && !$('roomMsg').classList.contains('err')) roomMsg(r.state === 'race' ? 'A race is on – you join the next one.' : 'Waiting for the host to start …');
}
function startCountdown(m) {
  roomRun = { round: m.round, mode: m.mode, reps: new Map() };
  for (const b of m.bots || []) decodeTrace(b.trace).then(tr => { tr.k = b.k || 1; if (roomRun && roomRun.round === m.round) { roomRun.reps.set(b.id, tr); const o = others.get(b.id); if (o) o.rep = tr; } }).catch(() => {});
  stopSpectate(); setPause(false);
  $('roomPanel').hidden = true; $('menu').hidden = true; $('over').hidden = true; $('friendsPanel').hidden = true;
  const cd = $('countdown'), end = performance.now() + m.inMs;
  cd.hidden = false; initAudio();
  const step = () => {
    const left = end - performance.now();
    if (left > 0) { cd.textContent = Math.min(3, Math.ceil(left / 1000)); setTimeout(step, 50); return; }
    cd.textContent = 'GO!'; setTimeout(() => { cd.hidden = true; }, 700);
    startRoomRun(m);
  };
  step();
}
function startRoomRun(m) {
  startRun(m.mode, m.seed); // daily: no seed, today's mountain
  tut.on = false; tut.cur = null; $('tut').hidden = true; // a race does not wait for the tutorial
  ghostData = null; ghost.visible = false;
  clearOthers();
  if (roomRun) roomRun.goAt = performance.now();
  addRacingRiders();
}
// a copy of the skier in someone's outfit (and ride)
function makeRiderModel(look) {
  const g = skier.clone(true), b = g.children[0];
  g.position.set(0, 0, 0); g.rotation.set(0, 0, 0);
  b.rotation.set(0, 0, 0); b.position.set(0, 0, 0); b.scale.set(1, 1, 1);
  const lo = look || {}, KEYS = ['jacket', 'pants', 'head', 'headAccent', 'skis', 'skiAccent', 'goggle', 'gogFrame', 'gloves', 'poles', 'back', 'backAccent'];
  const mats = Object.fromEntries(KEYS.map(k => [k, LOOK[k].clone()]));
  const { h, sk, b: bk } = dressAll(mats, lo);
  const swap = new Map(KEYS.map(k => [LOOK[k], mats[k]]));
  g.traverse(o => {
    if (o.isMesh && swap.has(o.material)) o.material = swap.get(o.material);
    if (o.name && o.name.startsWith('head-')) o.visible = o.name === 'head-' + (h.style || 'helmet');
    if (o.name && o.name.startsWith('back-')) o.visible = o.name === 'back-' + bk.style;
  });
  g.traverse(o => { if (o.isMesh && o.material === mats.skiAccent) o.visible = !!sk.accent && !sk.pattern; });
  LOOK.showRide(g, lookOf(lo, 'ride').ride || 'ski');
  return g;
}
// another rider's run ended: their finish or crash effect where their figure is
function othersEnded(before, now) {
  for (const p of now.players) {
    const was = before.players.find(q => q.id === p.id), o = others.get(p.id);
    if (!was || was.status !== 'racing' || p.status === 'racing' || !o || !o.g.visible) continue;
    const pos = o.g.position;
    fxBurst(lookOf(p.look || {}, p.out ? 'crash' : 'finish'), pos.x, height(pos.x, -pos.z), pos.z);
  }
}
// another rider in the race: their figure with a name tag
function makeRoomRider(p) {
  const g = makeRiderModel(p.look);
  g.add(nameTag(p.name, lookOf(p.look || {}, 'tag')));
  g.visible = false; scene.add(g);
  return g;
}
// a name over a rider's head, in the frame of their name tag item (plain: the dark one)
function nameTagCanvas(name, tag) {
  const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = 512; c.height = 96;
  x.font = "800 56px 'Barlow Condensed', Arial, sans-serif";
  const label = name.toUpperCase(), w = Math.min(500, x.measureText(label).width + 44), plain = !tag || tag.id === 'tag-plain';
  x.beginPath(); x.roundRect((512 - w) / 2, 10, w, 76, 14);
  if (plain) x.fillStyle = 'rgba(16,32,47,.8)';
  else if (tag.pattern) { const pat = x.createPattern(patternTex(tag.pattern, tag.color, tag.accent || '#ffffff').image, 'repeat'); pat.setTransform(new DOMMatrix().scale(0.75)); x.fillStyle = pat; }
  else if (tag.metal) { const g = x.createLinearGradient(0, 10, 0, 86); g.addColorStop(0, '#fff3c4'); g.addColorStop(0.45, tag.color); g.addColorStop(1, '#7a5a10'); x.fillStyle = g; }
  else x.fillStyle = tag.color;
  if (tag && tag.glow) { x.shadowColor = tag.accent; x.shadowBlur = 16; }
  x.fill(); x.shadowBlur = 0;
  if (!plain) { x.lineWidth = 5; x.strokeStyle = tag.accent || '#fff'; x.stroke(); }
  const ink = plain || tag.pattern ? '#fff' : tag.accent || '#fff';
  x.fillStyle = ink; x.textAlign = 'center';
  if (tag && tag.pattern) { x.strokeStyle = 'rgba(0,0,0,.65)'; x.lineWidth = 7; x.strokeText(label, 256, 68, w - 30); }
  x.fillText(label, 256, 68, w - 30);
  return c;
}
function nameTag(name, tag) {
  const t = new THREE.CanvasTexture(nameTagCanvas(name, tag)); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(2.6, 0.49, 1); s.position.set(0, 2.35, 0); s.renderOrder = 10;
  return s;
}
// the riders of the race on your slope; also when the room update comes in after GO (a slow device)
function addRacingRiders() {
  if (!roomRun || !roomRun.goAt || !roomState) return;
  for (const p of roomState.players) if (p.id !== roomMe && p.status === 'racing' && !others.has(p.id)) others.set(p.id, { g: makeRoomRider(p), buf: [], rep: roomRun.reps.get(p.id) });
}
function clearOthers() {
  for (const o of others.values()) { scene.remove(o.g); o.g.traverse(x => { if (x.material && x.material !== ghostMat && x.material.map) x.material.map.dispose(); }); }
  others.clear();
}
const DELAY_MS = 150; // the others are drawn this far in the past, between two positions that already arrived
const statusOf = id => (roomState && roomState.players.find(p => p.id === id)) || null;
function roomFrame() {
  if (!roomRun) return;
  const now = performance.now();
  // your position while riding, and for a few seconds after the end (the fall, then where you lie)
  if ((phase === 'play' || (phase === 'over' && overT < 7)) && link && now - roomSentAt > 100) {
    roomSentAt = now;
    link.pos({ x: skier.position.x, d: -skier.position.z, y: skier.position.y - height(skier.position.x, -skier.position.z), r: skier.rotation.y, f: skier.rotation.x, o: skier.rotation.z,
      b: body.rotation.z, h: body.position.y, v: skier.visible ? 1 : 0,
      k: st.v, a: st.d - st.aD, m: mode === 'daily' ? Math.round((st.finished ? st.finishMs / 1000 : st.t) * 1000) : Math.floor(st.maxD) + st.bonus });
  }
  // a computer rider: its run, as if it sent its position like everyone else
  for (const o of others.values()) {
    if (!o.rep || !roomRun.goAt || (o.repAt && now - o.repAt < 100)) continue;
    const t = (now - roomRun.goAt) / 1000, sc = o.rep.k || 1, P = poseAt(o.rep, t / sc), prev = o.repPrev; // sc: played a little slower / faster to match the people's pace
    const k = prev && t > prev.t ? Math.hypot(P.x - prev.x, P.d - prev.d) / (t - prev.t) : 0;
    o.buf.push({ t: now, x: P.x, d: P.d, y: P.h, r: -P.yaw, f: -Math.atan(slopeAt(P.d)) * (P.h > 0.05 ? 0.5 : 1) - P.pitch, o: -P.roll, b: 0, h: 0, v: 1,
      k: P.done ? 0 : k, m: Math.round(Math.min(t, sc * o.rep.n / o.rep.hz) * 1000) });
    if (o.buf.length > 30) o.buf.shift();
    o.repAt = now; o.repPrev = { t, x: P.x, d: P.d };
  }
  const at = now - DELAY_MS;
  for (const [id, o] of others) {
    const buf = o.buf;
    if (!buf.length) continue;
    let a = buf[0], b = buf[buf.length - 1];
    for (let i = buf.length - 1; i > 0; i--) if (buf[i - 1].t <= at) { a = buf[i - 1]; b = buf[i]; break; }
    const k = b.t > a.t ? clamp((at - a.t) / (b.t - a.t), 0, 1) : 1, L = (p, q) => p + (q - p) * k;
    const x = L(a.x, b.x), d = L(a.d, b.d);
    o.g.position.set(x, height(x, d) + L(a.y || 0, b.y || 0), -d);
    o.g.rotation.set(L(a.f || 0, b.f || 0), b.r || 0, L(a.o || 0, b.o || 0), 'YXZ');
    const bd = o.g.children[0]; bd.rotation.z = L(a.b || 0, b.b || 0); bd.position.y = L(a.h || 0, b.h || 0);
    // a rider whose run ended stays where they are (lying in the snow, or at the finish); one still riding but quiet is gone
    const p = statusOf(id), ended = !p || p.status !== 'racing';
    o.g.visible = b.v !== 0 && (ended || now - b.t < 4000);
    o.d = d;
  }
}
function roomRunEnded(finished, score, dist) {
  if (!link) return;
  link.done(mode === 'daily' ? (finished ? st.finishMs : Math.floor(dist)) : score, mode === 'daily' ? !finished : true);
  $('again').textContent = 'Back to the room';
  renderOverRoom();
}
// the room on the result screen: who is still riding, who finished where; "Watch the race" while others still ride
function renderOverRoom() {
  const box = $('overRoom');
  box.hidden = !roomRun || !roomState;
  $('watchBtn').hidden = box.hidden || !others.size;
  $('rematch').hidden = box.hidden || roomState.pub || roomState.state !== 'results' || roomState.host !== roomMe; // the host: the next race right from here
  if (box.hidden) return;
  const r = roomState, list = $('overRoomList'); list.textContent = '';
  $('overRoomHead').textContent = r.pub ? (r.state === 'results' && pubStartAt != null ? `Room · next race in ${pubLeft()} s` : 'Room') : r.state === 'results' && r.host !== roomMe ? 'Room · the host can start the next race' : 'Room';
  const rows = r.state === 'results' ? r.results : r.players.filter(p => p.status !== 'lobby');
  const sorted = r.state === 'results' ? rows : [...rows].sort((p, q) => (p.status === 'racing') - (q.status === 'racing') || (r.mode === 'daily' ? (p.out - q.out) || (p.value ?? 1e12) - (q.value ?? 1e12) : (q.value ?? -1) - (p.value ?? -1)));
  sorted.forEach((p, i) => {
    const li = document.createElement('li'); if (p.id === roomMe) li.className = 'me';
    const rk = document.createElement('span'), nm = document.createElement('span'), v = document.createElement('small');
    rk.textContent = i + 1; nm.textContent = p.name; v.textContent = p.status === 'racing' ? 'riding …' : roomValue(p, r.mode);
    li.append(rk, nm, v); list.appendChild(li);
  });
}
function backToRoom() {
  stopSpectate(); roomRun = null; clearOthers();
  toMenu(); refreshBoards(); openRoom();
}
// ---------- watching the others after your run: follow one, turn around them, zoom ----------
// The camera sits behind the rider's direction of travel (smoothed), not behind their skis: spins, flips and riding
// backwards do not swing it round. Switching riders cuts straight to them. A rider whose run ended hands over to the next
// one still riding after a moment.
let spec = null; // { id, yaw, pitch, dist, head, cut, endedAt }
function startSpectate() {
  const ids = [...others.keys()];
  if (!ids.length) return;
  const riding = ids.find(id => (statusOf(id) || {}).status === 'racing');
  spec = { id: riding || ids[0], yaw: 0, pitch: 0.3, dist: 7.5, head: null, cut: true, endedAt: 0 };
  $('over').hidden = true; $('specBar').hidden = false; $('specHint').hidden = false; document.body.classList.add('watching');
  renderSpec();
}
function stopSpectate() {
  if (!spec) return;
  spec = null; $('specBar').hidden = true; $('specHint').hidden = true; document.body.classList.remove('watching');
  if (phase === 'over') $('over').hidden = false;
}
function specStep(dir) {
  const ids = [...others.keys()]; if (!ids.length || !spec) return;
  spec.id = ids[(ids.indexOf(spec.id) + dir + ids.length) % ids.length]; spec.yaw = 0; spec.head = null; spec.cut = true; spec.endedAt = 0;
  renderSpec();
}
function renderSpec() {
  if (!spec) return;
  const p = statusOf(spec.id), r = roomState, o = others.get(spec.id), last = o && o.buf[o.buf.length - 1];
  $('specName').textContent = p ? p.name : '…';
  $('specState').textContent = !p ? 'left the room' : p.status === 'racing' ? 'riding' : p.out && r.mode === 'daily' ? 'crashed – DNF' : r.mode === 'daily' ? 'finished' : 'caught';
  $('specPrev').hidden = $('specNext').hidden = others.size < 2;
  const info = $('specInfo'); info.textContent = '';
  if (last && last.k != null) {
    const add = (v, unit, warn) => { const s = document.createElement('span'); if (warn) s.className = 'warn'; s.textContent = v; const u = document.createElement('small'); u.textContent = unit; s.appendChild(u); info.appendChild(s); };
    const riding = p && p.status === 'racing';
    if (riding) add(Math.round(last.k * 3.6), 'km/h');
    add(r.mode === 'daily' ? fmtTime(last.m || 0) : fmt(last.m || 0), r.mode === 'daily' ? '' : 'pts');
    add(fmt(Math.floor(last.d)), 'm');
    if (riding && last.a != null) add(Math.max(0, Math.round(last.a)), 'm to the avalanche', last.a < 25);
  }
}
function spectateCamera(dt) {
  const o = others.get(spec.id); if (!o) return;
  // direction of travel from the last positions (smoothed); before there is one, the skis
  const buf = o.buf, n = buf.length;
  if (n >= 2) {
    const p0 = buf[Math.max(0, n - 5)], p1 = buf[n - 1], dx = p1.x - p0.x, dd = p1.d - p0.d;
    if (Math.hypot(dx, dd) > 0.4) { const h = Math.atan2(-dx, -dd) + Math.PI; spec.head = spec.head == null ? h : spec.head + Math.atan2(Math.sin(h - spec.head), Math.cos(h - spec.head)) * Math.min(1, dt * 3); }
  }
  const pos = o.g.position, r = (spec.head ?? o.g.rotation.y) + spec.yaw;
  const back = tmpV.set(Math.sin(r), 0, Math.cos(r)).multiplyScalar(spec.dist * Math.cos(spec.pitch));
  const want = back.add(pos).setY(pos.y + 1 + spec.dist * Math.sin(spec.pitch));
  want.y = Math.max(want.y, height(want.x, -want.z) + 0.8); // never under the snow
  const look = new THREE.Vector3(pos.x, pos.y + 1, pos.z);
  // its own camera point: the result screen's camera (camPos) keeps pulling back to where your run ended, and sharing it
  // made the watcher trail further and further behind
  if (spec.cut || !spec.cam) { spec.cam = want.clone(); spec.look = look.clone(); spec.cut = false; } // a cut, not a flight across the mountain
  else { spec.cam.lerp(want, 1 - Math.exp(-dt * 6)); spec.look.lerp(look, 1 - Math.exp(-dt * 8)); }
  camera.position.copy(spec.cam); camera.lookAt(spec.look);
  // the watched rider's run ended: after a moment on to someone still riding
  const p = statusOf(spec.id), riding = [...others.keys()].filter(id => (statusOf(id) || {}).status === 'racing');
  if (p && p.status !== 'racing' && riding.length) {
    spec.endedAt = spec.endedAt || performance.now();
    if (performance.now() - spec.endedAt > 3000) { spec.id = riding[0]; spec.head = null; spec.cut = true; spec.endedAt = 0; }
  }
  if ((spec.infoAt || 0) < performance.now() - 250) { spec.infoAt = performance.now(); renderSpec(); }
}
$('watchBtn').onclick = startSpectate;
$('specPrev').onclick = () => specStep(-1);
$('specNext').onclick = () => specStep(1);
$('specBack').onclick = stopSpectate;
{ // drag to turn around the rider, wheel / pinch-free zoom with the wheel
  let drag = null;
  canvas.addEventListener('pointerdown', e => { if (spec) { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); } });
  canvas.addEventListener('pointermove', e => {
    if (!spec || !drag) return;
    spec.yaw -= (e.clientX - drag.x) * 0.008; spec.pitch = clamp(spec.pitch + (e.clientY - drag.y) * 0.006, 0.05, 1.3);
    drag = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('wheel', e => { if (spec) { e.preventDefault(); spec.dist = clamp(spec.dist * (e.deltaY > 0 ? 1.12 : 0.89), 3, 26); } }, { passive: false });
}
// ---------- six boxes for a code: the real input lies invisible on top ----------
function codeBox(boxId, inputId) {
  const box = $(boxId), inp = $(inputId), cells = [...box.querySelectorAll('span')];
  const draw = () => {
    const v = inp.value = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    cells.forEach((c, i) => { c.textContent = v[i] || ''; c.classList.toggle('cur', i === Math.min(v.length, 5)); });
    box.classList.remove('err');
  };
  inp.addEventListener('input', draw);
  inp.addEventListener('focus', () => box.classList.add('focus')); inp.addEventListener('blur', () => box.classList.remove('focus'));
  draw();
  return { clear() { inp.value = ''; draw(); }, error() { box.classList.add('err'); } };
}
const roomCodeBox = codeBox('codeBox', 'roomCodeInput'), friendCodeBox = codeBox('friendCodeBox', 'friendCodeInput');
let pendingRoom = null;
$('roomBtn').onclick = () => openRoom();
$('roomBack').onclick = () => { // back to the start screen = out of the room
  if (link) link.leave(); link = null; roomState = null; roomRun = null; clearOthers(); roomMsg(''); renderRoom();
  $('roomPanel').hidden = true; $('menu').hidden = false;
};
// actions wait for the connection; without one (left, removed, dropped) they open a new one first
const withLink = fn => roomOpening.then(() => (link ? null : openRoom())).then(() => { if (link) fn(link); });
$('quickRace').onclick = () => withLink(l => l.quick());
$('newDaily').onclick = () => withLink(l => l.create('daily'));
$('newEndless').onclick = () => withLink(l => l.create('endless'));
$('joinForm').onsubmit = e => {
  e.preventDefault(); const c = $('roomCodeInput').value.trim();
  if (c.length < 6) { roomCodeBox.error(); roomMsg('A room code has 6 characters.', true); return; }
  roomMsg(''); withLink(l => l.join(c));
};
$('roomGo').onclick = () => { if (link) link.start(); };
$('copyRoom').onclick = async () => {
  if (!roomState) return;
  const text = `Race me on Outski! Room ${roomState.code}: ${INVITE_BASE}/?room=${roomState.code}`;
  try { await navigator.clipboard.writeText(text); roomMsg('Invite copied – send it to your friends.'); } catch (e) { roomMsg(text); }
};
{ // an invite link: outski.ch/?room=CODE opens the room once the game is ready
  const code = new URLSearchParams(location.search).get('room');
  if (code && /^[A-Za-z0-9]{4,8}$/.test(code)) apiReady.then(() => openRoom(code.toUpperCase()));
}
// ---------- pop-ups: friend requests and room invites (asked for every 20 s while the game is open, not while riding) ----------
const toastSeen = new Set(); // shown once per session (declined, or put away with ✕)
let toastNow = null;
async function pollNotes() {
  if (document.hidden || !api || api.kind !== 'rest' || !LS.get('dd2:token') || phase === 'play' || toastNow) return;
  try {
    const [fr, inv] = await Promise.all([api.friends(), api.invites()]);
    friendsData = fr; updateFriendBadge();
    if (!$('friendsPanel').hidden) renderFriends();
    const note = inv.map(i => ({ key: 'room:' + i.code, invite: i })).concat(fr.incoming.map(f => ({ key: 'friend:' + f.playerId, friend: f })))
      .find(n => !toastSeen.has(n.key) && !(n.invite && roomState && roomState.code === n.invite.code));
    if (note) showToast(note);
  } catch (e) { /* offline for a moment: next time */ }
}
function showToast(n) {
  toastNow = n; toastSeen.add(n.key);
  const t = $('toastText'), yes = $('toastYes');
  if (n.friend) { t.innerHTML = '<b></b> wants to be your friend.'; t.firstChild.textContent = n.friend.name; yes.textContent = 'Accept'; }
  else { t.innerHTML = `<b></b> invites you to a${n.invite.mode === 'endless' ? 'n Endless' : ' Daily'} race.`; t.firstChild.textContent = n.invite.from; yes.textContent = 'Join'; }
  yes.hidden = false; $('toastNo').hidden = false; $('toast').hidden = false;
}
function hideToast() { $('toast').hidden = true; toastNow = null; }
$('toastYes').onclick = async () => {
  const n = toastNow; hideToast(); if (!n) return;
  if (n.friend) {
    try { friendsData = await api.acceptFriend(n.friend.playerId); updateFriendBadge(); showToastMsg(`You and ${n.friend.name} are friends now.`); if (!$('friendsPanel').hidden) renderFriends(); } catch (e) { showToastMsg(e.message || 'That did not work.'); }
  } else {
    if (phase === 'play') setPause(true);
    openRoom(n.invite.code);
  }
};
$('toastNo').onclick = async () => {
  const n = toastNow; hideToast(); if (!n) return;
  try { if (n.friend) { friendsData = await api.removeFriend(n.friend.playerId); updateFriendBadge(); } else await api.dismissInvite(n.invite.code); } catch (e) {}
};
function showToastMsg(text) { // a short confirmation in the same place
  $('toastText').textContent = text; $('toastYes').hidden = true; $('toastNo').hidden = true; $('toast').hidden = false;
  setTimeout(() => { if (!toastNow) { $('toast').hidden = true; $('toastYes').hidden = false; $('toastNo').hidden = false; } }, 2600);
}
setInterval(pollNotes, 20000); apiReady.then(() => setTimeout(pollNotes, 2500));
const myRank = (m, value) => { const rows = lbCache[m] || []; const isBetter = m === 'daily' ? (a, b) => a < b : (a, b) => a > b; return { rank: rows.filter(r => !r.me && isBetter(r.value, value)).length + 1, total: rows.filter(r => !r.me).length + 1 }; };

// ---------- ghost: your best run on today's mountain, stored locally ----------
// rec = flat [x, d, yOff, yaw] samples at GHOST_HZ starting at t = 0
const GHOST_KEY = `dd2:ghost:v${RULES.version}:${TODAY}`; // a ghost from another game version would replay a different map
let ghostData = null;
const ghostMat = new THREE.MeshBasicMaterial({ color: 0x5fd8ff, transparent: true, opacity: 0.62, depthWrite: false });
const ghost = skier.clone(true);
ghost.traverse(o => { if (o.isMesh) { o.material = ghostMat; o.castShadow = false; } });
ghost.visible = false; scene.add(ghost); LOOK.mirrors.push(ghost); // the ghost rides what you ride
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
  ghost.rotation.set(-Math.atan(slopeAt(d)), -yaw, 0, 'YXZ');
}
// seconds you are behind (+) or ahead (-) of the ghost at your current distance; d is monotonic since |heading| < 90°
function ghostDelta() {
  const g = ghostTimeAt(st.d);
  return g === null ? null : st.t - g;
}
// when your best run (the ghost) passed distance d, in seconds; null without a ghost or beyond its recording
function ghostTimeAt(d) {
  const r = ghostData && ghostData.r; if (!r) return null;
  const n = r.length / 4;
  if (d <= 0 || d > r[(n - 1) * 4 + 1]) return null;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (r[m * 4 + 1] < d) lo = m; else hi = m; }
  const d0 = r[lo * 4 + 1], d1 = r[hi * 4 + 1], u = d1 > d0 ? (d - d0) / (d1 - d0) : 0;
  return (lo + u) / GHOST_HZ;
}
// ---------- flow ----------
function setupWorld(seed, finite) {
  setWorld(makeWorld(seed, finite));
  applyPalette(PALETTES[world.theme.palette]); setNight(world.theme.night);
  st = newState(); st.seed = seed; resetChunks(); placeSkier();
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
function startRun(m, seed) { // seed only used by tests
  setPause(false);
  settleRun(); // the previous run, if a revive was still on offer
  tutorialStart();
  fall = null;
  mode = m;
  setupWorld(seed || (mode === 'daily' ? MAP_SEED : 'endless-' + Math.floor(Math.random() * 1e9)), mode === 'daily');
  ghostData = mode === 'daily' ? loadGhost() : null; // endless gets a new map every run, so no ghost there
  const runName = profile.name;
  runStartErr = null;
  runReq = apiReady.then(a => a.startRun(mode, mode === 'daily' ? TODAY : WEEK, runName)).catch(e => { runStartErr = e; return null; });
  trail.length = 0; rebuildTrail(); $('pops').textContent = '';
  $('menu').hidden = true; $('over').hidden = true; $('namePanel').hidden = true; $('hud').hidden = false;
  document.body.dataset.mode = mode;
  $('ghostDelta').hidden = true; avaX = 0;
  // no intro: you start riding right away, the avalanche already loose behind you, the camera right behind the skier
  // (no flight from wherever it was, e.g. where the last run ended). The slope ahead is built now, not while riding.
  st.aD = -60; st.growth = 1; st.v = 12; jumpQ = false; acc = 0;
  ensureChunks(st.d - 90, st.d + Math.min(320, pal.ff + 40), st.d);
  const tp = tpTarget(); camPos.copy(tp.pos); camLook.copy(tp.look); camera.position.copy(tp.pos); camera.lookAt(tp.look);
  phase = 'play'; liveStart();
  tutShow('start');
}
async function endRun(reason) {
  if (phase !== 'play') return;
  if (SIM) { phase = 'over'; overReason = reason; tev('end', reason); st.settled = true; return; } // bot run: no result screen, ghost or upload
  setPause(false);
  phase = 'over'; overT = 0; overReason = reason;
  tev('end', reason); if (live && reason === 'finish') live.finished = true; liveCheck(); live = null;
  tutFinish(); // the tutorial only runs in the first run
  const dist = Math.floor(Math.min(st.maxD, mode === 'daily' ? FIN : Infinity));
  const score = Math.floor(st.maxD) + st.bonus;
  if (reason !== 'finish' && !fall) { body.rotation.z = 1.4; body.position.y = -0.4; } // crashes and crevasses are animated by updateFall
  const finished = reason === 'finish';
  const newGhost = finished && mode === 'daily' && saveGhost();
  $('overTitle').textContent = { finish: 'Finished!', lawine: 'Caught by the avalanche', crash: 'Crashed into an obstacle', spalte: 'Fell into a crevasse', bridge: 'The snow bridge collapsed – too slow' }[reason];
  $('overTitle').className = finished ? 'good' : '';
  $('overCoins').textContent = st.coins;
  $('again').textContent = 'Again (any key)';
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
  $('shareText').textContent = mode === 'daily' ? `🎿 Outski #${DAYNUM} – ${shareMain} – 🪙 ${st.coins}` : `🎿 Outski Endless – ${shareMain} – 🪙 ${st.coins}`;
  $('copy').textContent = 'Copy result';
  $('revive').hidden = true;
  if (roomRun) roomRunEnded(finished, score, dist);
  if (finished || st.revived || roomRun) settleRun(); else offerRevive(); // a death can still be undone with an ad: settle later
}

// ---------- pause: Esc / P, the II button, or leaving the tab ----------
// Solo runs stand still (physics, run time, avalanche, sound): the run time is game time, so the result is the same.
// The server allows 15 minutes between its clock and the run time (anti-cheat max-idle-ms), hence the hint.
// In a room race time cannot stop for everyone: the menu opens, the race goes on.
let paused = false, pausedSince = 0, pauseTimer = null;
function setPause(on) {
  if (on === paused || (on && (phase !== 'play' || adPlaying))) return;
  paused = on;
  $('pausePanel').hidden = !on;
  clearInterval(pauseTimer);
  if (on) {
    pausedSince = performance.now();
    for (const k in keys) keys[k] = false; jumpQ = false; touches.clear(); updTouch();
    if (!roomRun && AU.ctx && AU.ctx.suspend) AU.ctx.suspend();
    $('resumeBtn').focus({ preventScroll: true });
    renderPause(); pauseTimer = setInterval(renderPause, 1000);
  } else {
    acc = 0;
    if (AU.ctx && AU.ctx.resume && !AU.muted) AU.ctx.resume();
  }
}
function renderPause() {
  const mins = (performance.now() - pausedSince) / 60000;
  $('pauseRestart').hidden = !!roomRun;
  $('pauseMenu').textContent = roomRun ? 'Back to the room' : 'Main menu';
  $('pauseNote').textContent = roomRun ? 'The race goes on – the others keep riding.'
    : mins > 10 ? `Paused for ${Math.floor(mins)} min – after 15 minutes this run no longer counts for the leaderboard.` : 'Your run is on hold.';
}
// leaving mid-run books it like R does (coins, endless points; an unfinished daily has no time)
function quitRun() {
  setPause(false);
  if (phase === 'play' && !st.finished) {
    tev('end', 'quit'); phase = 'over'; overReason = 'quit'; tutFinish(); settleRun();
    if (roomRun && link) link.done(mode === 'daily' ? null : Math.floor(st.maxD) + st.bonus, true);
  }
}
$('pauseBtn').onclick = () => setPause(true);
$('resumeBtn').onclick = () => setPause(false);
$('pauseRestart').onclick = () => { setPause(false); restartRun(); };
$('pauseMenu').onclick = () => { const inRoom = !!roomRun; quitRun(); if (inRoom) backToRoom(); else toMenu(); };
$('pauseSound').onclick = toggleMute;
document.addEventListener('visibilitychange', () => { if (document.hidden && phase === 'play' && !roomRun) setPause(true); });

// ---------- revive: watch an ad and keep going (once per run, daily and endless, no time penalty) ----------
let reviveShow = null, adPlaying = false;
function offerRevive() {
  reviveShow = null;
  offerReward({
    available: show => { if (phase !== 'over' || st.settled) return; reviveShow = show; $('revive').hidden = false; },
    unavailable: () => { $('revive').hidden = true; settleRun(); },
    rewarded: () => { adPlaying = false; revive(); },
    dismissed: () => { adPlaying = false; $('over').hidden = false; settleRun(); },
    pause: () => { adPlaying = true; if (AU.ctx && AU.ctx.suspend) AU.ctx.suspend(); },
    resume: () => { adPlaying = false; if (AU.ctx && AU.ctx.resume) AU.ctx.resume(); },
  });
}
function watchReviveAd() {
  if (!reviveShow || phase !== 'over' || st.settled) return;
  const show = reviveShow; reviveShow = null; $('revive').hidden = true; $('over').hidden = true; adPlaying = true;
  show();
}
$('revive').onclick = watchReviveAd;
// back on the slope where you died, on the nearest safe lane, avalanche pushed back, a moment of protection
function revive() {
  if (phase !== 'over' || st.settled) return;
  st.revived = true; fall = null;
  tev('revive');
  const lx = [0, 1].map(k => laneX(k, st.d)).reduce((a, b) => (Math.abs(b - st.x) < Math.abs(a - st.x) ? b : a));
  Object.assign(st, { x: lx, th: 0, md: 0, sv: 0, air: false, yOff: 0, vy: 0, gvy: 0, stun: 0, inv: 2.5, spin: 0, flip: 0, roll: 0, sw: false, swY: 0, swT: 0, swPts: 0, rampAir: false, boost: 0 });
  st.v = Math.max(12, vmaxAt(st.d) * 0.6); st.aD = Math.min(st.aD, st.d - 60);
  skier.visible = true; body.rotation.set(0, 0, 0); body.scale.set(1, 1, 1); body.position.y = 0;
  $('over').hidden = true; $('revive').hidden = true;
  phase = 'play'; overT = 0; acc = 0; jumpQ = false;
  const tp = tpTarget(); camPos.copy(tp.pos); camLook.copy(tp.look);
  popup('Back in the race!', 'Revived');
}
// the run is really over: coins and result go to the profile / server (exactly once)
// R: a new run at once. Quitting mid-run books it like an ending (coins, endless points; an unfinished daily has no time)
function restartRun() {
  if (phase === 'play' && !st.finished) { tev('end', 'quit'); phase = 'over'; overReason = 'quit'; tutFinish(); settleRun(); }
  startRun(mode);
}
async function settleRun() {
  if (!st || st.settled || phase !== 'over') return;
  // capture everything now: a new run (startRun) may replace st, mode and runReq while we wait for the server
  const S = st, m = mode, finished = overReason === 'finish', runReqNow = runReq, startErr = runStartErr;
  S.settled = true; reviveShow = null; $('revive').hidden = true;
  const score = Math.floor(S.maxD) + S.bonus;
  profile.coins += S.coins;
  const submit = m === 'daily' ? (finished ? { mode: m, key: TODAY, value: S.finishMs } : null) : { mode: m, key: WEEK, value: score };
  const base = { distance: S.maxD, coins: S.coins, durationMs: S.t * 1000, name: profile.name };
  let submitErr = null, runRes = null;
  $('overQuest').hidden = true; $('overQuest').textContent = '';
  try {
    if (api) {
      // the trace of the run (trace.js) goes with every result; the server keeps it if the run makes the top 100
      const trace = await encodeTrace(S.tr, { seed: S.seed, mode: m }).catch(() => null);
      const runId = await runReqNow;
      runRes = await api.finishRun(submit ? { ...submit, runId, ...base, trace } : { runId, mode: m, key: TODAY, value: 0, ...base, coinsOnly: true, trace });
      await refreshBoards();
    }
  } catch (e) { submitErr = e; }
  if (st !== S) return; // already in the next run
  if (submitErr) {
    $('overRank').textContent = api && api.outdated ? 'New version available – reload the page to submit results'
      : startErr && startErr.status === 400 ? `Result not submitted: ${startErr.message} – change your name in the main menu`
      : 'Result could not be submitted';
  } else if (submit) {
    const rows = lbCache[m] || [], mine = rows.find(r => r.me);
    const { rank, total } = myRank(m, submit.value);
    const pb = mine && mine.value !== submit.value ? ` · Your best: ${m === 'daily' ? fmtTime(mine.value) : fmt(mine.value)}` : ' · New personal best!';
    $('overRank').textContent = `Rank ${rank} of ${total}${m === 'endless' ? ' this week' : ' today'}${pb}`;
  }
  // daily quests this run finished (coins already paid on the server) and new badges
  const done = (runRes && runRes.quests) || [], lines = done.map(q => `✓ ${q.id === 'bonus' ? 'Bonus' : 'Quest'}: ${q.text} · +${q.reward} coins`);
  if (done.length) { profile.coins += done.reduce((a, q) => a + q.reward, 0); renderMenu(); }
  if (!submitErr) for (const b of await newBadges()) lines.push({ icon: badgeIcon(b.id, b.tier), text: `New badge: ${b.name} · ${TIER_NAMES[b.tier]}` });
  if (st === S && lines.length) { const p = $('overQuest'); for (const t of lines) { const sp = document.createElement('span'); if (t.icon) { sp.className = 'nb'; sp.innerHTML = t.icon; sp.append(t.text); } else sp.textContent = t; p.appendChild(sp); } p.hidden = false; }
}
addEventListener('pagehide', () => { settleRun(); }); // leaving with an unused revive offer still books the coins

// ---------- simulation: bot riders (bot.js) ride the real physics without the UI, for the videos ----------
// Moving things (cars, animals, NPC skiers) are switched off: the bots keep to the safe lanes, which are guaranteed free
// of everything that stands still. The avalanche is held back. Nothing is saved or submitted.
let SIM = false;
const simEngine = {
  G,
  get st() { return st; },
  get phase() { return phase; },
  near: () => nearChunks(),
  // speed: factor on the day's speed limit, so a bot can match the time it has on the leaderboard
  start(seed, finite, speed = 1) {
    SIM = true; MOVERS = false; traffic.on = false; fall = null;
    mode = finite ? 'daily' : 'endless';
    setupWorld(seed, finite);
    world.theme = { ...world.theme, speed: world.theme.speed * speed };
    Object.assign(st, { v: 12, aD: -60, growth: 1 }); // like the start of a run
    trail.length = 0; phase = 'play';
  },
  step(inp) { st.aD = Math.min(st.aD, st.d - 40); step(STEP, inp); },
  ensure() { ensureChunks(st.d - 90, st.d + 320, st.d); },
  end(reason) { endRun(reason); },
  stop() { SIM = false; MOVERS = true; traffic.on = true; fall = null; if (REPLAY) phase = 'replay'; else toMenu(); },
};

// ---------- start screen: home (title, leaderboard, start gates) over a drone flight; the shop next to your skier ----------
let menuView = 'home', shopTab = 'jacket', shopSel = null, shopBusy = false, pendingShop = null, shopFilter = 'all';
const SLOT_NAMES = { ride: 'Ride', jacket: 'Jacket', pants: 'Pants', helmet: 'Head', skis: 'Skis', trail: 'Trail', poles: 'Poles', goggles: 'Goggles', gloves: 'Gloves', back: 'Back', land: 'Landing', finish: 'Finish', crash: 'Crash', tag: 'Name tag' };
const GEAR_NAMES = { ski: 'Skis', snowboard: 'Board', sled: 'Sled' }; // the skis slot colours whatever you ride
// the tabs: today's deals, the groups of slots from shop.json (gear, clothes, effects), your saved looks
const SHOP_GROUPS = [{ id: 'deals', name: 'Deals' }, ...SHOP.groups.map(g => ({ ...g, slots: g.slots.filter(s => SHOP.slots.includes(s)) })).filter(g => g.slots.length), { id: 'outfits', name: 'Looks' }];
const groupOf = tab => SHOP_GROUPS.find(g => g.id === tab || (g.slots && g.slots.includes(tab)));
const lastSlot = {}; // the slot you looked at last in each group
const owns = item => item.price === 0 || profile.owned.includes(item.id);
// ---------- daily deals: a few items at a discount, the same for everybody (the server picks them) ----------
let deals = null; // {day, endsInMs, deals: [{id, price, was, off}], at, map}
async function loadDeals() {
  try {
    const a = await apiReady; if (!a.deals) return;
    const d = await a.deals(); deals = { ...d, at: performance.now(), map: new Map(d.deals.filter(x => SHOP_ITEMS.has(x.id)).map(x => [x.id, x])) };
  } catch (e) { return; }
  $('shopDeal').hidden = !deals.map.size;
  if (phase === 'menu' && menuView === 'shop') renderShop();
}
const dealsLeft = () => deals ? deals.endsInMs - (performance.now() - deals.at) : 0;
const dealOf = item => deals && dealsLeft() > 0 ? deals.map.get(item.id) : null;
const priceOf = item => { const d = dealOf(item); return d ? d.price : item.price; };
loadDeals();
function showView(v) {
  menuView = v; showSettings(false);
  $('home').hidden = v !== 'home'; $('shopView').hidden = v !== 'shop'; $('menu').classList.toggle('shop', v === 'shop');
  if (v === 'shop') { // the flight stops: your skier stands on the snow right there
    st.x = laneX(0, st.d); skier.visible = true; shopTurn.yaw = 0; shopTurn.zoom = 1; shopTurn.at = -1e9;
    if (!deals || dealsLeft() <= 0) loadDeals();
    renderShop();
  } else { shopSel = null; applyLoadout(profile.loadout); skier.visible = false; } // leaving the shop takes off what you tried on
}
function showSettings(on) { $('settings').hidden = !on; $('gear').setAttribute('aria-expanded', String(on)); }
$('shopBtn').onclick = () => showView('shop');
$('shopBack').onclick = () => showView('home');
$('gear').onclick = () => showSettings($('settings').hidden);
$('soundBtn').onclick = toggleMute;
// butt jiggle (jiggle.js): on unless switched off in the settings, per browser
let jiggleOn = LS.get('dd2:jiggle') !== '0';
const setJiggle = (on, save = true) => { jiggleOn = on; if (save) LS.set('dd2:jiggle', on ? '1' : '0'); $('jiggleBtn').textContent = on ? 'Jiggle on' : 'Jiggle off'; };
setJiggle(jiggleOn, false);
$('jiggleBtn').onclick = () => setJiggle(!jiggleOn);
// a small preview of an item: colour swatch, metal shine, rainbow, or an icon for hats; the ring has the rarity colour
const patternUrls = new Map();
const patternUrl = item => { const k = item.id; if (!patternUrls.has(k)) patternUrls.set(k, patternTex(item.pattern, item.color, item.accent || '#ffffff').image.toDataURL()); return patternUrls.get(k); };
function swatch(item) {
  const el = document.createElement('div'); el.className = 'sw';
  el.style.background = item.pattern ? `center/cover url(${patternUrl(item)})` : item.rainbow ? 'linear-gradient(90deg,#ff3fa4,#f2c21b,#3bb273,#1f5fd0,#8e44ad)'
    : item.metal ? `linear-gradient(135deg,#fff6c8,${item.color} 45%,#8a6a10)`
    : item.accent ? `linear-gradient(90deg,${item.color} 60%,${item.accent} 60%)` : item.color;
  el.style.setProperty('--rc', rarityOf(item).color);
  if (rarityRank(item) >= 3) el.classList.add('legend');
  if (item.icon) el.textContent = item.icon;
  else if (item.ride) el.textContent = { ski: '⛷️', snowboard: '🏂', sled: '🛷' }[item.ride];
  else if (item.style === 'beanie') el.textContent = '🧶'; else if (item.style === 'cap') el.textContent = '🧢';
  else if (item.slot === 'trail') el.textContent = item.sparkle ? '✨' : '❄';
  return el;
}
function priceTag(item) {
  const st = document.createElement('span');
  if (profile.loadout[item.slot] === item.id) { st.className = 'eq'; st.textContent = 'Equipped'; }
  else if (owns(item)) { st.className = 'own'; st.textContent = item.price === 0 ? 'Free' : 'Owned'; }
  else if (item.pass) { st.className = 'own'; st.textContent = 'Season pass'; }
  else {
    st.className = 'pr'; st.innerHTML = '<i class="coin"></i>'; const d = dealOf(item);
    if (d) { const was = document.createElement('s'); was.textContent = fmt(d.was); st.append(was, fmt(d.price)); } else st.append(fmt(item.price));
  }
  return st;
}
function tabButton(label, pressed, onclick) {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.setAttribute('aria-pressed', String(pressed)); b.onclick = onclick; return b;
}
function renderShop() {
  shopFxAt = -1e9; // a new pick: its effect plays right away
  const grp = groupOf(shopTab) || SHOP_GROUPS[1];
  const groups = $('shopGroups'); groups.textContent = '';
  for (const g of SHOP_GROUPS) {
    if (g.id === 'deals' && !(deals && deals.map.size)) continue;
    groups.appendChild(tabButton(g.name, g === grp, () => { shopTab = g.slots ? lastSlot[g.id] || g.slots[0] : g.id; shopSel = null; renderShop(); }));
  }
  const slots = $('shopSlots'); slots.textContent = ''; slots.hidden = !grp.slots || grp.slots.length < 2;
  if (grp.slots) {
    lastSlot[grp.id] = shopTab;
    const rideId = shopTab === 'ride' && shopSel ? shopSel : profile.loadout.ride, rideNow = (SHOP_ITEMS.get(rideId) || {}).ride || 'ski';
    for (const slot of grp.slots) {
      if (slot === 'poles' && rideNow !== 'ski') continue; // poles only with skis
      slots.appendChild(tabButton(slot === 'skis' ? GEAR_NAMES[rideNow] : SLOT_NAMES[slot] || slot, slot === shopTab, () => { shopTab = slot; shopSel = null; renderShop(); }));
    }
  }
  const filt = $('shopFilter'); filt.textContent = ''; filt.hidden = !grp.slots;
  for (const [id, label] of [['all', 'All'], ['owned', 'Owned'], ['buy', 'Can buy']]) filt.appendChild(tabButton(label, shopFilter === id, () => { shopFilter = id; renderShop(); }));
  const grid = $('shopGrid'); grid.textContent = ''; grid.classList.toggle('looks', shopTab === 'outfits');
  if (shopTab === 'outfits') { renderOutfits(grid); applyLoadout(profile.loadout); shopBar(null); return; }
  let list = shopTab === 'deals' ? [...(deals ? deals.map.keys() : [])].map(id => SHOP_ITEMS.get(id))
    : SHOP.items.filter(i => i.slot === shopTab && (!i.pass || owns(i))); // season items: only once you have them
  if (shopFilter === 'owned' && grp.slots) list = list.filter(owns);
  if (shopFilter === 'buy' && grp.slots) list = list.filter(i => !owns(i) && !i.pass && priceOf(i) <= profile.coins);
  for (const item of list) {
    const b = document.createElement('button'); b.className = 'item'; b.setAttribute('aria-pressed', String(item.id === shopSel));
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = item.name;
    const sw = swatch(item), d = dealOf(item);
    if (d) { const t = document.createElement('em'); t.className = 'tag deal'; t.textContent = `−${d.off}%`; sw.appendChild(t); }
    else if (isNew(item, TODAY) && !owns(item)) { const t = document.createElement('em'); t.className = 'tag new'; t.textContent = 'New'; sw.appendChild(t); }
    b.append(sw, nm);
    if (shopTab === 'deals') { const sl = document.createElement('span'); sl.className = 'sl'; sl.textContent = SLOT_NAMES[item.slot]; b.appendChild(sl); }
    b.appendChild(priceTag(item));
    b.onclick = () => { shopSel = item.id; renderShop(); };
    grid.appendChild(b);
  }
  if (!list.length) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = shopFilter === 'owned' ? 'Nothing of yours here yet.' : shopFilter === 'buy' ? 'Nothing you can buy here yet – collect coins on the slope.' : 'Nothing here today.'; grid.appendChild(p); }
  // try on: the preview wears the selected item, everything else as equipped
  const sel = SHOP_ITEMS.get(shopSel);
  applyLoadout(sel ? { ...profile.loadout, [sel.slot]: sel.id } : profile.loadout);
  shopBar(sel);
}
function shopBar(sel) {
  const act = $('shopAction'), name = $('shopName'), msg = $('shopMsg'); act.hidden = shopTab === 'outfits'; name.textContent = '';
  if (shopTab === 'outfits') { name.textContent = 'Your looks'; msg.textContent = 'Save what you wear, put it back on with one tap.'; return; }
  if (!sel) {
    name.textContent = shopTab === 'deals' ? "Today's deals" : 'Pick an item'; act.disabled = true; act.textContent = 'Equip';
    const h = Math.floor(dealsLeft() / 3600000), m = Math.floor(dealsLeft() / 60000) % 60;
    msg.textContent = shopTab === 'deals' ? `New deals in ${h} h ${m} min.` : 'Tap an item to try it on.'; return;
  }
  const r = rarityOf(sel), rl = document.createElement('small'); rl.className = 'rar'; rl.style.color = r.color; rl.textContent = r.name;
  name.append(sel.name, rl);
  const set = sel.set && (SHOP.sets || []).find(x => x.id === sel.set), tried = { ...profile.loadout, [sel.slot]: sel.id };
  const setText = set ? (() => { const all = SHOP.items.filter(i => i.set === set.id), on = all.filter(i => tried[i.slot] === i.id).length; return on === all.length ? ` ${set.name} set complete – you glitter!` : ` ${set.name} set: ${on}/${all.length} – wear all to glitter.`; })() : '';
  const equipped = profile.loadout[sel.slot] === sel.id, price = priceOf(sel), d = dealOf(sel);
  if (equipped) { msg.textContent = 'You are wearing this.' + setText; act.textContent = 'Equipped'; act.disabled = true; }
  else if (owns(sel)) { msg.textContent = (sel.price === 0 ? 'Free for everybody.' : 'You own this.') + setText; act.textContent = 'Equip'; act.disabled = shopBusy; }
  else if (sel.pass) { msg.textContent = 'Only in the season pass.'; act.textContent = 'Season pass'; act.disabled = true; }
  else if (profile.coins >= price) { msg.textContent = (d ? `Deal: ${d.off}% off today. ` : '') + `You have ${fmt(profile.coins)} coins.`; act.textContent = `Buy · ${fmt(price)}`; act.disabled = shopBusy; }
  else { msg.textContent = `${fmt(price - profile.coins)} more coins needed – collect them on the slope.`; act.textContent = `Buy · ${fmt(price)}`; act.disabled = true; }
}
// a purchase or a look belongs to a player: without a name, ask for one first and carry on afterwards
function needName(then) {
  if (profile.name) return false;
  pendingShop = then; pendingMode = null; $('menu').hidden = true; $('namePanel').hidden = false; $('nameInput').value = ''; $('nameInput').focus();
  return true;
}
async function shopAction() {
  const sel = SHOP_ITEMS.get(shopSel); if (!sel || shopBusy) return;
  if (needName(() => { shopSel = sel.id; shopAction(); })) return;
  shopBusy = true; renderShop();
  try {
    const a = await apiReady;
    if (a.kind === 'rest' && !LS.get('dd2:token')) await a.setName(profile.name); // not registered with the server yet
    let p = profile;
    if (!owns(sel)) p = await a.buy(sel.id);
    p = await a.equip({ [sel.slot]: sel.id }); // bought items are worn straight away
    profile = { ...p, name: p.name || profile.name };
    $('shopMsg').textContent = '';
  } catch (e) { shopBusy = false; renderShop(); $('shopMsg').textContent = e.message || 'That did not work, please try again.'; return; }
  shopBusy = false; renderMenu(); renderShop();
}
$('shopAction').onclick = shopAction;
// ---------- saved looks: three outfits in this browser, plus a random look from what you own ----------
const LOOKS = 3;
const savedLooks = () => { try { const a = JSON.parse(LS.get('dd2:looks')); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
const ownedLook = lo => Object.fromEntries(Object.entries(lo || {}).filter(([slot, id]) => { const it = SHOP_ITEMS.get(id); return SHOP.slots.includes(slot) && it && it.slot === slot && owns(it); }));
const sameLook = (a, b) => SHOP.slots.every(s => (a[s] || SHOP.defaults[s]) === (b[s] || SHOP.defaults[s]));
function renderOutfits(grid) {
  const looks = savedLooks();
  for (let k = 0; k < LOOKS; k++) {
    const lo = looks[k], card = document.createElement('div'); card.className = 'look';
    const h = document.createElement('b'); h.textContent = `Look ${k + 1}`; card.appendChild(h);
    const sws = document.createElement('div'); sws.className = 'lsw';
    for (const slot of ['jacket', 'pants', 'helmet', 'skis', 'trail']) { const it = lo && SHOP_ITEMS.get(lo[slot]); const i = document.createElement('i'); i.style.background = it ? it.color : 'transparent'; if (!it) i.className = 'none'; sws.appendChild(i); }
    card.appendChild(sws);
    const on = lo && sameLook(lo, profile.loadout);
    const wear = tabButton(on ? 'Wearing' : 'Wear', false, () => wearLook(lo)); wear.className = 'act ok'; wear.disabled = !lo || on || shopBusy;
    const save = tabButton('Save', false, () => { const a = savedLooks(); a[k] = { ...profile.loadout }; LS.set('dd2:looks', JSON.stringify(a)); renderShop(); }); save.className = 'act'; save.disabled = on;
    card.append(wear, save); grid.appendChild(card);
  }
  const rnd = document.createElement('div'); rnd.className = 'look';
  const h = document.createElement('b'); h.textContent = '🎲 Random'; rnd.appendChild(h);
  const p = document.createElement('p'); p.textContent = 'A new look from the things you own.'; rnd.appendChild(p);
  const go = tabButton('Shuffle', false, () => {
    const lo = {}; for (const slot of SHOP.slots) { const mine = SHOP.items.filter(i => i.slot === slot && owns(i)); if (mine.length) lo[slot] = mine[Math.floor(Math.random() * mine.length)].id; }
    wearLook(lo);
  }); go.className = 'act ok'; go.disabled = shopBusy; rnd.appendChild(go); grid.appendChild(rnd);
}
async function wearLook(lo) {
  if (!lo || shopBusy || needName(() => wearLook(lo))) return;
  shopBusy = true; renderShop();
  try {
    const a = await apiReady;
    if (a.kind === 'rest' && !LS.get('dd2:token')) await a.setName(profile.name);
    const p = await a.equip(ownedLook(lo)); profile = { ...p, name: p.name || profile.name };
    $('shopMsg').textContent = 'Look on.';
  } catch (e) { $('shopMsg').textContent = e.message || 'That did not work, please try again.'; }
  shopBusy = false; renderMenu(); renderShop();
}
// ---------- turning the preview: drag to turn your rider, wheel / pinch to zoom; after a while it sways again ----------
const shopTurn = { yaw: 0, zoom: 1, at: -1e9 };
function shopSway(dt) { // left alone for a few seconds, the rider sways from side to side again
  if (clock - shopTurn.at < 4) return;
  const want = (shopTab === 'back' ? Math.PI : 0) + Math.sin(clock * 0.45) * (shopTab === 'back' ? 0.6 : 1.1); // the back: turned round
  const d = want - shopTurn.yaw; shopTurn.yaw += Math.atan2(Math.sin(d), Math.cos(d)) * Math.min(1, dt * 1.5);
}
// effects in the shop: the one you look at plays every few seconds; the trail streams from the skis; the name tag floats
let shopFxAt = -1e9, shopTag = null, shopTagKey = ''; // the first effect plays right away
function shopPreviewFx(dt) {
  const on = menuView === 'shop', sel = on && shopSel && SHOP_ITEMS.get(shopSel), lo = sel ? { ...profile.loadout, [sel.slot]: sel.id } : profile.loadout;
  const gy = height(st.x, st.d);
  if (on && ['land', 'finish', 'crash'].includes(shopTab) && clock - shopFxAt > 2.6) { shopFxAt = clock; fxBurst(lookOf(lo, shopTab), st.x, gy, -st.d); }
  if (on && shopTab === 'trail' && Math.random() < dt * 40) emit(st.x + (Math.random() - 0.5) * 0.5, gy + 0.15, -st.d + (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 2, 1.5 + Math.random() * 2, 2 + Math.random() * 2, trailColor());
  const showTag = on && shopTab === 'tag';
  if (showTag) {
    const tag = lookOf(lo, 'tag'), key = tag.id + (profile.name || 'You');
    if (key !== shopTagKey) { if (shopTag) { scene.remove(shopTag); shopTag.material.map.dispose(); shopTag.material.dispose(); } shopTag = nameTag(profile.name || 'You', tag); scene.add(shopTag); shopTagKey = key; }
    shopTag.position.set(skier.position.x, skier.position.y + 2, skier.position.z);
  }
  if (shopTag) shopTag.visible = showTag;
}
// the camera comes closer for things on the head and the hands
const SHOP_FOCUS = { helmet: [0.55, 1.15], goggles: [0.5, 1.2], gloves: [0.65, 0.6], back: [0.7, 0.8], tag: [0.8, 0.8] };
{
  const pts = new Map(); let pinch = 0;
  const on = () => phase === 'menu' && menuView === 'shop';
  canvas.addEventListener('pointerdown', e => { if (!on()) return; pts.set(e.pointerId, e.clientX + ',' + e.clientY); pinch = 0; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => {
    if (!on() || !pts.has(e.pointerId)) return;
    const [px, py] = pts.get(e.pointerId).split(',').map(Number); pts.set(e.pointerId, e.clientX + ',' + e.clientY);
    if (pts.size === 1) { shopTurn.yaw += (e.clientX - px) * 0.012; shopTurn.at = clock; return; }
    const [a, b] = [...pts.values()].map(v => v.split(',').map(Number)), dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (pinch) shopTurn.zoom = clamp(shopTurn.zoom * pinch / dist, 0.45, 1.5);
    pinch = dist; shopTurn.at = clock;
  });
  const up = e => { pts.delete(e.pointerId); pinch = 0; };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', e => { if (!on()) return; e.preventDefault(); shopTurn.zoom = clamp(shopTurn.zoom * (e.deltaY > 0 ? 1.1 : 0.9), 0.45, 1.5); shopTurn.at = clock; }, { passive: false });
}
$('tutReplay').onclick = () => { LS.set('dd2:tutorial', ''); $('tutReplay').textContent = 'Tutorial in your next run ✓'; };
// the start screen flies down today's mountain (same theme and map, but without a finish, so it never ends)
let flyD = 0;
function menuWorld() {
  setupWorld(MAP_SEED, false);
  applyPalette(PALETTES[6]); setNight(false); // the start screen always flies at sunrise (the run itself has the light of the day)
  flyD = 40; st.d = flyD; st.x = laneX(0, flyD); skier.visible = menuView === 'shop';
  flySnap = true;
}
let flySnap = true;
const FLY_V = 15; // m/s
function updateFlight(dt) {
  flyD += FLY_V * dt; st.d = flyD; st.x = laneX(0, flyD);
  // a lazy drone: high over the lane, swinging a little from side to side, looking far down the valley
  const cx = laneX(0, flyD - 6) + 5 * Math.sin(clock * 0.21), cd = flyD - 6, ld = flyD + 42, lx = laneX(0, ld) + 3 * Math.sin(clock * 0.17 + 1);
  const k = flySnap ? 1 : 1 - Math.exp(-dt * 1.5); flySnap = false;
  camPos.lerp(tmpV.set(cx, height(cx, cd) + 12 + 2 * Math.sin(clock * 0.29), -cd), k);
  camLook.lerp(tmpV.set(lx, height(lx, ld) + 2, -ld), k);
  camera.position.copy(camPos); camera.lookAt(camLook);
  if (camera.fov !== 58) { camera.fov = 58; camera.updateProjectionMatrix(); }
}
// MOCK DATA: how many people rode today (mocks.js dailyRiders: different every day, sometimes over 1'000), never fewer
// than the real riders on the board. Replace with a server count when there is one.
function ridersToday() {
  return Math.max(dailyRiders(TODAY, periodShare('daily')), (lbReal.daily || []).length);
}
const swiss = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u2019'); // 4'812, the Swiss way
setInterval(() => {
  if (phase !== 'menu') return;
  $('ridersToday').textContent = swiss(ridersToday());
  // mock riders arrive and improve during the day: redraw the board when it changed
  let changed = false;
  for (const m of ['daily', 'endless']) if (lbReal[m]) { const next = withMocks(m, lbReal[m]); if (JSON.stringify(next) !== JSON.stringify(lbCache[m])) { lbCache[m] = next; changed = true; } }
  if (changed) renderBoard();
}, 30000);
function renderMenu() {
  $('dayLabel').textContent = `Mountain #${DAYNUM} · ${world.theme.name}`;
  $('coinTotal').textContent = $('shopCoins').textContent = fmt(profile.coins);
  $('who').textContent = profile.name || 'Not signed in yet';
  $('changeName').hidden = !profile.name;
  $('accountBtn').hidden = !loginOn; $('accountBtn').textContent = profile.email ? 'Account · saved' : 'Save progress / log in';
  const mine = (lbCache.daily || []).find(r => r.me), mineE = (lbCache.endless || []).find(r => r.me);
  $('dailyBest').textContent = mine ? `Your best ${fmtTime(mine.value)}` : 'Same map for all';
  $('dailyBtn').title = world.theme.desc;
  $('endlessBest').textContent = mineE ? `Week best ${fmt(mineE.value)}` : 'New map each run';
  $('ridersToday').textContent = swiss(ridersToday());
  $('backendNote').textContent = !api ? 'Connecting …' : api.outdated ? 'New version available – reload the page' : api.kind === 'rest' ? 'Leaderboard live' : 'Offline: only your own results';
  renderBoard();
}
function toMenu() {
  settleRun();
  phase = 'menu'; $('over').hidden = true; $('hud').hidden = true; $('menu').hidden = false; $('namePanel').hidden = true;
  delete document.body.dataset.mode;
  menuWorld(); trail.length = 0; rebuildTrail(); showView('home'); renderMenu(); refreshBoards(); loadProfile(); // coins may have changed
}

$('dailyBtn').onclick = () => requestStart('daily');
$('endlessBtn').onclick = () => requestStart('endless');
$('again').onclick = () => (roomRun ? backToRoom() : startRun(mode));
$('rematch').onclick = () => { if (link) link.start(); };
initAds();
$('menuBtn').onclick = () => (roomRun ? backToRoom() : toMenu());
$('mute').onclick = toggleMute;
$('tabDaily').onclick = () => { lbTab = 'daily'; renderBoard(); };
$('tabEndless').onclick = () => { lbTab = 'endless'; renderBoard(); };
$('tabRooms').onclick = () => { lbTab = 'rooms'; renderBoard(); };
$('scopeAll').onclick = () => { lbScope = 'all'; renderBoard(); };
$('scopeFriends').onclick = () => { lbScope = 'friends'; renderBoard(); };
$('friendsBtn').onclick = openFriends;
$('questBtn').onclick = openQuests;
$('questBack').onclick = closeQuests;
$('seasonBtn').onclick = openSeason;
$('seasonBack').onclick = closeSeason;
$('seasonClaim').onclick = () => seasonDo(() => api.claimSeason(), 'Claimed! The coins are in, new outfits wait in the shop.');
$('seasonBuy').onclick = () => payFor('pass');
$('friendsBack').onclick = () => (card ? closeFriendCard() : closeFriends()); // from a card: back to the list
$('myStats').onclick = () => { const id = LS.get('dd2:pid'); if (id) openFriendCard({ playerId: id, name: profile.name || 'You' }); };
// ---------- page addresses: outski.ch/shop, /season, /quests, /badges, /friends, /room, /account, /settings ----------
// Opening a page puts its address in the bar (the browser's back button closes it again); opening such an address opens
// the page. The address follows whatever is open (watched on the panels' hidden attribute), so every way in and out
// counts. Not in the CrazyGames upload (the game runs in their frame there). Invites stay outski.ch/?room=CODE.
const PAGES = ['shop', 'season', 'quests', 'badges', 'friends', 'room', 'account', 'settings'];
const ROUTES = MONEY && !/[?&]replay=1(&|$)/.test(location.search); // the video pipeline's replays: no pages
function pageOpen() { // the page on screen now ('' = the start screen, or riding)
  const on = id => !$(id).hidden;
  if (on('roomPanel')) return 'room';
  if (on('seasonPanel')) return 'season';
  if (on('questPanel')) return 'quests';
  if (on('accountPanel')) return 'account';
  if (on('friendsPanel')) return card && card.id === LS.get('dd2:pid') && on('friendCardBox') ? 'badges' : 'friends';
  if (phase === 'menu' && on('shopView')) return 'shop';
  if (on('settings')) return 'settings';
  return '';
}
const pageInUrl = () => { const p = location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase(); return PAGES.includes(p) ? p : ''; };
const pageUrl = p => '/' + p + location.search + location.hash;
function closePages() { // back to the start screen, the way each page's own back button does it
  if (!$('roomPanel').hidden) $('roomBack').click();
  if (!$('seasonPanel').hidden) closeSeason();
  if (!$('questPanel').hidden) closeQuests();
  if (!$('accountPanel').hidden) closeAccount();
  if (!$('friendsPanel').hidden) closeFriends();
  if (menuView === 'shop') showView('home');
  showSettings(false);
}
async function openPage(p) {
  if (p !== 'room') closePages(); // the room: leaving it is a step of its own (roomBack)
  if (phase !== 'menu') return;
  if (p === 'shop') showView('shop');
  else if (p === 'season') openSeason();
  else if (p === 'quests') openQuests();
  else if (p === 'friends') openFriends();
  else if (p === 'badges') { openFriends(); $('myStats').click(); }
  else if (p === 'room') { if ($('roomPanel').hidden) { closePages(); openRoom(); } }
  else if (p === 'settings') showSettings(true);
  else if (p === 'account') { await loginReady; if (loginOn) openAccount(); else history.replaceState(history.state, '', pageUrl('')); }
}
if (ROUTES) {
  let pushed = false; // the address of an open page was pushed by us: closing it goes back one step
  const sync = () => {
    const now = pageOpen(), url = pageInUrl();
    if (now === url) return;
    if (!now) { if (pushed) { pushed = false; history.back(); } else history.replaceState(null, '', pageUrl('')); }
    else if (!url) { history.pushState({ dd: now }, '', pageUrl(now)); pushed = true; }
    else history.replaceState({ dd: now }, '', pageUrl(now)); // from one page straight to another
  };
  new MutationObserver(sync).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  addEventListener('popstate', () => {
    pushed = !!(history.state && history.state.dd);
    const want = pageInUrl();
    if (pageOpen() === want) return;
    if (want) openPage(want); else closePages();
  });
  const first = pageInUrl();
  if (first) apiReady.then(() => openPage(first));
}
$('copyCode').onclick = async () => {
  const code = friendsData && friendsData.code; if (!code) return;
  try { await navigator.clipboard.writeText(code); friendsMsg(`Copied ${code} – send it to your friends.`); } catch (e) { friendsMsg(`Your code: ${code}`); }
};
$('addFriendForm').onsubmit = e => {
  e.preventDefault();
  const code = $('friendCodeInput').value.trim(); if (!code || !api || api.kind !== 'rest') return;
  const before = new Set(((friendsData && friendsData.friends) || []).map(f => f.playerId));
  friendDo(async () => { const d = await api.addFriend(code); friendCodeBox.clear();
    const added = d.friends.find(f => !before.has(f.playerId)); friendsMsg(added ? `You and ${added.name} are friends now.` : 'Request sent – they have to accept it.'); return d; }, null);
};
$('changeName').onclick = () => { pendingMode = null; showSettings(false); $('menu').hidden = true; $('namePanel').hidden = false; $('nameInput').value = profile.name; $('nameInput').focus(); };
$('nameForm').onsubmit = async e => {
  e.preventDefault();
  const n = $('nameInput').value.trim().replace(/[^\p{L}\p{N} _.\-]/gu, '').slice(0, 16);
  if (n.length < 2) { $('nameErr').textContent = 'At least 2 characters (letters, numbers, spaces).'; $('nameErr').hidden = false; return; }
  $('nameErr').hidden = true;
  try { await (await apiReady).setName(n); refreshBoards(); } catch (e) {
    if (e.status === 400) { $('nameErr').textContent = e.message; $('nameErr').hidden = false; return; }
  }
  profile.name = n; LS.set('dd2:name', n);
  if (pendingFriends) { pendingFriends = false; $('namePanel').hidden = true; openFriends(); return; } // came from the friends panel
  if (pendingRoom) { const c = pendingRoom; pendingRoom = null; $('namePanel').hidden = true; openRoom(c); return; } // came from a room
  if (pendingMode) startRun(pendingMode); else { $('namePanel').hidden = true; $('menu').hidden = false; renderMenu(); if (pendingShop) { const f = pendingShop; pendingShop = null; f(); } }
};
$('nameCancel').onclick = () => { pendingShop = null; pendingFriends = false; pendingRoom = null; $('namePanel').hidden = true; $('menu').hidden = false; };
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('shareText').textContent); $('copy').textContent = 'Copied ✓'; }
  catch (e) { $('copy').textContent = 'Select and copy the text below'; }
};
if ('ontouchstart' in window) $('controls').textContent = 'Hold left/right = steer · swipe up = hop · hold both sides + swipe up = ride backwards for points (steering reversed) · after a jump or off a hill: steer = spin (180 = land backwards), hold both sides = frontflip, keep holding the swipe = backflip, swipe + one side = air roll';

// ---------- tutorial: the first run ever ----------
// At the important places the game goes into slow motion and shows what you can do there; it waits until one of the
// keys shown is pressed (or the screen is touched). Once per device (Profile > Replay tutorial). Off in the debug view
// unless a test switches it on.
const TOUCH = 'ontouchstart' in window, TUT_SLOWMO = 0.15;
const TK = { L: ['ArrowLeft', 'KeyA'], R: ['ArrowRight', 'KeyD'], U: ['ArrowUp', 'KeyW'], D: ['ArrowDown', 'KeyS', 'ShiftLeft', 'ShiftRight'], J: ['Space', 'ArrowUp', 'KeyW'] };
const TUT_STEPS = {
  start: { title: 'Steer', text: TOUCH ? 'Hold the left or right side to steer. The direction stays where you leave it.' : '← → steer. The direction stays where you leave it.', keys: [...TK.L, ...TK.R] },
  tree: { title: 'Trees ahead', text: TOUCH ? 'Swipe up to hop over trees and logs – or steer around them. Every hit is fatal! Snowy rocks you can ride over.' : 'Space = hop over trees and logs – or steer around them. Every hit is fatal! Snowy rocks you can ride over.', keys: [...TK.J, ...TK.L, ...TK.R] },
  jump: { title: 'Trick time!', text: TOUCH ? 'Steer = spin · hold both sides = frontflip · keep the swipe = backflip. Land straight!' : '← → spin · ↓ frontflip · ↑ backflip · ↑ + ← → air roll. Land straight – or a 180 to ride backwards!', keys: [...TK.L, ...TK.R, ...TK.U, ...TK.D] },
  roof: { title: 'Rideable roof', text: 'Snowy roofs that start at snow level can be ridden – the ridge throws you into the air. Walls are deadly.', keys: [...TK.L, ...TK.R, ...TK.J] },
  crevasse: { title: 'Crevasse!', text: TOUCH ? 'Falling in is fatal: steer around it or swipe up to hop across.' : 'Falling in is fatal: steer around it with ← → or hop across with Space.', keys: [...TK.L, ...TK.R, ...TK.J] },
};
const tut = { on: false, cur: null, seen: new Set(), force: false };
function tutorialStart() {
  tut.on = (tut.force || !(__DEBUG__ && location.hash === '#debug')) && !LS.get('dd2:tutorial');
  tut.cur = null; tut.seen = new Set(); $('tut').hidden = true;
}
function tutShow(id) {
  if (!tut.on || tut.cur || tut.seen.has(id)) return;
  tut.seen.add(id); tut.cur = id;
  $('tutTitle').textContent = TUT_STEPS[id].title; $('tutText').textContent = TUT_STEPS[id].text;
  $('tutHint').textContent = TOUCH ? 'Touch the screen to continue' : 'Press one of these keys to continue';
  $('tut').hidden = false;
}
function tutDone() {
  tut.cur = null; $('tut').hidden = true;
  if (tut.seen.size === Object.keys(TUT_STEPS).length) tutFinish();
}
function tutFinish() { if (tut.on) LS.set('dd2:tutorial', 'done'); tut.on = false; tut.cur = null; $('tut').hidden = true; }
const tutKey = code => { if (tut.cur && TUT_STEPS[tut.cur].keys.includes(code)) tutDone(); };
// look ahead for the places worth explaining
function tutWatch() {
  if (!tut.on || tut.cur || phase !== 'play') return;
  if (st.air) { if (st.rampAir && st.airT > 0.05) tutShow('jump'); return; }
  for (const c of nearChunks()) {
    for (const v of c.crevs) if (v.d - st.d > 8 && v.d - st.d < 30 && Math.abs(v.x - st.x) < v.len / 2 + 4) return tutShow('crevasse');
    for (const h of c.huts) if (h.ride && h.d - st.d > 10 && h.d - st.d < 28 && Math.abs(h.x - st.x) < 8) return tutShow('roof');
    for (const o of c.obs) if (o.kind === 'tree' && o.d - st.d > 6 && o.d - st.d < 16 && Math.abs(o.x - st.x) < 2.5) return tutShow('tree');
  }
}

// ---------- automatic quality ----------
// If a run plays below 45 fps for 3 seconds in a row, step down one level: lower resolution, smaller shadow map,
// no shadows. The level is remembered on this device. Off in the debug view so tests and screenshots stay comparable.
const QUALITY = [{ pr: 2, shadow: 2048 }, { pr: 1.5, shadow: 1024 }, { pr: 1, shadow: 1024 }, { pr: 1, shadow: 0 }];
const AUTO_QUALITY = !(__DEBUG__ && location.hash === '#debug');
let quality = clamp(Math.floor(+LS.get('dd2:quality') || 0), 0, QUALITY.length - 1), fpsT = 0, fpsN = 0, slowFor = 0;
function applyQuality(q) {
  quality = q; LS.set('dd2:quality', String(q));
  const Q = QUALITY[q];
  renderer.setPixelRatio(Math.min(devicePixelRatio, Q.pr));
  sun.castShadow = Q.shadow > 0;
  if (Q.shadow && sun.shadow.mapSize.x !== Q.shadow) { sun.shadow.mapSize.set(Q.shadow, Q.shadow); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
}
applyQuality(quality);
function watchFps(dt) {
  if (!AUTO_QUALITY || phase !== 'play' || quality >= QUALITY.length - 1) { slowFor = 0; fpsT = fpsN = 0; return; }
  fpsT += dt; fpsN++;
  if (fpsT < 1) return;
  const fps = fpsN / fpsT; fpsT = fpsN = 0;
  slowFor = fps < 45 ? slowFor + 1 : 0;
  if (slowFor >= 3) { applyQuality(quality + 1); slowFor = 0; }
}
// ?stats in the URL (or the debug view): fps, draw calls, triangles and quality level, e.g. to check a phone
const statsEl = /[?&]stats/.test(location.search) || (__DEBUG__ && location.hash === '#debug') ? document.body.appendChild(document.createElement('div')) : null;
if (statsEl) statsEl.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:9;font:12px ui-monospace,monospace;background:rgba(0,0,0,.55);color:#fff;padding:4px 7px;border-radius:6px;pointer-events:none';
let statsT = 0, statsN = 0;
function updateStats(dt) {
  if (!statsEl) return;
  statsT += dt; statsN++;
  if (statsT < 0.5) return;
  const r = renderer.info.render;
  statsEl.textContent = `${Math.round(statsN / statsT)} fps · ${r.calls} draws · ${Math.round(r.triangles / 1000)}k tris · quality ${quality}`;
  statsT = statsN = 0;
}

// ---------- frame loop ----------
let last = performance.now();
const tmpV = new THREE.Vector3();
function frame(nowT) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (nowT - last) / 1000); last = nowT; clock += dt;
  watchFps(dt); updateStats(dt);

  if ((phase === 'play' || (phase === 'over' && overReason === 'finish')) && !(paused && !roomRun)) {
    tutWatch();
    acc += dt * (tut.cur ? TUT_SLOWMO : 1); let n = 0; // tutorial: slow motion until a key is pressed
    while (acc >= STEP && n < 6 && (phase === 'play' || st.finished)) { lastIn = phase === 'play' ? readInput() : { steer: 0, jump: false, flip: 0 }; step(STEP, lastIn); acc -= STEP; n++; }
    if (n >= 6) acc = 0;
  }
  updateChunkAnims(clock, st ? st.t : 0);
  roomFrame();
  if (phase === 'over') {
    overT += dt;
    if (overReason !== 'finish') st.aD += st.aV * dt * (fall ? fall.ts : 1);
    const ready = overReason === 'finish' ? (st.v < 0.5 && overT > 0.6) || overT > 3 // finish: once you have stopped
      : overT > 1.5; // crash: after 1.5 s, the fall keeps playing behind the result
    if (ready && $('over').hidden && !adPlaying && !spec) { $('over').hidden = false; overShownT = overT; }
  }
  // a little behind you; ahead only as far as the fog lets you see
  const watched = spec && others.get(spec.id), fd = watched && watched.d != null ? watched.d : st.d; // watching: around that rider
  if (phase !== 'menu') ensureChunks(fd - 90, fd + Math.min(320, pal.ff + 40), fd);
  else { if (menuView === 'home') updateFlight(dt); ensureChunks(st.d - 40, st.d + Math.min(320, pal.ff + 40), st.d); }

  // skier visuals
  const gy = height(st.x, st.d);
  const pivot = st.air ? 0.9 : 0; // in the air the skier turns around the body centre, not the feet
  skier.position.set(st.x, gy + st.yOff + pivot, -st.d);
  if (night) { const hd = st.md; /* the headlamp lights the way you ride, also backwards */ headlamp.position.set(st.x, gy + st.yOff + 2.2, -st.d); headlamp.target.position.set(st.x + Math.sin(hd) * 18, height(st.x, st.d + 18) + 0.5, -(st.d + Math.cos(hd) * 18)); }
  if (phase === 'play') body.position.y = -pivot;
  if (lensRainbow) LOOK.goggle.color.setHSL((clock * 0.15) % 1, 0.9, 0.55);
  if (phase === 'menu') shopPreviewFx(dt); else if (shopTag) shopTag.visible = false;
  if (phase === 'menu' && menuView === 'shop' && trailLook.glitter && Math.random() < dt * 10) emit(st.x + (Math.random() - 0.5) * 0.8, height(st.x, st.d) + 0.4 + Math.random() * 1.3, -st.d + (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.5, 0.5 + Math.random() * 0.6, (Math.random() - 0.5) * 0.5, trailLook.glitter);
  if (phase === 'menu') { skier.position.y += 0.12; shopSway(dt); skier.rotation.set(0, shopTurn.yaw, 0); body.rotation.set(0, 0, 0); body.position.y = 0; body.scale.y = 1; }
  if (phase === 'over' && overReason !== 'finish' && st.aD > st.d + 2) skier.visible = false;
  updateGhost();
  if (fall && phase === 'over' && !fall.done) updateFall(dt);
  if (phase === 'play' || st.finished) {
    const tgtLean = st.stun > 0 || st.air ? 0 : -st.sv * 0.4 * Math.min(1, st.v / 12);
    lean = lerp(lean, tgtLean * Math.cos(st.swY), 1 - Math.exp(-dt * 10)); // backwards the body is turned, so it leans the other way
    tuckAmt = lerp(tuckAmt, st.air ? 1 : 0, 1 - Math.exp(-dt * 10)); // crouch in the air
    skier.rotation.set((st.air ? -Math.atan(slopeAt(st.d)) * 0.5 : -Math.atan(st.drop)) * Math.cos(st.swY) - (st.air ? st.flip : 0), -(st.th + st.spin) + st.swY, st.air ? -(st.roll || 0) : 0, 'YXZ');
    const wob = phase === 'play' && st.wob > 0.2 ? Math.sin(clock * 28) * 0.14 * st.wob : 0; // moguls
    body.rotation.set(-tuckAmt * 0.35 + (st.stun > 0 ? Math.sin(st.stun * 18) * 0.4 : 0) + wob, 0, lean + wob * 0.6);
    if (wob) shake = Math.max(shake, 0.1 * st.wob);
    body.scale.y = 1 - tuckAmt * 0.25;
    if ((phase === 'play' || st.finished) && st.v > (st.finished ? 1 : 6) && st.stun <= 0) {
      if (st.air || st.yOff > 0.3) { const l = trail[trail.length - 1]; if (l) l.w = 0; } // no ski tracks in the air or on roofs
      else {
        const l = trail[trail.length - 1];
        if (!l || Math.hypot(l.x - st.x, l.d - st.d) > 0.6) {
          trail.push({ x: st.x, d: st.d, w: st.landed ? 0 : 1 }); st.landed = false;
          if (trail.length > TN) trail.shift();
          rebuildTrail();
        }
        const rate = (Math.abs(st.sv) * st.v * 1.6 + st.v * 0.25) * dt * (world.theme.speed < 1 ? 2.5 : 1), cnt = Math.floor(rate + Math.random());
        const rx = Math.cos(st.th), rz = Math.sin(st.th);
        for (let k = 0; k < cnt; k++) {
          const side = -st.sv * (3 + Math.random() * 3);
          emit(st.x + (Math.random() - 0.5) * 0.4, gy + 0.1 + st.yOff, -st.d + 0.6, rx * side + (Math.random() - 0.5), 1.5 + Math.random() * 2.5, -rz * side + st.v * 0.35, trailColor());
        }
        // gold sparkle trail: a few sparks fly up behind you
        if (trailLook.sparkle && Math.random() < st.v * dt * 0.6) emit(st.x + (Math.random() - 0.5) * 0.6, gy + 0.3 + st.yOff, -st.d + 0.8, (Math.random() - 0.5) * 1.5, 3 + Math.random() * 2, st.v * 0.2, trailColor());
        if (trailLook.glitter && Math.random() < dt * 14) emit(st.x + (Math.random() - 0.5) * 0.7, gy + 0.5 + Math.random() * 1.1 + st.yOff, -st.d + 0.3, (Math.random() - 0.5) * 0.8, 0.6 + Math.random(), st.v * 0.5, trailLook.glitter); // a whole set on: glitter
      }
    }
  }
  const pdt = fall && phase === 'over' ? dt * fall.ts : dt; // snow puffs slow down with the fall
  for (let k = 0; k < SPN; k++) {
    const p = sp[k];
    if (p.life > 0) { p.life -= pdt; p.vy -= 9 * pdt; p.x += p.vx * pdt; p.y += p.vy * pdt; p.z += p.vz * pdt; spPos[k * 3] = p.x; spPos[k * 3 + 1] = p.y; spPos[k * 3 + 2] = p.z; }
    else spPos[k * 3 + 1] = -1e4;
  }
  spGeo.attributes.position.needsUpdate = true;
  updateFx(pdt);
  for (const c of chunks.values()) {
    for (const an of c.animals) {
      an.mesh.position.set(an.x, height(an.x, an.d), -an.d);
      if (an.kind === 'skier' && an.trig) an.mesh.rotation.set(-Math.atan(slopeAt(an.d)), -(an.heading || 0), Math.sin(an.w * (st.t - an.t0) + an.ph) * 0.25, 'YXZ');
      const moving = an.trig && Math.abs(an.x) < EDGE - 1;
      an.legs.forEach((lg, j) => { lg.rotation.z = moving ? Math.sin(clock * 12 + j * Math.PI * (j % 3 ? 1 : 0.5)) * 0.6 : 0; });
    }
  }

  // butt jiggle: after all figures have their pose for this frame (skier, ghost, race-room riders)
  stepJiggle(skier, dt, jiggleOn && skier.visible);
  stepJiggle(ghost, dt, jiggleOn && ghost.visible);
  for (const o of others.values()) stepJiggle(o.g, dt, jiggleOn && o.g.visible);

  const gap = st.d - st.aD;
  updateAvalanche(dt, phase === 'play' ? gap : 99);
  const prox = phase === 'play' || (phase === 'over' && overReason === 'lawine') ? clamp(1 - gap / 60, 0, 1) : 0;

  // camera
  if (phase === 'play' || phase === 'over') {
    const tp = tpTarget();
    if (phase === 'play' || st.finished) { camPos.lerp(tp.pos, 1 - Math.exp(-dt * 8)); camLook.lerp(tp.look, 1 - Math.exp(-dt * 10)); }
    else if (fall && !fall.into) { // slow-motion crash: from the side, a bit behind
      const by = height(fall.x, fall.d) + fall.y + 0.8, cx = fall.x + fall.side * 3, cd = fall.d - 6.5; // behind, towards the middle of the slope
      camPos.lerp(tmpV.set(cx, Math.max(by + 2.2, height(cx, cd) + 1.5), -cd), 1 - Math.exp(-dt * 3));
      camLook.lerp(tmpV.set(fall.x, by, -fall.d), 1 - Math.exp(-dt * 6));
    } else if (fall) camLook.lerp(tmpV.set(fall.x, height(fall.x, fall.d) + fall.y, -fall.d), 1 - Math.exp(-dt * 4)); // look down into the crevasse
    camera.position.copy(camPos); camera.lookAt(camLook);
    // boost look: eases in quickly and fades out slowly (wider view, speed lines)
    boostVis = lerp(boostVis, phase === 'play' && st.boost > 0 ? Math.min(1, st.boost / 0.5) : 0, 1 - Math.exp(-dt * (st.boost > 0 ? 5 : 1.6)));
    const fov = 60 + clamp(st.v / 35, 0, 1) * 16 + boostVis * 7;
    if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = lerp(camera.fov, fov, 1 - Math.exp(-dt * 4)); camera.updateProjectionMatrix(); }
  } else if (phase === 'menu' && menuView === 'shop') {
    // preview: the camera stands downhill of your skier, a little above them, looking down on them; the menu panel covers
    // the right side (bottom on phones), so the camera looks a bit beside / below the skier to keep them in the free part
    const wide = innerWidth > 700, h0 = height(st.x, st.d);
    // zoom (wheel / pinch, closer for things on the head): the camera moves along its line towards the look point, which
    // rises to the head; the sideways shift shrinks with it so the rider stays in the free part of the screen
    const [fz, lift] = SHOP_FOCUS[shopTab] || [1, 0], z = shopTurn.zoom * fz, ly = h0 + (wide ? 0.55 : 0.5) + lift * (1 - Math.min(1, z));
    const lx = st.x - (wide ? 2.1 : 0) * z, lz = -st.d;
    // (looking uphill, world -x is on the right of the screen: shifting the view to -x moves the skier to the left)
    camPos.lerp(tmpV.set(lx + (wide ? 0.7 : 0) * z, ly + (wide ? 0.95 : 1.9) * z, lz - (wide ? 6.4 : 9.6) * z), 1 - Math.exp(-dt * 4)); // above the skier's head (the snow there is ~1.7 m lower)
    camLook.lerp(tmpV.set(lx, ly, lz), 1 - Math.exp(-dt * 4));
    camera.position.copy(camPos); camera.lookAt(camLook);
    if (camera.fov !== 50) { camera.fov = 50; camera.updateProjectionMatrix(); }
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
  peaks.position.set(camera.position.x, camera.position.y - 45, camera.position.z); // distant peaks stay on the horizon

  // HUD: only what changed is written (every write makes the browser restyle the page)
  const dustO = phase === 'over' && overReason === 'lawine' ? clamp(overT * 1.2, 0, 1) : Math.pow(prox, 1.5) * 0.85;
  hudStyle('dust', 'opacity', dustO.toFixed(2));
  hudStyle('speedlines', 'opacity', phase === 'play' ? (boostVis * 0.8).toFixed(2) : '0');
  if (phase === 'play') {
    if (mode === 'daily') {
      hudText('mainNum', fmtTime(st.t * 1000));
      hudStyle('progFill', 'width', (clamp(st.d / FIN, 0, 1) * 100).toFixed(1) + '%');
      hudText('progLabel', `${fmt(Math.max(0, st.d))} / ${fmt(FIN)} m`);
      const gd = phase === 'play' ? ghostDelta() : null, ge = $('ghostDelta');
      if (ge.hidden !== (gd === null)) ge.hidden = gd === null;
      if (gd !== null) { hudText('ghostDelta', `Ghost ${gd < 0 ? '−' : '+'}${Math.abs(gd).toFixed(2)} s`); const cl = gd < 0 ? 'ahead' : 'behind'; if (ge.className !== cl) ge.className = cl; }
    } else {
      hudText('mainNum', fmt(Math.floor(st.maxD) + st.bonus));
      hudText('mult', st.mult > 1 ? `×${st.mult}` : '');
      hudText('progLabel', `${fmt(st.maxD)} m`);
    }
    hudText('coins', String(st.coins)); if (phase === 'play') liveTick();
    // speedometer: the arc and the needle count up to TACHO_MAX, red above 90 km/h
    const kmh = st.v * 3.6, f = clamp(kmh / TACHO_MAX, 0, 1);
    hudText('speed', String(Math.round(kmh)));
    hudStyle('tachoFill', 'strokeDasharray', `${(f * 100).toFixed(1)} 100`);
    hudStyle('tachoNeedle', 'transform', `rotate(${(-135 + f * 270).toFixed(1)}deg)`);
    const fast = kmh > 90; if (hudLast.tachoFast !== fast) { hudLast.tachoFast = fast; $('tacho').classList.toggle('fast', fast); }
  }
  setGain(AU.rumble, phase === 'menu' ? 0 : 0.05 + prox * 0.7);
  setGain(AU.wind, phase === 'play' ? clamp(st.v / 35, 0, 1) * 0.12 : 0.02);
  if (spec) spectateCamera(dt);
  renderer.render(scene, camera);
}

// HUD writes that skip unchanged values (the elements are only written here)
const hudLast = {};
function hudText(id, v) { if (hudLast[id] !== v) { hudLast[id] = v; $(id).textContent = v; } }
function hudStyle(id, prop, v) { const k = id + '.' + prop; if (hudLast[k] !== v) { hudLast[k] = v; $(id).style[prop] = v; } }
// speedometer scale: ticks every 20 km/h on a 270° arc
const TACHO_MAX = 120;
for (let k = 0; k <= TACHO_MAX; k += 20) {
  const a = (135 + (k / TACHO_MAX) * 270) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const t = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  t.setAttribute('class', 'tick');
  for (const [n, v] of [['x1', 60 + c * 38], ['y1', 60 + s * 38], ['x2', 60 + c * 43], ['y2', 60 + s * 43]]) t.setAttribute(n, v.toFixed(1));
  $('tachoTicks').appendChild(t);
}
// ---------- replay / render mode for the videos (replay.js): ?replay=1, no game loop, the pipeline steps the frames ----------
const REPLAY = /[?&]replay=1(&|$)/.test(location.search);
const replayEnv = {
  scene, camera, renderer, skier, LOOK, emit,
  get st() { return st; },
  // nothing that stands (trees, rocks, houses …) within r metres of (x, d): a camera can go there
  clearAt(x, d, r) {
    const ci = Math.floor(d / L);
    for (let i = ci - 1; i <= ci + 1; i++) { const c = chunks.get(i); if (c) for (const o of c.obs) if (Math.hypot(o.x - x, o.d - d) < r + (o.rad || 1)) return false; }
    return true;
  },
  simulateRider: o => simulateRider(simEngine, o),
  simulateCrash: o => simulateCrash(simEngine, o),
  botEndlessSeed,
  dailySeed,
  // the multiplayer videos: riders in shop outfits, like the others in a race room
  shop: SHOP,
  makeRiderModel: look => makeRiderModel(look),
  // the terrain around distance d now (frame() loads it too, but cameras look for trees before the frame)
  ensure(d) { ensureChunks(d - 90, d + Math.min(320, pal.ff + 40), d); },
  // a map with its theme (light, weather, night), nobody on it: the replay places the riders itself
  world(seed, finite) {
    traffic.on = false; // the bots rode without cars and animals: none in the video either
    setupWorld(seed, finite); phase = 'replay'; fall = null; clock = 0; avaX = 0; shake = 0;
    for (const q of dust) q.life = 0;
    skier.visible = false; ghost.visible = false; trail.length = 0; rebuildTrail();
    for (const p of sp) p.life = 0;
    spIdx = 0; spPos.fill(-1e4); spCol.fill(1);
  },
  // everything around the riders for one frame: terrain near the camera's subject, avalanche, snow, light, then render
  frame(dt, fx, fd, runT, rider = true, views = null) {
    clock += dt;
    ensureChunks(fd - 90, fd + Math.min(320, pal.ff + 40), fd);
    for (const c of chunks.values()) for (const an of c.animals) an.mesh.visible = false;
    updateChunkAnims(clock, runT);
    st.x = fx; st.d = fd; // the avalanche follows the camera's subject sideways
    updateAvalanche(dt, 99);
    for (let k = 0; k < SPN; k++) {
      const q = sp[k];
      if (q.life > 0) { q.life -= dt; q.vy -= 9 * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt; spPos[k * 3] = q.x; spPos[k * 3 + 1] = q.y; spPos[k * 3 + 2] = q.z; }
      else spPos[k * 3 + 1] = -1e4;
    }
    spGeo.attributes.position.needsUpdate = true;
    const gy = height(fx, fd);
    headlamp.intensity = night && rider ? 90 : 0; // the headlamp of the rider the camera follows (none in drone shots)
    if (night) { headlamp.position.set(fx, gy + 2.2, -fd); headlamp.target.position.set(fx, height(fx, fd + 18) + 0.5, -(fd + 18)); }
    sun.position.set(fx + pal.sp[0], gy + pal.sp[1], -fd + pal.sp[2]); sun.target.position.set(fx, gy, -fd - 10);
    if (snowfall.visible) {
      for (let k = 0; k < SFN; k++) { let y = sfPos[k * 3 + 1] - dt * 3; if (y < -30) y += 60; sfPos[k * 3 + 1] = y; sfPos[k * 3] += Math.sin(clock + k) * dt * 0.6; }
      snowfall.position.copy(camera.position); sfGeo.attributes.position.needsUpdate = true;
    }
    peaks.position.set(camera.position.x, camera.position.y - 45, camera.position.z);
    if (!views) { renderer.render(scene, camera); return; }
    // split screen: each view is {camera, y, h} (fractions of the height from the top), drawn into its strip
    const W = renderer.domElement.width / renderer.getPixelRatio(), H = renderer.domElement.height / renderer.getPixelRatio();
    renderer.setScissorTest(true);
    for (const v of views) {
      const y = Math.round(H * (1 - v.y - v.h)), h = Math.round(H * v.h);
      renderer.setViewport(0, y, W, h); renderer.setScissor(0, y, W, h);
      if (Math.abs(v.camera.aspect - W / h) > 1e-4) { v.camera.aspect = W / h; v.camera.updateProjectionMatrix(); }
      if (v.before) v.before(); // e.g. hide the rider whose helmet camera this view is
      // the backdrop and the snowfall go round each view's camera
      peaks.position.set(v.camera.position.x, v.camera.position.y - 45, v.camera.position.z);
      if (snowfall.visible) snowfall.position.copy(v.camera.position);
      renderer.render(scene, v.camera);
    }
    renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H);
  },
};

// ---------- shaders ahead of time ----------
// Each new kind of object needs its shader compiled the first time it is drawn: in the middle of a run that froze the
// game for 50–300 ms (much longer on phones), at the start (avalanche) and wherever something new came into view. So
// while the start screen is up, today's course (with the finish) is built once, one chunk at a time, and compiled; hidden
// things (avalanche, ghost, snowfall, skier) are shown just for the compile. compileAsync compiles in the background
// where the browser can (KHR_parallel_shader_compile). The run itself then finds every shader ready.
function compileAll(draw = false) {
  const hidden = [];
  scene.traverse(o => { if (!o.visible && !o.isLight) { hidden.push(o); o.visible = true; } }); // lights stay as they are: they are part of every shader
  renderer.compileAsync(scene, camera).catch(() => {});
  // compile skips the shadow pass: one real frame does those too (the frame loop draws over it before it is shown)
  if (draw) renderer.render(scene, camera);
  for (const o of hidden) o.visible = false;
}
function warmShaders(done) {
  const warm = makeWorld(MAP_SEED, true), todo = [];
  for (let i = -2; i <= Math.ceil(FIN / L) + 1; i++) todo.push(i);
  compileAll(); warmCrevasse(compileAll);
  const next = () => {
    if (!todo.length) { compileAll(true); return done && done(); }
    const keep = world; setWorld(warm); warmChunk(todo.shift(), compileAll); setWorld(keep);
    setTimeout(next, 16); // one chunk per task, so the start screen keeps running smoothly
  };
  next();
}

menuWorld();
if (!REPLAY && !(__DEBUG__ && location.hash === '#debug')) setTimeout(warmShaders, 600); // tests start it themselves (__dd.warm)
applyLoadout(profile.loadout);
renderMenu();
if (REPLAY) { applyQuality(0); renderer.setPixelRatio(1); initReplay(replayEnv); } else requestAnimationFrame(frame);

if (__DEBUG__ && location.hash === '#debug') window.__dd = { start(m, seed) { startRun(m, seed); }, warm: () => new Promise(ok => warmShaders(ok)), simulateRider: o => simulateRider(simEngine, o), botEndlessSeed, sim: simEngine, makeBot, dailySeed: MAP_SEED, encodeTrace: () => encodeTrace(st.tr, { seed: st.seed, mode }), decodeTrace, traceLib: { newTrace, traceSample, traceEvent, encodeTrace, decodeTrace }, god() { GOD = true; }, get st() { return st; }, get phase() { return phase; }, biome: (x, d) => BIOME_NAMES[biome(x, d)], section: d => sectionAt(d), get theme() { return world.theme.id; }, get headlamp() { return headlamp.intensity; }, themeOf: seed => makeWorld(seed, false).theme.id, pieces: (d0, d1) => piecesIn(d0, d1).map(p => ({ type: p.type, a: Math.round(p.a), len: Math.round(p.len), k: p.k, x: p.x, c: p.c, xr: p.xr, risky: p.risky, ramps: p.ramps && p.ramps.map(r => ({ x: r.x, d: r.d, size: r.size })) })), slope: d => slopeAt(d), height: (x, d) => height(x, d), surface: (x, d) => surface(x, d), get mode() { return mode; }, mocks: m => mockRows(m), roster: m => mockRoster(m), withMocks: (m, real) => withMocks(m, real), cleanRunTime: () => cleanRunTime(), get chunks() { return chunks; }, get ghost() { return ghostData; }, ungod() { GOD = false; }, tutorial(on) { tut.force = on; if (on) LS.set('dd2:tutorial', ''); }, get tut() { return { on: tut.on, cur: tut.cur, seen: [...tut.seen], timeScale: tut.cur ? TUT_SLOWMO : 1 }; }, movers(on) { MOVERS = on; traffic.on = on; }, carX: (cr, t) => carX(cr, t), get scene() { return scene; }, jiggle: { get on() { return jiggleOn; }, set(on) { setJiggle(on); }, offset: () => jiggleOffset(skier) }, get camera() { return camera; }, get look() { const vis = o => (Object.entries(o).find(([, g]) => g.visible) || ['none'])[0]; return { jacket: LOOK.jacket.color.getHexString(), jacketMap: !!LOOK.jacket.map, head: vis(LOOK.heads), back: vis(LOOK.backs), gloves: LOOK.gloves.color.getHexString(), lens: LOOK.goggle.color.getHexString(), mirror: LOOK.goggle.metalness > 0.9, poles: LOOK.poles.color.getHexString(), glitter: trailLook.glitter && trailLook.glitter.getHexString() }; }, fx: { burst(id) { fxBurst(SHOP_ITEMS.get(id), st.x, height(st.x, st.d), -st.d); }, live: () => fxP.filter(p => p.life > 0).length, get bursts() { return fxBursts; }, clear() { for (const p of fxP) p.life = 0; fxQueue.length = 0; }, tag: (n, id) => nameTagCanvas(n, SHOP_ITEMS.get(id)).toDataURL().length, get shopTag() { return !!(shopTag && shopTag.visible); } }, riderLook(lo) { const g = makeRiderModel(lo); let back = 'none', maps = 0; g.traverse(o => { if (o.name && o.name.startsWith('back-') && o.visible) back = o.name.slice(5); if (o.isMesh && o.material.map) maps++; }); return { back, maps }; }, quality(q) { applyQuality(q); return quality; }, get renderer() { return renderer; }, laneX: (k, d) => laneX(k, d), laneHalf: d => laneHalf(d), mogulAt: (x, d) => mogulAt(x, d), roofOff: (h, x, d) => roofOff(h, x, d), ensure() { ensureChunks(st.d - 90, st.d + 320, st.d); }, drive(n, f) { for (let k = 0; k < n && phase === 'play'; k++) step(STEP, f(st)); }, get info() { return { calls: renderer.info.render.calls, tris: renderer.info.render.triangles }; }, step(n) { for (let k = 0; k < n && phase === 'play'; k++) step(STEP, { steer: 0, tuck: true, jump: false }); }, autopilot(seed) { autopilot = seed ? makeBot(simEngine, seed) : null; }, get room() { return { state: roomState && { state: roomState.state, players: roomState.players.map(p => p.id + ':' + p.status) }, others: [...others.keys()], run: roomRun }; }, pollNotes: () => pollNotes(), packPreview: () => { const li = document.querySelector('#packList .pprev'); return li && { items: [...li.querySelectorAll('li')].map(x => x.textContent), canvas: !!li.querySelector('canvas'), live: !!packStop }; }, get achv() { return { count: achCount, live: live && { ...live, done: [...live.done] }, text: $('achv').textContent, shown: !$('achv').hidden }; }, get spec() { if (!spec) return null; const o = others.get(spec.id); return { id: spec.id, head: spec.head, dist: spec.dist, target: o && { x: o.g.position.x, y: o.g.position.y, z: o.g.position.z, vis: o.g.visible }, cam: { x: camera.position.x, y: camera.position.y, z: camera.position.z }, ids: [...others.keys()] }; } };
