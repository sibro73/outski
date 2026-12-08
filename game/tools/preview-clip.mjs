// Gameplay preview clip (e.g. for CrazyGames: 15-20 s, 1920x1080 and 1080x1920): a bot (bot.js, __dd.autopilot) rides
// today's daily in the debug build, invincible, and every frame is saved as a JPEG, exactly 1/30 s of game time apart
// (the game loop is driven by hand, so slow rendering never shows). Needs Chrome; uses the real GPU.
//   node tools/preview-clip.mjs OUTDIR WIDTH HEIGHT SECONDS [BOT_SEED] [SKIP_SECONDS]
//   ffmpeg -framerate 30 -i OUTDIR/frames-WxH/%04d.jpg -c:v libx264 -crf 18 -pix_fmt yuv420p -movflags +faststart clip.mp4
// The daily run takes ~48 s; SKIP_SECONDS 29 with 20 s ends right after the finish line.
import { chromium } from 'playwright-core';
import { execFileSync } from 'child_process';
import http from 'http'; import fs from 'fs'; import path from 'path';
const [OUTDIR, W, H, SECS, SEED, SKIP] = [process.argv[2], +process.argv[3], +process.argv[4], +process.argv[5], process.argv[6] || 'clip-a', +(process.argv[7] || 0)];
const site = path.join(OUTDIR, 'site'), frames = path.join(OUTDIR, `frames-${W}x${H}`);
fs.rmSync(frames, { recursive: true, force: true }); fs.mkdirSync(frames, { recursive: true });
execFileSync(process.execPath, ['build.mjs'], { env: { ...process.env, DEBUG: '1', OUT: path.join(site, 'index.html'), ADS_CLIENT: '' }, stdio: 'inherit' });
const types = { '.html': 'text/html', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => { let u = decodeURIComponent(req.url.split(/[?#]/)[0]); if (u === '/') u = '/index.html'; const f = path.join(site, u); if (!fs.existsSync(f)) { res.statusCode = 404; return res.end(); } res.setHeader('Content-Type', types[path.extname(f)] || 'application/octet-stream'); res.end(fs.readFileSync(f)); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const b = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.route('**/api/**', r => r.fulfill({ status: 404, body: '' })); // offline, nothing is submitted
await p.addInitScript(() => { localStorage.setItem('dd2:name', 'Preview'); localStorage.setItem('dd2:tutorial', '1'); });
await p.goto(`http://127.0.0.1:${server.address().port}/#debug`);
await p.waitForFunction(() => window.__dd);
await p.evaluate(async () => { const D = __dd; D.quality(0); await D.warm(); });
await p.addStyleTag({ content: 'body>div[style*="ui-monospace"]{display:none!important}' }); // the debug fps counter
// from here on the game loop only runs when we say so, with exactly 1/30 s per frame (requestAnimationFrame queued)
await p.evaluate(() => { let t = performance.now(), q = []; window.requestAnimationFrame = cb => (q.push(cb), q.length);
  window.__tick = ms => { t += ms; const run = q; q = []; for (const cb of run) cb(t); }; });
const tick = () => p.evaluate(ms => window.__tick(ms), 1000 / 30);
await p.evaluate(seed => { const D = __dd; D.autopilot(seed); D.start('daily'); D.god(); }, SEED);
const FR = 1000 / 30;
for (let k = 0; k < 400; k++) { await tick(); if (await p.evaluate(() => __dd.phase === 'play')) break; }
for (let k = 0; k < SKIP * 30; k++) await tick(); // skip the first seconds
const N = Math.round(SECS * 30), t0 = Date.now();
for (let i = 0; i < N; i++) {
  await tick();
  await p.screenshot({ path: path.join(frames, String(i).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 93 });
  if (i % 150 === 149) console.log(`${i + 1}/${N} frames, ${((Date.now() - t0) / (i + 1)).toFixed(0)} ms/frame, d=${await p.evaluate(() => Math.round(__dd.st.d))} m, phase=${await p.evaluate(() => __dd.phase)}, run time ${await p.evaluate(() => __dd.st.t.toFixed(1))} s`);
}
console.log('errors:', errs);
await b.close(); server.close();
