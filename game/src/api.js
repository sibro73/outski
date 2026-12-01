// Leaderboard / profile backends.
//   rest  – the Spring Boot backend; same origin by default (it serves this page),
//           window.DD_API_BASE points somewhere else
//   local – localStorage only (fallback when no backend answers, own results only)
//
// Common interface:
//   kind, outdated, profile() -> {name, coins}, setName(name),
//   startRun(mode, key, name) -> runId | null,
//   finishRun({runId, mode, key, value, distance, coins, durationMs, name, coinsOnly}),
//   list(mode, key) -> [{name, value, me}]   (sorted best first)
// Errors from the server carry .status and the server's message.
import RULES from '../../rules.json';

const LS = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
};
const better = (mode, a, b) => (mode === 'daily' ? a < b : a > b);

function localApi() {
  return {
    kind: 'local',
    outdated: false,
    async profile() { return { name: LS.get('dd2:name') || '', coins: Number(LS.get('dd2:coins') || 0) }; },
    async setName(n) { LS.set('dd2:name', n); },
    async startRun() { return null; },
    async finishRun(r) {
      LS.set('dd2:coins', String(Number(LS.get('dd2:coins') || 0) + r.coins));
      if (r.coinsOnly) return;
      const k = `dd2:${r.mode}:${r.key}`, old = LS.get(k);
      if (old === null || better(r.mode, r.value, Number(old))) LS.set(k, String(r.value));
    },
    async list(mode, key) {
      const v = LS.get(`dd2:${mode}:${key}`);
      return v === null ? [] : [{ name: LS.get('dd2:name') || 'Du', value: Number(v), me: true }];
    },
  };
}

function restApi(base, outdated) {
  const hdr = () => ({ 'Content-Type': 'application/json', 'X-Player-Token': LS.get('dd2:token') || '' });
  async function call(method, path, body) {
    const r = await fetch(base + path, { method, headers: hdr(), body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) {
      if (r.status === 401) LS.set('dd2:token', ''); // player unknown to the server (e.g. database reset): sign up again next time
      let msg = '';
      try { msg = (await r.json()).message || ''; } catch (e) {}
      throw Object.assign(new Error(msg || String(r.status)), { status: r.status });
    }
    return r.status === 204 ? null : r.json();
  }
  async function ensurePlayer(name) {
    if (LS.get('dd2:token')) return;
    const j = await call('POST', '/api/players', { name });
    LS.set('dd2:token', j.token); LS.set('dd2:pid', j.playerId);
  }
  const api = {
    kind: 'rest',
    outdated,
    async profile() {
      if (!LS.get('dd2:token')) return { name: LS.get('dd2:name') || '', coins: 0 };
      const j = await call('GET', '/api/players/me');
      return { name: j.name, coins: j.coins };
    },
    async setName(n) {
      if (!LS.get('dd2:token')) await ensurePlayer(n); else await call('PUT', '/api/players/me', { name: n });
      LS.set('dd2:name', n);
    },
    async startRun(mode, key, name) {
      if (api.outdated) return null;
      try {
        await ensurePlayer(name);
        return (await call('POST', '/api/runs/start', { mode, key, version: RULES.version })).runId;
      } catch (e) {
        if (e.status === 409) api.outdated = true;
        throw e;
      }
    },
    async finishRun(r) {
      if (!r.runId) throw new Error('Run was not registered with the server');
      await call('POST', `/api/runs/${r.mode}`, { runId: r.runId, value: r.coinsOnly ? null : r.value, distance: Math.floor(r.distance), coins: r.coins, durationMs: Math.round(r.durationMs) });
    },
    async list(mode, key) {
      const j = await call('GET', `/api/leaderboard/${mode}?key=${encodeURIComponent(key)}`);
      const me = LS.get('dd2:pid');
      return j.map(e => ({ name: String(e.name), value: Number(e.value), me: e.playerId === me }));
    },
  };
  return api;
}

export async function createApi() {
  const base = String(window.DD_API_BASE || '').replace(/\/$/, '');
  try {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 4000);
    const r = await fetch(base + '/api/runs/version', { signal: ctl.signal });
    clearTimeout(timer);
    const j = await r.json(); // throws when something else (e.g. a plain file server) answers
    if (r.ok && typeof j.version === 'number') return restApi(base, j.version !== RULES.version);
  } catch (e) {}
  return localApi();
}
