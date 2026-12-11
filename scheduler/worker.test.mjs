// node --test scheduler/worker.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { POSTS, handle, postDue, zurichHour } from './worker.js';

function kv() {
  const m = new Map();
  return {
    m,
    async get(k, type) { const v = m.get(k); if (v === undefined) return null; return type === 'json' ? JSON.parse(v) : v; },
    async put(k, v) { m.set(k, v); },
  };
}
// fake fetch: records calls, answers Instagram/GitHub/Telegram
function fakeFetch(answers = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET' });
    const u = new URL(url);
    const j = (o, status = 200) => new Response(JSON.stringify(o), { status });
    if (u.host === 'api.github.com') return new Response(null, { status: 204 });
    if (u.host === 'api.telegram.org') return j({ ok: true });
    if (u.pathname === '/refresh_access_token') return j({ access_token: 'fresh' });
    if (u.pathname.endsWith('/me/media')) return answers.media ? answers.media() : j({ id: 'c1' });
    if (u.pathname.endsWith('/me/media_publish')) return j({ id: 'm1' });
    if (u.pathname.endsWith('/c1')) return j({ status_code: answers.status ? answers.status() : 'FINISHED' });
    throw new Error(`unexpected ${url}`);
  };
  return calls;
}
const at = (iso) => new Date(iso); // UTC; Zurich is +1 in December
const noSleep = { sleep: async () => {} };

test('zurich hour', () => {
  assert.equal(zurichHour(at('2026-12-11T05:00:00Z')), 6);
  assert.equal(zurichHour(at('2026-07-11T05:00:00Z')), 7);
});

test('upload needs the token, the video is served publicly with ranges', async () => {
  const env = { VIDEOS: kv(), UPLOAD_TOKEN: 'sec' };
  const put = (auth, body = new Uint8Array([1, 2, 3, 4, 5])) => handle(new Request('https://w/upload/2026-12-11/room.mp4', { method: 'PUT', headers: auth ? { Authorization: `Bearer ${auth}` } : {}, body }), env);
  assert.equal((await put()).status, 401);
  assert.equal((await put('wrong')).status, 401);
  assert.equal((await put('sec')).status, 200);
  assert.equal((await handle(new Request('https://w/upload/2026-12-11/evil.mp4', { method: 'PUT', headers: { Authorization: 'Bearer sec' }, body: 'x' }), env)).status, 404);
  const r = await handle(new Request('https://w/v/2026-12-11/room.mp4'), env);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Content-Type'), 'video/mp4');
  assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [1, 2, 3, 4, 5]);
  const part = await handle(new Request('https://w/v/2026-12-11/room.mp4', { headers: { Range: 'bytes=1-2' } }), env);
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('Content-Range'), 'bytes 1-2/5');
  assert.deepEqual([...new Uint8Array(await part.arrayBuffer())], [2, 3]);
  assert.equal((await handle(new Request('https://w/v/2026-12-11/room.txt'), env)).status, 404);
  assert.equal((await handle(new Request('https://w/v/2026-12-12/room.mp4'), env)).status, 404);
});

async function withVideos(slots, day = '2026-12-11') {
  const env = { VIDEOS: kv(), IG_TOKEN: 'tok' };
  for (const s of slots) { await env.VIDEOS.put(`v:${day}:${s}.mp4`, new ArrayBuffer(8)); await env.VIDEOS.put(`v:${day}:${s}.txt`, `caption ${s}`); }
  return env;
}

test('posts the slot of the hour once, with its caption', async () => {
  const env = await withVideos(POSTS.map(p => p.slot)), calls = fakeFetch();
  assert.equal(await postDue(env, at('2026-12-11T06:00:00Z'), 'https://w', noSleep), null); // 07:00, nothing due
  assert.equal(await postDue(env, at('2026-12-11T07:00:00Z'), 'https://w', noSleep), 'mountain-pov');
  const create = new URL(calls.find(c => c.url.includes('/me/media?')).url);
  assert.equal(create.searchParams.get('media_type'), 'REELS');
  assert.equal(create.searchParams.get('video_url'), 'https://w/v/2026-12-11/mountain-pov.mp4');
  assert.equal(create.searchParams.get('caption'), 'caption mountain-pov');
  assert.equal(create.searchParams.get('access_token'), 'fresh'); // refreshed on the first use
  assert.equal(await postDue(env, at('2026-12-11T08:00:00Z'), 'https://w', noSleep), null); // already posted
  assert.equal(await postDue(env, at('2026-12-11T11:00:00Z'), 'https://w', noSleep), 'race-recap');
  assert.equal(await postDue(env, at('2026-12-11T17:00:00Z'), 'https://w', noSleep), 'room');
  assert.equal(calls.filter(c => c.url.includes('media_publish')).length, 3);
});

test('a late video is posted the next hour; a missed slot is caught up', async () => {
  const env = await withVideos([]), calls = fakeFetch();
  assert.equal(await postDue(env, at('2026-12-11T07:00:00Z'), 'https://w', noSleep), null);
  await env.VIDEOS.put('v:2026-12-11:mountain-pov.mp4', new ArrayBuffer(8));
  assert.equal(await postDue(env, at('2026-12-11T08:00:00Z'), 'https://w', noSleep), 'mountain-pov');
  assert.equal(calls.filter(c => c.url.includes('media_publish')).length, 1);
});

test('a failing post is tried 3 times a day, then given up', async () => {
  const env = await withVideos(['mountain-pov']);
  fakeFetch({ status: () => 'ERROR' });
  for (let h = 7; h < 10; h++) await assert.rejects(postDue(env, at(`2026-12-11T0${h}:00:00Z`), 'https://w', noSleep), /Instagram mountain-pov \(try \d\/3\)/);
  assert.equal(await postDue(env, at('2026-12-11T10:00:00Z'), 'https://w', noSleep), null);
});

test('scheduled: starts the workflows and posts; a failed post goes to Telegram', async () => {
  const env = { ...(await withVideos(['mountain-pov'])), GITHUB_TOKEN: 'g', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1' };
  let calls = fakeFetch();
  await worker.scheduled({ scheduledTime: at('2026-12-11T05:00:00Z').getTime() }, env); // 06:00: render
  assert.equal(calls.filter(c => c.url.includes('video-render.yml')).length, 1);
  calls = fakeFetch({ media: () => new Response(JSON.stringify({ error: { message: 'bad video' } }), { status: 400 }) });
  await assert.rejects(worker.scheduled({ scheduledTime: at('2026-12-11T07:00:00Z').getTime() }, env), /bad video/);
  assert.equal(calls.filter(c => c.url.includes('api.telegram.org')).length, 1);
});
