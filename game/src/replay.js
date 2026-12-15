// ---------- replay / render mode for the daily videos ----------
// Only with ?replay=1 in the URL: the game loop does not run, nothing is shown to players. The video pipeline drives
// the page frame by frame through window.__outskiRender:
//   simulateRider(o), botEndlessSeed(name, week), dailySeed(date)  – bot rides for the mock riders (bot.js)
//   init(config) -> {duration, fps, shots, highlights, facts}       – load map(s) and riders, plan the camera
//   overlay({hook, captions})                                         – set the voice-over texts after init
//   step(dtMs) -> frame info                                         – advance the video clock, update, render
//   getFrame() -> {t, rt, shot, done}
// The frames themselves are grabbed by the pipeline (screenshot of the page: canvas plus the HTML overlays).
// One video per page load: then the frames are the same on every run (the chunks' instance pools live on between
// inits and fill up in another order, which changes a few pixels).
//
// The videos of the morning run are the shows in shows.js (race-recap, mountain-pov, room-*, endless-tricks); the three
// planned here (daily-result, daily-teaser, endless-week) are the first ones, stashed: still there, rendered only by hand.
// Config: { video: 'daily-result' | 'daily-teaser' | 'endless-week' | a show, seed (random seed, e.g. the date),
//   daily-result: mapSeed, dayNum, riders: [{rank, name, value (ms), trace}]  (trace: trace.js unpacked, metres)
//   daily-teaser: mapSeed, dayNum, best: {name, value}  (yesterday's winner)
//   endless-week: week, riders: [{rank, name, value (points), trace}]  (the top 3; each trace has its own map seed)
//   cta: 'outski.ch',
//   hook: {text, end}            – big text at the top for the first seconds (the hook of the voice-over)
//   captions: [{text, start, end}] – subtitles, video seconds (the voice-over, sentence by sentence) }
import * as THREE from 'three';
import { clamp, ease, fmt, fmtTime, lerp, mulberry32, xmur3 } from './util.js';
import { FIN, height, laneHalf, laneX, makeWorld, piecesIn, setWorld, slopeAt, world } from './world.js';
import { SHOWS, SHOW_CSS, pickSide, showCamera, showPose } from './shows.js';
import { stepJiggle } from './jiggle.js';

const FPS = 30, TWO_PI = Math.PI * 2;
const PODIUM = [ // jacket, pants, helmet of the top 3
  [0xf2c21b, 0x1d2a3a, 0xffffff], [0xdfe6ee, 0x23303f, 0x10202f], [0xd8843e, 0x1d2a3a, 0x10202f],
];

// ---------- traces ----------
// pose of a rider at replay time t (seconds): interpolated between the 20 Hz samples; before the first sample the rider
// stands at the start, after the last one they stay where they ended (done = true)
function poseAt(tr, t) {
  const f = t * tr.hz - 1, n = tr.n;
  if (f <= 0) { const k = clamp(t * tr.hz, 0, 1); return { x: tr.s[0][0] * k, d: tr.s[1][0] * k, h: 0, yaw: 0, pitch: 0, roll: 0, done: false, i: 0 }; }
  if (f >= n - 1) { const j = n - 1; return { x: tr.s[0][j], d: tr.s[1][j], h: tr.s[2][j], yaw: tr.s[3][j], pitch: 0, roll: 0, done: true, i: j, over: t - n / tr.hz }; }
  const i = Math.floor(f), u = f - i, at = c => lerp(tr.s[c][i], tr.s[c][i + 1], u);
  return { x: at(0), d: at(1), h: at(2), yaw: at(3), pitch: at(4), roll: at(5), done: false, i };
}
const endTime = tr => tr.n / tr.hz;
const dAt = (tr, t) => poseAt(tr, t).d;
// when a trace passes distance d (seconds), or null
function timeAtD(tr, d) {
  const D = tr.s[1];
  if (d <= D[0]) return 1 / tr.hz;
  for (let j = 1; j < tr.n; j++) if (D[j] >= d) return (j + (d - D[j - 1]) / Math.max(1e-6, D[j] - D[j - 1])) / tr.hz;
  return null;
}

// ---------- models ----------
// the top 3: copies of the game's skier with their own jacket, pants and helmet colours, and a name tag
function podiumModel(env, rank, name) {
  const m = env.skier.clone(true), L = env.LOOK, [jc, pc, hc] = PODIUM[rank - 1];
  const swap = new Map([[L.jacket, new THREE.MeshStandardMaterial({ color: jc, roughness: rank === 1 ? 0.35 : 0.7, metalness: rank === 1 ? 0.45 : 0 })],
    [L.pants, new THREE.MeshStandardMaterial({ color: pc, roughness: 0.7 })], [L.head, new THREE.MeshStandardMaterial({ color: hc, roughness: 0.5 })]]);
  m.traverse(o => { if (o.isMesh && swap.has(o.material)) o.material = swap.get(o.material); });
  L.showRide(m, 'ski'); // the podium always skis, whatever this browser wears
  m.visible = true;
  m.add(nameTag(rank, name));
  env.scene.add(m);
  return { group: m, body: m.children[0], tuck: 0, lean: 0, yawPrev: null };
}
function nameTag(rank, name) {
  const c = document.createElement('canvas'), g = c.getContext('2d'), W = 512, H = 128;
  c.width = W; c.height = H;
  g.font = "800 64px 'Barlow Condensed', Arial, sans-serif";
  const label = name.toUpperCase(), w = Math.min(W - 20, g.measureText(label).width + 120);
  g.fillStyle = 'rgba(16,32,47,.82)'; g.beginPath(); g.roundRect((W - w) / 2, 14, w, 100, 18); g.fill();
  g.fillStyle = ['#ffd24a', '#e6edf4', '#f0a46a'][rank - 1]; g.fillText(String(rank), (W - w) / 2 + 22, 88);
  g.fillStyle = '#fff'; g.fillText(label, (W - w) / 2 + 74, 88, w - 90);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(2.2, 0.55, 1); s.position.set(0, 2.25, 0); s.renderOrder = 10;
  return s;
}
// rank 4-100: one low-poly skier shape, instanced, see-through like the game's ghost
function ghostMesh(env, count) {
  const parts = [], add = (geo, x, y, z, rx = 0) => { geo.rotateX(rx); geo.translate(x, y, z); parts.push(geo.toNonIndexed()); };
  for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(0.1, 0.04, 1.6), s * 0.14, 0.02, 0);
    add(new THREE.CylinderGeometry(0.08, 0.07, 0.62, 6), s * 0.13, 0.45, -0.08, 0.3);
    add(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 5), s * 0.27, 1.06, -0.3, 1.0);
  }
  add(new THREE.CapsuleGeometry(0.2, 0.36, 3, 8), 0, 1.0, -0.06, -0.35);
  add(new THREE.SphereGeometry(0.16, 8, 6), 0, 1.5, -0.14);
  for (const p of parts) { p.deleteAttribute('uv'); }
  const geo = mergeAll(parts);
  const mat = new THREE.MeshBasicMaterial({ color: 0x5fd8ff, transparent: true, opacity: 0.5, depthWrite: false });
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.frustumCulled = false; mesh.count = count;
  env.scene.add(mesh);
  return mesh;
}
function mergeAll(geos) { // non-indexed geometries with position + normal
  let n = 0; for (const g of geos) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3); let o = 0;
  for (const g of geos) { pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count; }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}

// ---------- overlays (HTML, captured with the canvas) ----------
// Safe zones of the apps (at 1080x1920): top 220 px, bottom 420 px, right 140 px stay free of text.
const CSS = `
#rv{position:fixed;inset:0;pointer-events:none;font-family:Barlow,system-ui,sans-serif;color:#fff;--u:calc(100vh/1920)}
#rv .safe{position:absolute;left:calc(60*var(--u));right:calc(140*var(--u));top:calc(220*var(--u));bottom:calc(420*var(--u));display:flex;flex-direction:column;justify-content:space-between;align-items:stretch}
#rv .box{display:flex;flex-direction:column;align-items:center}
#rv .hook{font:italic 800 calc(96*var(--u))/1 'Barlow Condensed',sans-serif;text-align:center;text-transform:uppercase;letter-spacing:-.01em;text-shadow:0 calc(4*var(--u)) calc(26*var(--u)) rgba(5,12,24,.7),0 0 calc(4*var(--u)) rgba(5,12,24,.8);margin-bottom:calc(30*var(--u))}
#rv .cap{margin-top:calc(30*var(--u));font:800 calc(62*var(--u))/1.15 Barlow,sans-serif;text-align:center;--o:calc(4*var(--u));--c:rgba(10,18,30,.95);
  text-shadow:var(--o) 0 0 var(--c),calc(-1*var(--o)) 0 0 var(--c),0 var(--o) 0 var(--c),0 calc(-1*var(--o)) 0 var(--c),var(--o) var(--o) 0 var(--c),calc(-1*var(--o)) var(--o) 0 var(--c),var(--o) calc(-1*var(--o)) 0 var(--c),calc(-1*var(--o)) calc(-1*var(--o)) 0 var(--c),0 calc(6*var(--u)) calc(18*var(--u)) rgba(5,12,24,.6)}
#rv .time{font:italic 800 calc(190*var(--u))/0.9 'Barlow Condensed',sans-serif;letter-spacing:-.02em;text-shadow:0 calc(6*var(--u)) calc(30*var(--u)) rgba(5,12,24,.55);margin-bottom:calc(40*var(--u))}
#rv .who{font:800 calc(64*var(--u))/1 'Barlow Condensed',sans-serif;letter-spacing:.08em;text-transform:uppercase;text-shadow:0 2px 14px rgba(5,12,24,.6)}
#rv .card{width:100%;background:rgba(16,32,47,.84);border-radius:calc(28*var(--u));padding:calc(46*var(--u)) calc(50*var(--u));box-shadow:0 calc(18*var(--u)) calc(60*var(--u)) rgba(5,12,24,.4)}
#rv .card h2{margin:0 0 calc(26*var(--u));font:800 calc(44*var(--u))/1 'Barlow Condensed',sans-serif;letter-spacing:.24em;text-transform:uppercase;color:#ffd24a}
#rv .row{display:grid;grid-template-columns:calc(56*var(--u)) 1fr auto;gap:calc(18*var(--u));align-items:baseline;font:800 calc(58*var(--u))/1.25 'Barlow Condensed',sans-serif}
#rv .row .nm{text-transform:uppercase;letter-spacing:.05em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#rv .row .vl{font-variant-numeric:tabular-nums}
#rv .r1 .rk{color:#ffd24a}#rv .r2 .rk{color:#e6edf4}#rv .r3 .rk{color:#f0a46a}
#rv .cta{margin-top:calc(34*var(--u));font:800 calc(60*var(--u))/1 'Barlow Condensed',sans-serif;letter-spacing:.06em;text-align:center}
#rv .cta b{color:#ff5a5f}
#rv .sub{font:600 calc(40*var(--u))/1.25 Barlow,sans-serif;opacity:.92;text-align:center}
#rv .big{font:italic 800 calc(120*var(--u))/0.95 'Barlow Condensed',sans-serif;text-align:center;text-shadow:0 4px 24px rgba(5,12,24,.55)}
#rv .trick{font:italic 800 calc(78*var(--u))/1 'Barlow Condensed',sans-serif;color:#ffd24a;text-shadow:0 4px 20px rgba(5,12,24,.6);margin-bottom:calc(30*var(--u));text-align:center}
#rv .fade{animation:rvIn .35s ease-out both}
@keyframes rvIn{from{opacity:0;transform:translateY(calc(30*var(--u)))}}
`;
function overlayRoot() {
  const st = document.createElement('style'); st.textContent = CSS + SHOW_CSS; document.head.appendChild(st);
  const root = document.createElement('div'); root.id = 'rv'; document.body.appendChild(root);
  const free = document.createElement('div'); root.appendChild(free); // full-frame things of a show (split screen)
  const safe = document.createElement('div'); safe.className = 'safe'; root.appendChild(safe);
  const el = (parent, cls) => { const e = document.createElement('div'); e.className = cls; parent.appendChild(e); return e; };
  const top = el(safe, 'box'), bottom = el(safe, 'box');
  return { hook: el(top, 'hookBox'), top: el(top, 'mainTop'), main: el(bottom, 'mainBottom'), cap: el(bottom, 'capBox'), free };
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- camera shots ----------
// Each shot: {type, dur (video seconds), rt0 (replay time at its start), rate (replay seconds per video second), …}.
// The camera keeps a smoothed state inside a shot and snaps at every cut.
const V3 = (x, d, up) => new THREE.Vector3(x, height(x, d) + up, -d);
function headingOf(tr, t) { // direction of travel from the trace (not the skis: they spin in tricks)
  const a = poseAt(tr, t - 0.25), b = poseAt(tr, t + 0.05);
  return Math.atan2(b.x - a.x, Math.max(0.3, b.d - a.d));
}
// the point on a rider's line `m` metres before where they are at time t
function backOnLine(tr, t, m) {
  const P = poseAt(tr, t);
  for (let b = 0.05; b < 2; b += 0.05) { const Q = poseAt(tr, t - b); if (Math.hypot(P.x - Q.x, P.d - Q.d) >= m || t - b <= 0) return Q; }
  return poseAt(tr, t - 2);
}
function shotCamera(shot, R, rt, u) {
  const P = shot.target != null ? poseAt(R.riders[shot.target].trace, rt) : null;
  switch (shot.type) {
    case 'start': { // just below the start, looking back up: the field comes at you, the avalanche breaks loose behind it
      const k = ease(u);
      return { pos: V3(0.8, 30 + 5 * k, 2.6 + 0.6 * k), look: V3(0, -30 + 22 * k, 6 - 3 * k), fov: 58 };
    }
    case 'chase': { // on the rider's own line ~5 m back, at a spot with nothing standing around it (riders hop over
      // small trees, so their line is not always free); none found: up high
      const tr = R.riders[shot.target].trace, hd = headingOf(tr, rt);
      let B = null;
      for (const m of [5, 6.5, 4, 8, 10]) { const Q = backOnLine(tr, rt, m); if (R.env.clearAt(Q.x, Q.d, 2.5)) { B = Q; break; } }
      const up = B ? 2.1 : 16;
      B = B || backOnLine(tr, rt, 7);
      return { pos: new THREE.Vector3(B.x, Math.max(height(B.x, B.d) + up, height(P.x, P.d) + P.h + 1.4), -B.d),
        look: new THREE.Vector3(P.x + Math.sin(hd) * 9, height(P.x, P.d) + P.h + 0.9, -(P.d + Math.cos(hd) * 9)), fov: 66, smooth: 7 };
    }
    case 'front': { // on the lane further down (lanes are free of obstacles), looking back up at the riders coming
      const d = shot.camD - 2 * u, x = laneX(shot.lane, d);
      return { pos: V3(x + 1.2, d, 3.8), look: P ? new THREE.Vector3(P.x, height(P.x, P.d) + P.h + 0.8, -P.d) : V3(laneX(shot.lane, shot.d - 10), shot.d - 10, 1.2), fov: 52, smooth: 5 };
    }
    case 'finish': { // behind the finish line on the winner's line, looking back up at them coming in
      return { pos: V3(shot.x + 1.5, FIN + 16, 2.3), look: new THREE.Vector3(P.x, height(P.x, P.d) + P.h + 0.9, -P.d), fov: 46, smooth: 4 };
    }
    case 'drone': { // high over a lane, flying down from d0 to d1
      const d = lerp(shot.d0, shot.d1, u), lx = laneX(shot.lane || 0, d), ahead = d + 40;
      return { pos: V3(lx + 4 * Math.sin(u * 2 + shot.d0), d - 12, 24 + 3 * Math.sin(u * 3)), look: V3(laneX(shot.lane || 0, ahead), ahead, 2), fov: 60 };
    }
  }
  return null;
}

// ---------- the script of each video ----------
function planDailyResult(R) {
  const lead = R.riders[0].trace, T1 = endTime(lead), shots = [], highlights = [];
  // highlights between 6 s and 4 s before the leader's finish: an overtake for the lead, a built highlight of the map
  // the leader rides through, a place where many riders bunch up
  const t0 = 6, t1 = Math.max(t0 + 3, T1 - 4), cands = [];
  if (R.riders[1]) {
    const tb = R.riders[1].trace;
    let prev = null;
    for (let t = t0; t < t1; t += 0.25) {
      const s = Math.sign(dAt(lead, t) - dAt(tb, t));
      if (prev !== null && s !== prev && s !== 0) { for (let k = cands.length - 1; k >= 0; k--) if (cands[k].kind === 'overtake') cands.splice(k, 1); cands.push({ kind: 'overtake', t, label: `${R.riders[0].name} takes the lead`, prio: 3 }); }
      if (s !== 0) prev = s;
    }
  }
  for (const p of piecesIn(0, FIN)) {
    const t = timeAtD(lead, p.a + p.len / 2);
    if (t !== null && t > t0 && t < t1) cands.push({ kind: 'piece', t, label: p.type, prio: { Fork: 2.6, 'Jump line': 2.5, 'Road jump': 2.4, 'Roof chain': 2.3 }[p.type] || 2 });
  }
  let dense = null;
  for (let t = t0; t < t1; t += 0.5) {
    const ds = R.riders.map(r => dAt(r.trace, t)).sort((a, b) => a - b);
    for (let i = 0, j = 0; i < ds.length; i++) { while (ds[i] - ds[j] > 25) j++; const n = i - j + 1; if (!dense || n > dense.n) dense = { n, t, d: ds[i] - 12 }; }
  }
  if (dense && dense.n >= 5) cands.push({ kind: 'pack', t: dense.t, d: dense.d, label: `${dense.n} riders side by side`, prio: 1.5 });
  cands.sort((a, b) => b.prio - a.prio);
  for (const c of cands) if (highlights.length < 3 && highlights.every(h => Math.abs(h.t - c.t) > 4)) highlights.push(c);
  highlights.sort((a, b) => a.t - b.t);
  // a rider to follow in the field: the one with most riders around at 3 s
  let field = 0, most = -1;
  for (let k = 0; k < R.riders.length; k++) {
    const d = dAt(R.riders[k].trace, 3.5), n = R.riders.filter(r => Math.abs(dAt(r.trace, 3.5) - d) < 15).length;
    if (n > most) { most = n; field = k; }
  }
  shots.push({ type: 'start', dur: 2, rt0: 0, rate: 1, hook: true });
  shots.push({ type: 'chase', dur: 4, rt0: 2, rate: 1, target: field });
  const hiDur = highlights.length ? 5 / highlights.length : 0;
  for (const h of highlights) {
    const rate = h.kind === 'overtake' ? 2.5 : 1.5, rt0 = Math.max(2, h.t - hiDur * rate / 2);
    // the camera waits on the lane nearest to where it happens
    const p = h.kind === 'pack' ? { x: laneX(0, h.d), d: h.d } : poseAt(lead, h.t), lane = Math.abs(laneX(0, p.d) - p.x) < Math.abs(laneX(1, p.d) - p.x) ? 0 : 1;
    // a front camera stands where the riders get to at the end of the shot (plus 10 m), so they come at it all the time
    const rtEnd = rt0 + hiDur * rate, camD = (h.kind === 'pack' ? Math.max(...R.riders.map(r => dAt(r.trace, rtEnd)).filter(d => Math.abs(d - h.d) < 60)) : dAt(lead, rtEnd)) + 10;
    shots.push({ type: h.kind === 'overtake' ? 'chase' : 'front', dur: hiDur, rt0, rate, d: p.d, camD, lane, target: h.kind === 'pack' ? null : 0, label: h.label });
  }
  if (!highlights.length) shots.push({ type: 'chase', dur: 5, rt0: 6, rate: 2, target: 0 });
  const fx = poseAt(lead, T1).x;
  shots.push({ type: 'finish', dur: 3, rt0: T1 - 1.0, rate: 0.4, target: 0, x: fx, time: true });
  shots.push({ type: 'finish', dur: 2.2, rt0: T1 + 0.2, rate: 0.6, target: 0, x: fx, podium: true });
  return { shots, highlights };
}
function planDailyTeaser(R) {
  const shots = [], pieces = piecesIn(100, FIN - 100).filter(p => p.type).slice(0, 6);
  const pick = [];
  for (const p of pieces) if (pick.length < 2 && !pick.some(q => q.type === p.type)) pick.push(p); // two different kinds
  shots.push({ type: 'drone', dur: 3.2, d0: -10, d1: 60, lane: 0, intro: true });
  for (const p of pick) shots.push({ type: 'drone', dur: 2.6, d0: p.a - 30, d1: p.a + p.len * 0.6, lane: 0, label: p.type });
  shots.push({ type: 'drone', dur: 12 - shots.reduce((s, x) => s + x.dur, 0), d0: FIN - 70, d1: FIN + 10, lane: 1, challenge: true });
  return { shots, highlights: pick.map(p => ({ kind: 'piece', label: p.type, d: p.a })) };
}
function planEndless(R) {
  const shots = [], highlights = [];
  // #3, then #2, then #1: each 6 s around its best moment (the trick with the most points, else its biggest air)
  for (const k of R.riders.map((_, i) => i).sort((a, b) => R.riders[b].rank - R.riders[a].rank)) {
    // only moments near a safe lane: off the lanes a flight can cross the forest and no camera sees anything there
    const tr = R.riders[k].trace, keep = world;
    setWorld(makeWorld(tr.seed, false));
    const onLane = e => { const P = poseAt(tr, e[0] / 1000); return [0, 1].some(l => Math.abs(P.x - laneX(l, P.d)) < laneHalf(P.d) + 1.5); };
    const aw = tr.ev.filter(e => e[1] === 'award' && onLane(e));
    setWorld(keep);
    const best = aw.find(e => /flip|Roll|°/.test(e[2]) && /Double|Triple|\+/.test(e[2])) || aw.find(e => /flip|Roll|°/.test(e[2])) || aw.find(e => e[2] === 'Big Air') || aw[0];
    const tb = best ? best[0] / 1000 : Math.min(endTime(tr) - 3, 30);
    highlights.push({ kind: 'trick', rider: R.riders[k].name, label: best ? best[2] : '', t: tb });
    shots.push({ type: 'chase', dur: 6, rt0: Math.max(1, tb - 3.5), rate: 1, target: k, world: k, card: true, trick: best ? best[2] : null, trickAt: tb });
  }
  return { shots, highlights };
}

// ---------- the player ----------
function initReplay(env) {
  let R = null, safe = null;
  const cam = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 60 };
  const api = {
    simulateRider: o => env.simulateRider(o),
    simulateCrash: o => env.simulateCrash(o),
    botEndlessSeed: (name, week) => env.botEndlessSeed(name, week),
    dailySeed: date => env.dailySeed(date),
    async init(config) {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      Math.random = mulberry32(xmur3('replay:' + (config.seed || config.mapSeed || config.week || ''))()); // same frames every time
      for (const id of ['menu', 'hud', 'speedlines', 'dust', 'flash', 'banner', 'pops', 'tut', 'over', 'namePanel']) { const el = document.getElementById(id); if (el) el.hidden = true; }
      if (!safe) safe = overlayRoot();
      if (safe) for (const k of ['hook', 'top', 'main', 'cap', 'free']) safe[k].innerHTML = '';
      R = { env, config, video: config.video, hookText: '', capText: '', riders: (config.riders || []).slice().sort((a, b) => a.rank - b.rank), tv: 0, shot: -1, models: [], ghosts: null, worldKey: null, overlayKey: '' };
      R.mapSeed = config.mapSeed;
      R.show = SHOWS[R.video] || null;
      let plan;
      if (R.show) {
        const sapi = { env, loadWorld, buildRiders };
        R.show.setup(R, sapi); plan = R.show.plan(R, sapi);
      } else {
        if (!['daily-result', 'daily-teaser', 'endless-week'].includes(R.video)) throw new Error('unknown video ' + R.video);
        if (R.video !== 'endless-week') loadWorld(R.mapSeed, true);
        plan = R.video === 'daily-result' ? planDailyResult(R) : R.video === 'daily-teaser' ? planDailyTeaser(R) : planEndless(R);
      }
      R.shots = plan.shots; R.highlights = plan.highlights;
      let s = 0; for (const sh of R.shots) { sh.start = s; s += sh.dur; } R.duration = s;
      if (R.video === 'daily-result') buildRiders(R.riders);
      R.pose = R.show ? showPose : (rd, t) => poseAt(rd.trace, t);
      return { duration: +R.duration.toFixed(3), fps: FPS, shots: R.shots.map(x => ({ type: x.type, start: +x.start.toFixed(2), dur: +x.dur.toFixed(2), label: x.label || null, rider: x.world ?? x.target ?? null })), highlights: R.highlights, facts: facts() };
    },
    step(dtMs = 1000 / FPS) {
      if (!R) throw new Error('call init first');
      const dt = dtMs / 1000;
      const i = R.shots.findIndex(x => R.tv >= x.start && R.tv < x.start + x.dur), k = i < 0 ? R.shots.length - 1 : i, sh = R.shots[k];
      const u = clamp((R.tv - sh.start) / sh.dur, 0, 1), rt = (sh.rt0 || 0) + (R.tv - sh.start) * (sh.rate ?? 1);
      if (sh.world !== undefined && R.worldKey !== 'rider' + sh.world) { // endless: every rider has their own map
        const rd = R.riders[sh.world];
        loadWorld(rd.trace.seed, false); R.worldKey = 'rider' + sh.world; buildRiders([rd], sh.world);
      }
      const cut = k !== R.shot; R.shot = k;
      updateRiders(rt, dt * (sh.rate ?? 1));
      const focus = focusOf(sh, rt);
      if (R.show) {
        if (cut && env.ensure) env.ensure(focus.d); // the trees around the new shot, for the cameras that dodge them
        for (const s2 of [sh, ...(sh.views || [])]) if (s2.type === 'side' && s2.side == null) { const m = { ...sh, ...s2 }; s2.side = pickSide(m, R, env); s2.fallback = m.fallback; }
      }
      const c = R.show ? showCamera(sh, R, rt, u, env) || shotCamera(sh, R, rt, u) : shotCamera(sh, R, rt, u);
      let views = null;
      if (c.views) { // split screen: a camera per view, each smoothed on its own
        R.splitCams = R.splitCams || [];
        views = c.views.map((v, j) => {
          const sc = R.splitCams[j] = R.splitCams[j] || { camera: env.camera.clone(), pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 60 };
          moveCam(sc, v.cam, cut, dt); sc.camera.position.copy(sc.pos); sc.camera.lookAt(sc.look);
          if (Math.abs(sc.camera.fov - sc.fov) > 0.01) { sc.camera.fov = sc.fov; sc.camera.updateProjectionMatrix(); }
          return { camera: sc.camera, y: v.y, h: v.h, before: () => showOnly(v.hide) };
        });
      } else {
        moveCam(cam, c, cut, dt);
        env.camera.position.copy(cam.pos); env.camera.lookAt(cam.look);
        if (Math.abs(env.camera.fov - cam.fov) > 0.01) { env.camera.fov = cam.fov; env.camera.updateProjectionMatrix(); }
        showOnly(sh.hide);
      }
      tagSizes(views ? views[0].camera : env.camera);
      if (R.show) tagsOn(sh.type !== 'orbit');
      avalanche(rt);
      overlays(sh, rt, u);
      env.frame(dt * (sh.rate ?? 1), focus.x, focus.d, rt, !!focus.rider, views);
      R.tv += dt;
      return api.getFrame();
    },
    overlay({ hook, captions } = {}) { if (!R) throw new Error('call init first'); R.config = { ...R.config, hook, captions }; },
    getFrame() { if (!R) return null; const sh = R.shots[Math.max(0, R.shot)]; return { t: +R.tv.toFixed(4), shot: R.shot, type: sh && sh.type, done: R.tv >= R.duration - 1e-6 }; },
  };

  function moveCam(c, to, cut, dt) {
    if (cut || !to.smooth) { c.pos.copy(to.pos); c.look.copy(to.look); c.fov = to.fov; return; }
    const a = 1 - Math.exp(-dt * to.smooth); c.pos.lerp(to.pos, a); c.look.lerp(to.look, a); c.fov = lerp(c.fov, to.fov, a);
  }
  // the POV hides the rider whose eyes the camera is in
  function showOnly(hide) { if (R.view) for (const v of R.view) if (v.model) v.model.group.visible = v.idx !== hide; }
  // no name tags in close-ups (the bullet-time orbits): they would cover the rider
  function tagsOn(on) { if (R.view) for (const v of R.view) if (v.model) for (const c of v.model.group.children) if (c.isSprite) c.visible = on && !v.model.noTag; }
  // name tags stay readable from far away (the top-down shots)
  function tagSizes(camera) {
    if (R.view) for (const v of R.view) { const t = v.model && v.model.tag; if (!t) continue; const k = clamp(camera.position.distanceTo(v.model.group.position) / 13, 1, 3.4); t.scale.set(t.userData.base[0] * k, t.userData.base[1] * k, 1); }
  }
  function loadWorld(seed, finite) {
    for (const m of R.models) env.scene.remove(m.group);
    R.models = [];
    if (R.ghosts) { env.scene.remove(R.ghosts); R.ghosts.geometry.dispose(); R.ghosts = null; }
    env.world(seed, finite);
  }
  // riders: the top 3 with full models, everybody else as instanced ghosts
  function buildRiders(list, only) {
    R.view = list.map((rd, j) => ({ rd, idx: only !== undefined ? only : j, model: rd.rank <= 3 ? podiumModel(env, rd.rank, rd.name) : null }));
    R.models = R.view.filter(v => v.model).map(v => v.model);
    const n = R.view.filter(v => !v.model).length;
    if (n) R.ghosts = ghostMesh(env, n);
  }
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
  function updateRiders(rt, dt) {
    if (!R.view) return;
    let g = 0;
    for (const v of R.view) {
      const P = R.pose(v.rd, rt), air = P.h > 0.25, gone = P.done && P.over > 1.5 && (R.video === 'daily-result' || R.video === 'race-recap') && v.rd.rank > 3;
      if (v.model && P.fall) { // crashed: the tumble, then lying in the snow
        const F = P.fall, M = v.model, pivot = lerp(0.9, 0.3, F.lie);
        M.group.position.set(P.x, height(P.x, P.d) + P.h + pivot, -P.d);
        M.group.rotation.set(F.rx, -P.yaw, F.rz, 'YXZ');
        M.body.rotation.set(0, 0, 0); M.body.position.y = -pivot; M.body.scale.y = 1;
        if (F.landed && !v.puffed && dt > 0) { // impact: a big snow puff
          v.puffed = true; const gy = height(P.x, P.d);
          for (let q = 0; q < 60; q++) env.emit(P.x, gy + 0.3, -P.d, (Math.random() - 0.5) * 7, 1 + Math.random() * 4, (Math.random() - 0.5) * 7);
        }
        if (F.landed && F.v > 1 && dt > 0 && Math.random() < 0.5) env.emit(P.x, height(P.x, P.d) + 0.2, -P.d, (Math.random() - 0.5) * 2, 1 + Math.random(), (Math.random() - 0.5) * 2);
      } else if (v.model) {
        const M = v.model, pivot = air ? 0.9 : 0;
        M.group.position.set(P.x, height(P.x, P.d) + P.h + pivot, -P.d);
        M.group.rotation.set(-Math.atan(slopeAt(P.d)) * (air ? 0.5 : 1) - P.pitch, -P.yaw, -P.roll, 'YXZ');
        M.tuck = lerp(M.tuck, air ? 1 : 0, 1 - Math.exp(-dt * 10));
        const yr = M.yawPrev === null || dt <= 0 ? 0 : (P.yaw - M.yawPrev) / dt; M.yawPrev = P.yaw;
        M.lean = lerp(M.lean, air ? 0 : clamp(-yr * 0.35, -0.5, 0.5), 1 - Math.exp(-dt * 8));
        M.body.position.y = -pivot; M.body.rotation.set(-M.tuck * 0.35, 0, M.lean); M.body.scale.y = 1 - M.tuck * 0.25;
        if (!air && (!P.done || (R.show && P.over < 1.2)) && dt > 0 && Math.random() < 0.8) env.emit(P.x + (Math.random() - 0.5) * 0.4, height(P.x, P.d) + 0.1, -P.d + 0.6, (Math.random() - 0.5) * 2, 1.5 + Math.random() * 2, 4);
      } else if (R.ghosts) {
        _e.set(-Math.atan(slopeAt(P.d)) - P.pitch, -P.yaw, -P.roll, 'YXZ'); _q.setFromEuler(_e);
        _p.set(P.x, height(P.x, P.d) + P.h, -P.d);
        _s.setScalar(gone ? 0 : 1);
        R.ghosts.setMatrixAt(g++, _m.compose(_p, _q, _s));
      }
    }
    if (R.ghosts) R.ghosts.instanceMatrix.needsUpdate = true;
    for (const v of R.view) if (v.model) stepJiggle(v.model.group, dt, v.model.group.visible); // butt jiggle (jiggle.js), always on in the videos
  }
  // the avalanche breaks loose at 0.5 s and chases the slowest riders (in the teaser: the camera)
  function avalanche(rt) {
    const st = env.st;
    if (R.video === 'daily-teaser') { st.growth = 0; return; }
    const ds = R.view ? R.view.filter(v => !v.rd.fall).map(v => R.pose(v.rd, rt).d) : [0];
    if (!ds.length) ds.push(0);
    const tail = Math.min(...ds);
    st.growth = clamp((rt - 0.5) / 0.8, 0, 1);
    st.aD = Math.min(tail - 45, -60 + 14 * Math.max(0, rt - 0.5));
    st.aV = 14;
  }
  function focusOf(sh, rt) {
    if (R.show && R.view && sh.type !== 'drone') {
      const ids = sh.views ? sh.views.map(v => v.target) : sh.targets || (sh.target != null ? [sh.target] : R.view.map(v => v.idx));
      const ps = ids.map(i => { const v = R.view.find(q => q.idx === i) || R.view[0]; return R.pose(v.rd, rt); });
      if (sh.type === 'ground' || sh.type === 'finish') return { x: sh.x, d: FIN - 30, rider: true };
      return { x: ps.reduce((a, p) => a + p.x, 0) / ps.length, d: Math.min(...ps.map(p => p.d)), rider: true };
    }
    if (sh.target != null && R.view) { const v = R.view.find(q => q.idx === sh.target) || R.view[0]; const P = poseAt(v.rd.trace, rt); return { x: P.x, d: P.d, rider: true }; }
    if (sh.type === 'drone') { const d = lerp(sh.d0, sh.d1, clamp((R.tv - sh.start) / sh.dur, 0, 1)); return { x: laneX(sh.lane || 0, d), d }; }
    if (sh.type === 'front') return { x: laneX(sh.lane, sh.camD), d: sh.camD - 20 };
    return { x: 0, d: 10 };
  }
  function facts() {
    if (R.show) return { video: R.video, ...R.show.facts(R, world) };
    const f = R.video === 'endless-week' ? { video: R.video } : { video: R.video, theme: world.theme.name, themeDesc: world.theme.desc };
    if (R.video === 'daily-result' && R.riders.length) {
      const [a, b] = R.riders;
      Object.assign(f, { dayNum: R.config.dayNum, winner: a.name, winnerTime: fmtTime(a.value), winnerMs: a.value, second: b && b.name, gap: b ? ((b.value - a.value) / 1000).toFixed(2) + ' s' : null,
        podium: R.riders.slice(0, 3).map(r => ({ rank: r.rank, name: r.name, time: fmtTime(r.value) })), highlights: R.highlights.map(h => h.label) });
    } else if (R.video === 'daily-teaser') {
      Object.assign(f, { dayNum: R.config.dayNum, yesterdayBest: R.config.best ? { name: R.config.best.name, time: fmtTime(R.config.best.value) } : null, highlights: R.highlights.map(h => h.label), lengthM: FIN });
    } else {
      Object.assign(f, { week: R.config.week, top3: R.riders.map(r => ({ rank: r.rank, name: r.name, points: r.value, distanceM: Math.round(Math.max(...r.trace.s[1])) })), tricks: R.highlights.map(h => ({ rider: h.rider, trick: h.label })) });
    }
    return f;
  }
  // HTML overlays: only rebuilt when their content changes
  function overlays(sh, rt, u) {
    let html = '', key = '';
    const cfg = R.config, cta = esc(cfg.cta || 'outski.ch');
    if (R.show) {
      const o = R.show.overlay(sh, rt, R) || { key: '' };
      if (o.key !== R.overlayKey) { R.overlayKey = o.key; safe.top.innerHTML = o.top || ''; safe.main.innerHTML = o.main || ''; safe.free.innerHTML = o.free || ''; }
    } else if (R.video === 'daily-result') {
      const a = R.riders[0];
      if (sh.time && rt >= endTime(a.trace)) { key = 'time'; html = `<div class="time fade">${fmtTime(a.value)}</div><div class="who fade">${esc(a.name)}</div>`; }
      if (sh.podium) {
        key = 'podium';
        html = `<div class="card fade"><h2>Mountain #${esc(cfg.dayNum || '')} · Podium</h2>${R.riders.slice(0, 3).map(r => `<div class="row r${r.rank}"><span class="rk">${r.rank}</span><span class="nm">${esc(r.name)}</span><span class="vl">${fmtTime(r.value)}</span></div>`).join('')}<div class="cta">Beat it → <b>${cta}</b></div></div>`;
      }
    } else if (R.video === 'daily-teaser') {
      if (sh.intro) { key = 'intro'; html = `<div class="big fade">Mountain #${esc(cfg.dayNum || '')}</div><div class="sub fade">${esc(world.theme.name)} · ${fmt(FIN)} m</div>`; }
      if (sh.label) { key = 'p' + sh.label; html = `<div class="trick fade">${esc(sh.label)}</div>`; }
      if (sh.challenge) {
        key = 'challenge';
        const b = cfg.best;
        html = `<div class="card fade">${b ? `<h2>Yesterday's best</h2><div class="row r1"><span class="rk">1</span><span class="nm">${esc(b.name)}</span><span class="vl">${fmtTime(b.value)}</span></div>` : ''}<div class="cta">Can you beat it? <b>${cta}</b></div></div>`;
      }
    } else {
      const v = R.view && R.view[0], rd = v && v.rd;
      if (rd) {
        key = 'e' + rd.rank + (sh.trick && rt >= sh.trickAt ? 't' : '');
        const dist = Math.round(Math.max(...rd.trace.s[1]));
        html = `<div class="card fade"><h2>Week ${esc(String(cfg.week || '').split('-W')[1] || '')} · #${rd.rank}</h2><div class="row r${rd.rank}"><span class="rk">${rd.rank}</span><span class="nm">${esc(rd.name)}</span><span class="vl">${fmt(rd.value)}</span></div><div class="sub">${fmt(dist)} m${rd.rank === 1 ? ` · Beat it → <b>${cta}</b>` : ''}</div></div>${sh.trick && rt >= sh.trickAt ? `<div class="trick fade" style="margin-top:calc(40*var(--u))">${esc(sh.trick)}</div>` : ''}`;
      }
    }
    if (!R.show && key !== R.overlayKey) { // cards: at the top in the endless video (the rider is in the middle), else at the bottom
      R.overlayKey = key;
      const into = R.video === 'endless-week' ? safe.top : safe.main;
      safe.top.innerHTML = safe.main.innerHTML = ''; into.innerHTML = html;
    }
    // the hook at the start and the subtitles of the voice-over
    const hk = cfg.hook && R.tv < cfg.hook.end ? cfg.hook.text : '';
    if (hk !== R.hookText) { R.hookText = hk; safe.hook.innerHTML = hk ? `<div class="hook fade">${esc(hk)}</div>` : ''; }
    const c = (cfg.captions || []).find(q => R.tv >= q.start && R.tv < q.end), ct = c ? c.text : '';
    if (ct !== R.capText) { R.capText = ct; safe.cap.innerHTML = ct ? `<div class="cap">${esc(ct)}</div>` : ''; }
  }
  window.__outskiRender = api;
  return api;
}

export { initReplay, poseAt, timeAtD, planDailyResult };
