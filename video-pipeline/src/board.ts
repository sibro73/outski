// fetch-data: the leaderboard of a day / week from the backend (real riders with their traces), plus the mock riders
// the players saw (game/src/mocks.js, bundled for Node), merged the way the game merges them.
import { gunzipSync } from 'node:zlib';
import { mocks } from './game.ts';

export type Mode = 'daily' | 'endless';

/** A run trace (game/src/trace.js), unpacked: channels [x, d, h, yaw, pitch, roll] in metres / radians. */
export interface Trace {
  v?: number; hz: number; n: number; seed: string; mode: string; version?: number;
  s: number[][]; ev: [number, string, (string | number)?][];
  bot?: boolean; info?: unknown;
}

export interface Rider {
  rank: number; name: string; value: number; isFake: boolean;
  trace?: Trace;          // real riders with a plausible trace; bots get theirs from the simulation
  suspect?: string | null;
}

export interface BackendBoard {
  mode: Mode; key: string; seed: string | null; version: number; finishM: number | null;
  entries: { rank: number; playerId: string; name: string; value: number; isFake: boolean;
    trace: { runId: string; seed: string; version: number; suspect: string | null; data: string } | null }[];
}

/** base64 gzip JSON from the game -> absolute values. */
export function decodeTrace(b64: string): Trace {
  const p = JSON.parse(gunzipSync(Buffer.from(b64, 'base64')).toString('utf8'));
  return { ...p, s: p.s.map((ch: number[]) => { let a = 0; return ch.map(dv => (a += dv) / 100); }) };
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function fetchTimeout(url: string, init: RequestInit = {}, ms = 20_000): Promise<Response> {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctl.signal }); } finally { clearTimeout(t); }
}

/** The free Render service sleeps: ping the health check until it answers (up to `wakeS` seconds). */
export async function wakeBackend(base: string, wakeS = 90, log = console.log): Promise<void> {
  const until = Date.now() + wakeS * 1000;
  for (let k = 1; ; k++) {
    try {
      const r = await fetchTimeout(`${base}/actuator/health`, {}, 15_000);
      if (r.ok) return;
      log(`  backend answered ${r.status}, waiting …`);
    } catch (e) {
      log(`  backend not awake yet (${(e as Error).name}), waiting …`);
    }
    if (Date.now() > until) throw new Error(`backend ${base} did not wake up within ${wakeS} s`);
    await sleep(Math.min(5000, 1000 * k));
  }
}

export async function fetchBoard(base: string, token: string, mode: Mode, key: string): Promise<BackendBoard> {
  const url = `${base}/api/video/${mode}/${encodeURIComponent(key)}`;
  let last: unknown;
  for (let k = 0; k < 3; k++) {
    try {
      const r = await fetchTimeout(url, { headers: { 'X-Video-Token': token } }, 30_000);
      if (r.status === 401 || r.status === 404) throw Object.assign(new Error(`${url}: ${r.status} (VIDEO_API_TOKEN wrong or not set on the server)`), { fatal: true });
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return await r.json() as BackendBoard;
    } catch (e) {
      if ((e as { fatal?: boolean }).fatal) throw e;
      last = e;
      await sleep(3000 * (k + 1));
    }
  }
  throw last;
}

/**
 * The final board of a day (share = 1: every mock at its end-of-day value) or week: real riders plus the mocks they did
 * not overwrite, top 100, ranked. Real riders keep their trace unless it is missing or suspect.
 */
export async function mergeBoard(mode: Mode, key: string, real: BackendBoard['entries'], share = 1): Promise<Rider[]> {
  const M = await mocks();
  const realRows = real.map(e => ({ name: e.name, value: e.value, me: false, mock: false, src: e }));
  const merged: { name: string; value: number; mock?: boolean; src?: BackendBoard['entries'][number] }[] =
    M.withMocks(mode, realRows, M.mockRows(mode, key, share));
  return merged.slice(0, 100).map((r, i) => {
    const src = r.src;
    const ok = src && src.trace && !src.trace.suspect;
    return { rank: i + 1, name: r.name, value: Math.round(r.value), isFake: !src, trace: ok ? { ...decodeTrace(src!.trace!.data), seed: src!.trace!.seed } : undefined, suspect: src?.trace?.suspect ?? null };
  });
}
