// Performance check: plays today's daily in Chrome (real GPU, no frame cap) and reports the warm-up, the start of a run,
// frame times, draw calls, shaders compiled while riding and memory over several restarts. Once more with the CPU slowed
// down 4x, roughly a phone. `npm run perf`; GPU=0 renders in software, THROTTLE=n sets the slow-down, SECS the ride length.
import { chromium } from 'playwright-core';
import { execFileSync } from 'child_process';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'tests', '.out', 'debug.html'), SECS = +(process.env.SECS || 15);
execFileSync(process.execPath, ['build.mjs'], { cwd: root, env: { ...process.env, DEBUG: '1', OUT: out }, stdio: 'ignore' });
const server = http.createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(fs.readFileSync(out)); });
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const gl = process.env.GPU === '0' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'];
const browser = await chromium.launch({ channel: process.env.CHROME_PATH ? undefined : 'chrome', executablePath: process.env.CHROME_PATH, args: [...gl, '--disable-gpu-vsync', '--disable-frame-rate-limit', '--enable-precise-memory-info'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', e => console.log('PAGE ERROR', e.message));
await page.addInitScript(() => localStorage.setItem('dd2:name', 'Tester'));
await page.goto(`http://127.0.0.1:${server.address().port}/#debug`);
await page.waitForFunction(() => window.__dd);
const cdp = await page.context().newCDPSession(page);
const ev = (fn, a) => page.evaluate(fn, a);

console.log('GPU:', await ev(() => { const g = __dd.renderer.getContext(), e = g.getExtension('WEBGL_debug_renderer_info'); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : '?'; }));
console.log(await ev(async () => {
  const raf = () => new Promise(ok => requestAnimationFrame(ok));
  let worst = 0, on = true, prev = performance.now();
  (async () => { while (on) { await raf(); const n = performance.now(); worst = Math.max(worst, n - prev); prev = n; } })();
  const t0 = performance.now(); await __dd.warm(); on = false;
  return `warm-up in the start screen: ${(performance.now() - t0).toFixed(0)} ms, ${__dd.renderer.info.programs.length} shaders, slowest start-screen frame meanwhile ${worst.toFixed(0)} ms`;
}));

async function ride(label, throttle) {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  const r = await ev(async secs => {
    const R = __dd.renderer, raf = () => new Promise(ok => requestAnimationFrame(ok));
    const t0 = performance.now(); __dd.start('daily'); const tStart = performance.now() - t0;
    let p = performance.now(), first = 0; for (let k = 0; k < 5; k++) { await raf(); const n = performance.now(); first = Math.max(first, n - p); p = n; }
    __dd.god();
    // weave left / right with a hop now and then, like a player
    const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code }));
    let k = 0; const iv = setInterval(() => { k++; const on = k % 8 < 4 ? 'ArrowLeft' : 'ArrowRight'; key('keyup', on === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft'); key('keydown', on); if (k % 9 === 0) { key('keydown', 'Space'); setTimeout(() => key('keyup', 'Space'), 80); } }, 400);
    const dts = [], calls = [], tris = [], prog0 = R.info.programs.length; let last = performance.now();
    const end = last + secs * 1000;
    while (performance.now() < end) { await raf(); const n = performance.now(); dts.push(n - last); last = n; calls.push(R.info.render.calls); tris.push(R.info.render.triangles); }
    clearInterval(iv); key('keyup', 'ArrowLeft'); key('keyup', 'ArrowRight'); __dd.ungod();
    const s = [...dts].sort((a, b) => a - b), q = f => s[Math.min(s.length - 1, Math.floor(f * s.length))].toFixed(1), avg = a => a.reduce((x, y) => x + y, 0) / a.length;
    return { tStart: tStart.toFixed(0), first: first.toFixed(0), fps: (1000 / avg(dts)).toFixed(0), p50: q(0.5), p95: q(0.95), p99: q(0.99), max: s[s.length - 1].toFixed(0), over33: s.filter(x => x > 33.4).length, n: s.length,
      calls: avg(calls).toFixed(0), tris: (avg(tris) / 1000).toFixed(0), compiled: R.info.programs.length - prog0, d: Math.round(__dd.st.d) };
  }, SECS);
  console.log(`\n== ${label} ==\nstart(): ${r.tStart} ms, slowest of the first 5 frames ${r.first} ms`);
  console.log(`${r.fps} fps over ${r.n} frames (${r.d} m): frame ms p50 ${r.p50} p95 ${r.p95} p99 ${r.p99} max ${r.max}, ${r.over33} frames over 33 ms`);
  console.log(`${r.calls} draw calls, ${r.tris}k triangles per frame; shaders compiled while riding: ${r.compiled}`);
}
await ride('daily run, full speed', 1);
await ride(`daily run, CPU slowed down ${process.env.THROTTLE || 4}x (about a phone)`, +(process.env.THROTTLE || 4));
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

const rows = await ev(async () => {
  const lines = [];
  for (let k = 0; k < 6; k++) {
    __dd.start(k % 2 ? 'endless' : 'daily'); __dd.god(); __dd.step(60 * 20); await new Promise(r => setTimeout(r, 300)); __dd.ungod();
    const m = __dd.renderer.info.memory;
    lines.push(`run ${k + 1}: heap ${performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : '?'} MB, ${m.geometries} geometries, ${m.textures} textures, ${__dd.scene.children.length} scene objects`);
  }
  return lines;
});
console.log('\n== memory over restarts (20 s each, should stay flat) ==\n' + rows.join('\n'));
await browser.close(); server.close();
