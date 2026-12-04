// Phase-0-Probe (Wegwerf-Messung, nicht Teil von CI).
// Aufruf: cd game && DEBUG=1 OUT=/tmp/p/debug.html node build.mjs && node ../docs/video-pipeline/phase0-probe.mjs "$PWD" /tmp/p/debug.html
// GPU=1 misst mit Hardware-GPU statt SwiftShader (CI hat keine GPU).
import http from 'http';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
const [gameDir, html] = process.argv.slice(2);
const { chromium } = await import(pathToFileURL(path.join(gameDir, 'node_modules/playwright-core/index.mjs')).href);

const server = http.createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(fs.readFileSync(html)); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/#debug`;
const mode = process.env.GPU ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({ channel: 'chrome', args: mode });

async function openPage(viewport) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on('pageerror', e => console.log('pageerror', e.message));
  await page.addInitScript(() => {
    localStorage.setItem('dd2:name', 'Probe');
    // frame budget: the game's requestAnimationFrame loop only runs while __budget > 0
    const orig = window.requestAnimationFrame.bind(window); window.__raf = orig;
    window.__budget = Infinity;
    window.requestAnimationFrame = cb => orig(function tick(t) { if (window.__budget <= 0) return orig(tick); window.__budget--; const t0 = performance.now(); cb(t); if (window.__dd && window.__finish) window.__dd.renderer.getContext().finish(); window.__cbMs = performance.now() - t0; });
  });
  await page.goto(url);
  await page.waitForFunction(() => window.__dd);
  return page;
}

// ---------- 1. determinism ----------
const page = await openPage({ width: 540, height: 960 });
await page.evaluate(() => {
  const D = window.__dd;
  // start a run and run exactly the one frame that ends the (skipped) intro: same start state every time
  window.startExact = async (m, seed) => {
    window.__budget = 0; await new Promise(r => setTimeout(r, 50));
    D.start(m, seed); window.__budget = 1;
    for (let k = 0; k < 200 && D.phase !== 'play'; k++) await new Promise(r => setTimeout(r, 10));
    await new Promise(r => setTimeout(r, 50));
    D.ensure();
    return { phase: D.phase, budget: window.__budget, t: D.st.t, v: D.st.v };
  };
  const snap = s => ({ x: s.x, d: s.d, yOff: s.yOff, v: s.v, t: s.t, th: s.th, finished: s.finished, finishMs: s.finishMs, coins: s.coins, crashN: s.crashN || 0, bonus: s.bonus, rec: s.rec.length, recHash: s.rec.reduce((h, v, i) => (h * 31 + Math.round(v * 100) * (i + 1)) % 1e9, 7) });
  window.snap = snap;
  // record: lane-following bot with seeded random hops and trick inputs; returns the inputs it used
  window.recordRun = (lane, rseed, ensureEvery) => {
    const s = D.st; let a = rseed >>> 0; const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const inputs = [];
    for (let n = 0; n < 60 * 150 && D.phase === 'play' && !s.finished; n++) {
      if (n % ensureEvery === 0) D.ensure();
      const look = s.d + 6 + s.v * 0.4, want = Math.atan2(D.laneX(lane, look) - s.x, look - s.d);
      let inp = { steer: s.air && s.rampAir ? 0 : Math.max(-1, Math.min(1, (want - s.th) * 4)), jump: !s.air && (rnd() < 0.0015 || [...D.chunks.values()].some(c => c.animals.some(q => q.d - s.d > 0 && q.d - s.d < 2 + s.v * 0.35 && Math.abs(q.x - s.x) < 3))), flip: 0 };
      inp.steer = Math.round(inp.steer * 1000) / 1000; // keyboard is -1/0/1, keep it simple but non-trivial
      inputs.push(inp);
      D.drive(1, () => inp);
    }
    return { inputs, end: snap(s), phase: D.phase };
  };
  window.replayRun = (inputs, ensureEvery) => {
    const s = D.st;
    for (let n = 0; n < inputs.length && D.phase === 'play' && !s.finished; n++) { if (n % ensureEvery === 0) D.ensure(); D.drive(1, () => inputs[n]); }
    return { end: snap(s), phase: D.phase };
  };
});

const results = [];
for (const [seed, lane, rs] of [['2026-12-03/2', 0, 1], ['2026-12-03/2', 1, 2], ['2026-12-01/2', 0, 3], ['probe-x', 1, 4]]) {
  const st0 = await page.evaluate(([s]) => startExact('daily', s), [seed]);
  const rec = await page.evaluate(([l, r]) => recordRun(l, r, 30), [lane, rs]);
  await page.evaluate(([s]) => startExact('daily', s), [seed]);
  const rep1 = await page.evaluate(([inp]) => replayRun(inp, 30), [rec.inputs]);
  await page.evaluate(([s]) => startExact('daily', s), [seed]);
  const rep2 = await page.evaluate(([inp]) => replayRun(inp, 7), [rec.inputs]); // other chunk-loading cadence
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  results.push({ seed, lane, steps: rec.inputs.length, start: st0, end: rec.end, phase: rec.phase, replaySame: same(rec.end, rep1.end), replayOtherEnsureSame: same(rec.end, rep2.end), rep1: same(rec.end, rep1.end) ? undefined : rep1.end, rep2: same(rec.end, rep2.end) ? undefined : rep2.end });
}
// frame-rate independence: the same steps, but driven by the real frame loop (keys) is not testable without keys,
// so instead check: does the real loop at different frame rates produce the same steps? (it always calls step(STEP))
console.log(JSON.stringify(results, null, 1));
await page.close();

// ---------- 2. render cost per frame at 1080x1920 ----------
for (const [w, h] of [[1080, 1920], [720, 1280]]) {
  const p = await openPage({ width: w, height: h });
  await p.evaluate(() => { window.__dd.start('daily', '2026-12-03/2'); });
  await p.waitForFunction(() => window.__dd.phase === 'play');
  await p.evaluate(() => { window.__dd.god(); window.__budget = 0; window.__finish = true; });
  // (a) pure frames: run 60 frames one by one, each one awaited
  const renderMs = await p.evaluate(async () => {
    const times = [];
    for (let k = 0; k < 60; k++) {
      const t0 = performance.now();
      window.__budget = 1;
      await new Promise(r => window.__raf(() => window.__raf(() => r()))); // our wrapper: resolves on the next real frame
      window.__dd.renderer.getContext().finish();
      times.push(window.__cbMs);
    }
    times.sort((a, b) => a - b); return { median: times[30], p90: times[54] };
  });
  // (b) frame + screenshot (PNG / JPEG) through CDP, as the pipeline would grab frames
  const cdp = await p.context().newCDPSession(p);
  const shot = {};
  for (const format of ['png', 'jpeg']) {
    const t0 = Date.now(); let bytes = 0;
    for (let k = 0; k < 20; k++) {
      await p.evaluate(async () => { window.__budget = 1; await new Promise(r => window.__raf(() => window.__raf(() => r()))); });
      const r = await cdp.send('Page.captureScreenshot', { format, quality: format === 'jpeg' ? 92 : undefined });
      bytes += r.data.length * 0.75;
    }
    shot[format] = { msPerFrame: Math.round((Date.now() - t0) / 20), kbPerFrame: Math.round(bytes / 20 / 1024) };
  }
  // (c) frame + raw RGBA readback in the page (gl.readPixels in the same task as the render, no transfer to Node)
  const raw = await p.evaluate(async () => {
    const gl = window.__dd.renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, buf = new Uint8Array(W * H * 4);
    const orig = window.__dd.renderer.render.bind(window.__dd.renderer);
    let rb = 0;
    window.__dd.renderer.render = (s, c) => { orig(s, c); const t = performance.now(); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf); rb += performance.now() - t; };
    const t0 = performance.now();
    for (let k = 0; k < 20; k++) { window.__budget = 1; await new Promise(r => window.__raf(() => window.__raf(() => r()))); }
    window.__dd.renderer.render = orig;
    return { msPerFrame: Math.round((performance.now() - t0) / 20), readPixelsMs: Math.round(rb / 20), mbPerFrame: +(buf.length / 1048576).toFixed(1) };
  });
  console.log(JSON.stringify({ size: `${w}x${h}`, gpu: !!process.env.GPU, cpus: (await import('os')).cpus().length, renderMs, shot, raw }));
  await p.close();
}
await browser.close(); server.close();
