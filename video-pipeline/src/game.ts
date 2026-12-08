// The game, used two ways: mocks.js bundled for Node (the mock riders), and the built game in headless Chrome in replay
// mode (?replay=1, window.__outskiRender) for the bot rides and the frames.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { chromium, type Browser, type Page, type CDPSession } from 'playwright-core';
import type { Mode, Rider, Trace } from './board.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..');
export const GAME = path.join(ROOT, 'game');
const CACHE = path.join(HERE, '..', '.cache');

// ---------- mocks.js in Node ----------
interface MocksModule {
  mockRows(mode: Mode, key: string, share: number): { name: string; value: number; mock: boolean }[];
  withMocks<T extends { name: string; value: number }>(mode: Mode, real: T[], mocksNow: { name: string; value: number }[]): T[];
  mockRoster(mode: Mode, key: string): { name: string; final: number; arrive: number; grow: number }[];
  dailySeed(day: string): string;
}
let _mocks: Promise<MocksModule> | null = null;
export function mocks(): Promise<MocksModule> {
  _mocks ||= (async () => {
    const out = path.join(CACHE, 'mocks.mjs');
    await build({ entryPoints: [path.join(GAME, 'src', 'mocks.js')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error' });
    return import(pathToFileURL(out).href + '?' + fs.statSync(out).mtimeMs) as Promise<MocksModule>;
  })();
  return _mocks;
}

// ---------- the built game in headless Chrome ----------
export function buildGame(): string {
  const out = path.join(CACHE, 'game', 'index.html');
  execFileSync(process.execPath, ['build.mjs'], { cwd: GAME, env: { ...process.env, DEBUG: '', OUT: out, ADS_CLIENT: '' }, stdio: 'pipe' });
  return out;
}

export interface GamePage { page: Page; cdp: CDPSession; close(): Promise<void>; }

/** Opens the game in replay mode at width x height (the video is scaled up afterwards). */
export async function openReplay(html: string, width: number, height: number): Promise<GamePage> {
  // the page plus the files next to it (self-hosted fonts from game/public)
  const dir = path.dirname(html), types: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.woff2': 'font/woff2', '.js': 'text/javascript', '.txt': 'text/plain' };
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url || '/', 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.resolve(dir, rel);
    if (!file.startsWith(path.resolve(dir)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; res.end(); return; }
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  // no GPU on CI runners: SwiftShader (GPU=1 uses the real one)
  const args = process.env.GPU ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  const browser: Browser = await chromium.launch(process.env.CHROME_PATH ? { args, executablePath: process.env.CHROME_PATH } : { args, channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  // the game asks the backend for its version on load: answer "no backend" right away (offline mode is fine here)
  await page.route('**/api/**', r => r.fulfill({ status: 404, body: '' }));
  await page.goto(`http://127.0.0.1:${port}/?replay=1`);
  await page.waitForFunction(() => (window as any).__outskiRender, null, { timeout: 60_000 });
  if (errors.length) throw new Error('game errors: ' + errors.join('; '));
  const cdp = await page.context().newCDPSession(page);
  return { page, cdp, async close() { await browser.close(); server.close(); } };
}

/** Bot rides for every rider without a usable trace (mocks, and real riders without one). */
export async function simulate(g: GamePage, riders: Rider[], mode: Mode, opts: { key: string; mapSeed?: string; log?: (s: string) => void }): Promise<void> {
  const t0 = Date.now(), todo = riders.filter(r => !r.trace);
  for (const [i, r] of todo.entries()) {
    const o = mode === 'daily'
      ? { seed: `${opts.key}:${r.name}`, mapSeed: opts.mapSeed, mode, target: r.value / 1000 }
      : { seed: `${opts.key}:${r.name}`, mapSeed: await g.page.evaluate(([n, w]) => (window as any).__outskiRender.botEndlessSeed(n, w), [r.name, opts.key]), mode, target: r.value };
    r.trace = await g.page.evaluate(o => (window as any).__outskiRender.simulateRider(o), o) as Trace;
    delete r.trace.info; // the log of every ride is big
    if (opts.log && (i % 10 === 9 || i === todo.length - 1)) opts.log(`  ${i + 1}/${todo.length} bots ridden (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  }
}

export interface RenderInfo { duration: number; fps: number; shots: { type: string; start: number; dur: number; label: string | null; rider?: number | null }[]; highlights: unknown[]; facts: Record<string, any>; }

export async function initVideo(g: GamePage, config: Record<string, unknown>): Promise<RenderInfo> {
  return g.page.evaluate(c => (window as any).__outskiRender.init(c), config) as Promise<RenderInfo>;
}

/** Steps through the video; each frame (JPEG, canvas + overlays) goes to onFrame. */
export async function renderFrames(g: GamePage, info: RenderInfo, onFrame: (jpeg: Buffer, i: number) => Promise<void> | void, log?: (s: string) => void): Promise<number> {
  const frames = Math.round(info.duration * info.fps), t0 = Date.now();
  for (let i = 0; i < frames; i++) {
    await g.page.evaluate(() => (window as any).__outskiRender.step());
    const shot = await g.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
    await onFrame(Buffer.from(shot.data, 'base64'), i);
    if (log && (i % 60 === 59 || i === frames - 1)) {
      const s = (Date.now() - t0) / 1000;
      log(`  ${i + 1}/${frames} frames (${(s / (i + 1)).toFixed(2)} s/frame, ~${Math.round(s / (i + 1) * (frames - i - 1))} s left)`);
    }
  }
  return frames;
}
