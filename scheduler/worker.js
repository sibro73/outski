// Cloudflare Worker: the clock of the daily jobs, and the Instagram poster.
// GitHub's own schedule was hours late (07:00 videos came at 16:00), Cloudflare cron triggers run on time. Every hour
// at :00 (UTC) it checks the time in Zurich and starts the GitHub workflows through the API (workflow_dispatch):
//   06:00  video-render.yml  (morning=true: recap of yesterday, POV and race room of today, endless on Mondays; ~20 min)
//          the render jobs upload each video here (PUT /upload/<day>/<slot>.mp4|.txt, into KV for 4 days)
//   07:00  video-deliver.yml (sends those videos to Telegram) and daily-players.yml (real players of yesterday)
// Instagram (Reels, 3 a day, see POSTS): at each posting hour, and every later hour until it worked, the video of that
// slot is posted. Instagram fetches it from GET /v/<day>/<slot>.mp4 (public).
// Secrets: GITHUB_TOKEN (fine-grained, "Actions: Read and write"), UPLOAD_TOKEN (the render jobs use it, also a GitHub
// repo secret), IG_TOKEN (Instagram API with Instagram Login; refreshed here every week, the newest is kept in KV).
// Optional: TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID (a message when a post fails). KV binding: VIDEOS. Setup: README.md.

const REPO = 'sibro73/outski';
const JOBS = {
  6: [['video-render.yml', { type: 'all', morning: 'true' }]],
  7: [['video-deliver.yml', {}], ['daily-players.yml', {}]],
};
// Zurich hour → the slot posted then (the render jobs upload under these names)
export const POSTS = [
  { hour: 8, slot: 'mountain-pov' },
  { hour: 12, slot: 'race-recap' },
  { hour: 18, slot: 'room' },
];
const LAST_HOUR = 22; // a slot that did not work by then is given up for the day
const IG = 'https://graph.instagram.com';
const IG_V = '/v23.0';
const TRIES = 3; // failed posts of a slot per day before it is given up (each failure is reported)
const KEEP = 4 * 24 * 3600; // seconds a video stays in KV
const SLOTS = new Set(['race-recap', 'mountain-pov', 'room', 'endless-tricks']);

function zurich(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(date).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
export function zurichHour(date) { return zurich(date).hour; }

async function dispatch(env, workflow, inputs) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${workflow}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'outski-scheduler',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ref: 'main', inputs }),
  });
  if (r.status !== 204) throw new Error(`${workflow}: GitHub ${r.status} ${await r.text()}`);
  console.log(`started ${workflow}`);
}

// ---------- Instagram ----------
async function ig(method, path, params) {
  const r = await fetch(`${IG}${path.startsWith('/refresh') ? '' : IG_V}${path}?${new URLSearchParams(params)}`, { method });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`Instagram ${path}: ${r.status} ${j.error?.message || JSON.stringify(j).slice(0, 200)}`);
  return j;
}

// the long-lived token lasts 60 days; refreshed once a week, the new one is kept in KV (with the end of the secret it
// came from: a new IG_TOKEN secret wins over the kept one)
async function token(env, now) {
  if (!env.IG_TOKEN) throw new Error('no IG_TOKEN');
  const from = env.IG_TOKEN.slice(-12);
  let saved = await env.VIDEOS.get('ig:token', 'json');
  if (saved?.from !== from) saved = null;
  const t = saved?.token || env.IG_TOKEN;
  if (!saved || now - saved.at > 7 * 24 * 3600e3) {
    try {
      const j = await ig('GET', '/refresh_access_token', { grant_type: 'ig_refresh_token', access_token: t });
      await env.VIDEOS.put('ig:token', JSON.stringify({ token: j.access_token, at: now, from }));
      return j.access_token;
    } catch (e) { console.log(`token refresh failed: ${e.message}`); }
  }
  return t;
}

export async function postReel(env, { videoUrl, caption, now, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const t = await token(env, now);
  const { id } = await ig('POST', '/me/media', { media_type: 'REELS', video_url: videoUrl, caption, share_to_feed: 'true', access_token: t });
  // Instagram downloads and processes the video: usually under a minute
  for (let i = 0; ; i++) {
    const { status_code, status } = await ig('GET', `/${id}`, { fields: 'status_code,status', access_token: t });
    if (status_code === 'FINISHED') break;
    if (status_code === 'ERROR' || status_code === 'EXPIRED') throw new Error(`Instagram processing: ${status_code} ${status || ''}`);
    if (i >= 30) throw new Error('Instagram processing: still not done after 7 min'); // also: a free Worker may make 50 requests per run
    await sleep(15_000);
  }
  const { id: media } = await ig('POST', '/me/media_publish', { creation_id: id, access_token: t });
  return media;
}

// the slots due by this hour that are not posted yet; one per run (each takes a minute or two)
export async function postDue(env, date, origin, opts = {}) {
  const { day, hour } = zurich(date);
  if (hour > LAST_HOUR) return null;
  for (const { hour: h, slot } of POSTS) {
    if (h > hour) continue;
    const done = `ig:posted:${day}:${slot}`;
    if (await env.VIDEOS.get(done)) continue;
    const triesKey = `ig:tries:${day}:${slot}`, tries = Number(await env.VIDEOS.get(triesKey)) || 0;
    if (tries >= TRIES) continue;
    const video = await env.VIDEOS.get(`v:${day}:${slot}.mp4`, 'arrayBuffer');
    if (!video) { console.log(`instagram: no ${slot} video for ${day} yet`); continue; }
    const caption = (await env.VIDEOS.get(`v:${day}:${slot}.txt`)) || 'outski.ch';
    await env.VIDEOS.put(triesKey, String(tries + 1), { expirationTtl: KEEP });
    const media = await postReel(env, { videoUrl: `${origin}/v/${day}/${slot}.mp4`, caption, now: date.getTime(), ...opts })
      .catch(e => { throw new Error(`Instagram ${slot} (try ${tries + 1}/${TRIES}): ${e.message}`); });
    await env.VIDEOS.put(done, String(media), { expirationTtl: KEEP });
    console.log(`instagram: posted ${slot} for ${day} (${media})`);
    return slot;
  }
  return null;
}

async function telegram(env, text) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }),
  }).catch(() => {});
}

// ---------- HTTP: upload from the render jobs, the videos for Instagram ----------
export async function handle(request, env) {
  const url = new URL(request.url);
  const m = url.pathname.match(/^\/(upload|v)\/(\d{4}-\d{2}-\d{2})\/([a-z-]+)\.(mp4|txt)$/);
  if (!m || !SLOTS.has(m[3])) return new Response('not found', { status: 404 });
  const [, what, day, slot, ext] = m, key = `v:${day}:${slot}.${ext}`;
  if (what === 'upload') {
    if (request.method !== 'PUT') return new Response('PUT only', { status: 405 });
    if (!env.UPLOAD_TOKEN || request.headers.get('Authorization') !== `Bearer ${env.UPLOAD_TOKEN}`) return new Response('unauthorized', { status: 401 });
    const body = ext === 'mp4' ? await request.arrayBuffer() : await request.text();
    if (!(ext === 'mp4' ? body.byteLength : body.length)) return new Response('empty', { status: 400 });
    await env.VIDEOS.put(key, body, { expirationTtl: KEEP });
    return new Response(`stored ${key}`);
  }
  if (ext !== 'mp4' || !['GET', 'HEAD'].includes(request.method)) return new Response('not found', { status: 404 });
  const video = await env.VIDEOS.get(key, 'arrayBuffer');
  if (!video) return new Response('not found', { status: 404 });
  const size = video.byteLength, headers = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=3600' };
  const range = request.headers.get('Range')?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    let a = range[1] ? Number(range[1]) : size - Number(range[2]), b = range[1] && range[2] ? Number(range[2]) : size - 1;
    a = Math.max(0, a); b = Math.min(size - 1, b);
    if (a > b) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    return new Response(request.method === 'HEAD' ? null : video.slice(a, b + 1), { status: 206, headers: { ...headers, 'Content-Range': `bytes ${a}-${b}/${size}`, 'Content-Length': String(b - a + 1) } });
  }
  return new Response(request.method === 'HEAD' ? null : video, { headers: { ...headers, 'Content-Length': String(size) } });
}

export default {
  fetch: handle,
  async scheduled(event, env, ctx) {
    const date = new Date(event.scheduledTime);
    const jobs = JOBS[zurichHour(date)] || [];
    const results = await Promise.allSettled([
      ...jobs.map(([w, i]) => dispatch(env, w, i)),
      env.VIDEOS && env.IG_TOKEN ? postDue(env, date, env.ORIGIN || 'https://outski-scheduler.silvan-brors.workers.dev') : null,
    ]);
    const failed = results.filter(r => r.status === 'rejected').map(r => r.reason.message);
    if (failed.some(f => f.startsWith('Instagram') || f.includes('IG_TOKEN'))) await telegram(env, `Instagram post failed: ${failed.join('; ')}`);
    if (failed.length) throw new Error(failed.join('; ')); // shows up as an error in the Worker's logs
  },
};
