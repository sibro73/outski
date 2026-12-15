// ---------- butt jiggle: cartoon secondary motion on the glutes of every skier figure ----------
// Each figure (the skier, the ghost, race-room riders, the video podium) has two meshes named 'glute' in its ride groups
// (main.js, LOOK). They hang on a damped spring that is pushed by how their resting point moves through the world: a
// landing, a hop, carving, spins and flips (the spin swings them outwards), a crash, the shop turntable. Using the world
// motion means no hooks into the game state and the same code for every copy of the figure.
// Purely cosmetic: it never feeds back into the physics. With a fixed dt (the video render) the frames are the same
// every time.
import * as THREE from 'three';

const TUNE = {
  k: 160,          // spring stiffness (1/s²): about 2 Hz
  zeta: 0.22,      // damping ratio: low = several visible bounces
  inertia: 1,      // how strongly the body's acceleration throws them
  max: 0.045,      // soft limit of the offset (m)
  squash: 4,       // scale change per metre of vertical offset
  sideK: 0.12,     // left and right differ by this share of k, so they do not move in step
  sub: 1 / 120,    // sub-step (s)
  teleport: 1.5,   // a jump of the resting point by more than this (m) in one frame resets (restart, cut)
};

const cache = new WeakMap(); // root -> { parts, all }
const _p = new THREE.Vector3(), _v = new THREE.Vector3(), _a = new THREE.Vector3(), _q = new THREE.Quaternion();

function partsOf(root) {
  let c = cache.get(root);
  if (!c) {
    const all = [];
    root.traverse(o => { if (o.isMesh && o.name === 'glute') all.push(o); });
    c = { all, state: new Map(all.map(m => [m, { off: new THREE.Vector3(), vel: new THREE.Vector3(), prev: null, pv: null }])) };
    cache.set(root, c);
  }
  return c;
}

function rest(m, s) {
  const r = m.userData.rest;
  m.position.set(r[0], r[1], r[2]); m.scale.set(1, 1, 1);
  s.off.set(0, 0, 0); s.vel.set(0, 0, 0); s.prev = null; s.pv = null;
}

// visible: the glutes of the worn ride only (the others are in hidden ride groups)
function shown(m) {
  for (let o = m; o; o = o.parent) if (!o.visible) return false;
  return true;
}

function stepJiggle(root, dt, on = true) {
  const c = partsOf(root);
  if (!c.all.length) return;
  const bad = !on || !(dt > 0) || dt > 0.1;
  if (!bad) root.updateMatrixWorld(true);
  for (const m of c.all) {
    const s = c.state.get(m);
    if (bad || !shown(m)) { rest(m, s); continue; }
    const r = m.userData.rest;
    _p.set(r[0], r[1], r[2]); m.parent.localToWorld(_p); // the resting point in the world
    if (!s.prev || _p.distanceTo(s.prev) > TUNE.teleport) { rest(m, s); s.prev = _p.clone(); continue; }
    _v.copy(_p).sub(s.prev).divideScalar(dt);
    if (!s.pv) { s.pv = _v.clone(); s.prev.copy(_p); continue; }
    _a.copy(_v).sub(s.pv).divideScalar(dt);
    s.pv.copy(_v); s.prev.copy(_p);
    // into the parent's frame: the glute lags behind the acceleration of its body
    m.parent.getWorldQuaternion(_q).invert(); _a.applyQuaternion(_q);
    const k = TUNE.k * (1 + TUNE.sideK * (m.userData.side || 0)), cd = 2 * TUNE.zeta * Math.sqrt(k);
    for (let t = 0; t < dt - 1e-9; t += TUNE.sub) {
      const h = Math.min(TUNE.sub, dt - t);
      for (const ax of ['x', 'y', 'z']) {
        s.vel[ax] += (-k * s.off[ax] - cd * s.vel[ax] - TUNE.inertia * _a[ax]) * h;
        s.off[ax] += s.vel[ax] * h;
      }
    }
    // a runaway (a crash tumbling at high speed) is pulled back hard
    for (const ax of ['x', 'y', 'z']) if (Math.abs(s.off[ax]) > TUNE.max * 3) { s.off[ax] = Math.sign(s.off[ax]) * TUNE.max * 3; s.vel[ax] *= 0.5; }
    const soft = v => TUNE.max * Math.tanh(v / TUNE.max);
    const ox = soft(s.off.x), oy = soft(s.off.y), oz = soft(s.off.z);
    m.position.set(r[0] + ox, r[1] + oy, r[2] + oz);
    const sq = 1 + oy * TUNE.squash, xz = 1 / Math.sqrt(sq); // volume stays the same
    m.scale.set(xz, sq, xz);
  }
}

// largest current offset of the visible glutes of a figure (m): for the tests
function jiggleOffset(root) {
  const c = partsOf(root);
  let max = 0;
  for (const m of c.all) {
    if (!shown(m)) continue;
    const r = m.userData.rest;
    max = Math.max(max, Math.hypot(m.position.x - r[0], m.position.y - r[1], m.position.z - r[2]));
  }
  return max;
}

export { stepJiggle, jiggleOffset, TUNE as JIGGLE };
