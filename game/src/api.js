// Leaderboard / profile backends.
//   rest  – own Spring Boot backend (set window.DD_API_BASE before the game script)
//   db    – the Claude artifact's shared database (when hosted as an artifact)
//   local – localStorage only (fallback, own results only)
//
// Common interface:
//   kind, profile() -> {name, coins}, setName(name),
//   finishRun({mode, key, value, distance, coins, durationMs, name}),
//   list(mode, key) -> [{name, value, me}]   (sorted best first)

const LS = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
};
const better = (mode, a, b) => (mode === 'daily' ? a < b : a > b);

function localApi() {
  return {
    kind: 'local',
    async profile() { return { name: LS.get('dd2:name') || '', coins: Number(LS.get('dd2:coins') || 0) }; },
    async setName(n) { LS.set('dd2:name', n); },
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

function dbApi(db, uid) {
  const local = localApi();
  const profileRef = db.doc(`data/users/${uid}/profile`);
  let readOnly = false;
  async function profile() {
    try {
      const s = await profileRef.get();
      const d = s.exists ? s.data() : {};
      return { name: String(d.name || LS.get('dd2:name') || ''), coins: Number(d.coins || 0) };
    } catch (e) { return local.profile(); }
  }
  return {
    get kind() { return readOnly ? 'db-readonly' : 'db'; },
    profile,
    async setName(n) {
      LS.set('dd2:name', n);
      try { const p = await profile(); await profileRef.set({ name: n, coins: p.coins }); } catch (e) { readOnly = true; }
    },
    async finishRun(r) {
      await local.finishRun(r);
      if (readOnly) return;
      try {
        const p = await profile();
        await profileRef.set({ name: p.name || r.name, coins: p.coins + r.coins });
        if (r.coinsOnly) return;
        const ref = db.doc(`${r.mode}/${uid}`);
        const s = await ref.get(), d = s.exists ? s.data() : null;
        if (r.mode === 'daily') {
          if (!d || d.date !== r.key || r.value < Number(d.timeMs)) await ref.set({ date: r.key, timeMs: r.value, name: r.name, at: Date.now() });
        } else if (!d || d.week !== r.key || r.value > Number(d.score)) {
          await ref.set({ week: r.key, score: r.value, distance: r.distance, name: r.name, at: Date.now() });
        }
      } catch (e) { readOnly = true; }
    },
    async list(mode, key) {
      const q = mode === 'daily'
        ? db.collection('daily').where('date', '==', key).orderBy('timeMs', 'asc').limit(200)
        : db.collection('endless').where('week', '==', key).orderBy('score', 'desc').limit(200);
      const snap = await q.get();
      const rows = snap.docs.map(s => {
        const d = s.data() || {};
        return { name: String(d.name || 'Spieler').slice(0, 16), value: Number(mode === 'daily' ? d.timeMs : d.score), me: s.id === uid };
      }).filter(r => Number.isFinite(r.value));
      if (readOnly && !rows.some(r => r.me)) {
        const mine = await local.list(mode, key);
        if (mine.length) { rows.push(mine[0]); rows.sort((a, b) => (better(mode, a.value, b.value) ? -1 : 1)); }
      }
      return rows;
    },
  };
}

function restApi(base) {
  const hdr = () => ({ 'Content-Type': 'application/json', 'X-Player-Token': LS.get('dd2:token') || '' });
  async function call(method, path, body) {
    const r = await fetch(base + path, { method, headers: hdr(), body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) throw new Error(`${r.status}`);
    return r.status === 204 ? null : r.json();
  }
  async function ensurePlayer(name) {
    if (LS.get('dd2:token')) return;
    const j = await call('POST', '/api/players', { name });
    LS.set('dd2:token', j.token); LS.set('dd2:pid', j.playerId);
  }
  return {
    kind: 'rest',
    async profile() {
      if (!LS.get('dd2:token')) return { name: LS.get('dd2:name') || '', coins: 0 };
      const j = await call('GET', '/api/players/me');
      return { name: j.name, coins: j.coins };
    },
    async setName(n) {
      LS.set('dd2:name', n);
      if (!LS.get('dd2:token')) await ensurePlayer(n); else await call('PUT', '/api/players/me', { name: n });
    },
    async finishRun(r) {
      await ensurePlayer(r.name);
      await call('POST', `/api/runs/${r.mode}`, { key: r.key, value: r.coinsOnly ? null : r.value, distance: Math.floor(r.distance), coins: r.coins, durationMs: Math.round(r.durationMs) });
    },
    async list(mode, key) {
      const j = await call('GET', `/api/leaderboard/${mode}?key=${encodeURIComponent(key)}`);
      const me = LS.get('dd2:pid');
      return j.map(e => ({ name: String(e.name), value: Number(e.value), me: e.playerId === me }));
    },
  };
}

export async function createApi() {
  const base = window.DD_API_BASE;
  if (base) return restApi(String(base).replace(/\/$/, ''));
  // The artifact runtime may attach window.claude shortly after load.
  for (let i = 0; i < 30 && !(window.claude && typeof window.claude.use === 'function'); i++) await new Promise(r => setTimeout(r, 100));
  try {
    if (window.claude && typeof window.claude.use === 'function') {
      const timeout = () => new Promise(r => setTimeout(() => r(null), 10000));
      const db = await Promise.race([window.claude.use('db'), timeout()]);
      const user = db ? await Promise.race([window.claude.use('user'), timeout()]) : null;
      const id = user ? await user.id() : null;
      if (db && id) return dbApi(db, id);
    }
  } catch (e) {}
  return localApi();
}
