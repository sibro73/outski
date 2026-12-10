// Leaderboard / profile backends.
//   rest  – the Spring Boot backend; same origin by default (it serves this page),
//           window.DD_API_BASE points somewhere else
//   local – localStorage only (fallback when no backend answers, own results only)
//
// Common interface:
//   kind, outdated, profile() -> {name, coins, owned: [itemId], loadout: {slot: itemId}}, setName(name),
//   buy(itemId) -> profile, equip({slot: itemId}) -> profile   (shop items from shop.json), deals() -> today's deals
//   startRun(mode, key, name) -> runId | null,
//   finishRun({runId, mode, key, value, distance, coins, durationMs, name, coinsOnly, trace}),   trace: trace.js, base64
//   list(mode, key) -> [{name, value, me}]   (sorted best first)
// rest only: friends(), addFriend(code), acceptFriend(id), removeFriend(id), listFriends(mode, key), friendStats(id),
// invites(), dismissInvite(code) (see restApi)
// Errors from the server carry .status and the server's message.
import RULES from '../../rules.json';
import SHOP from '../../shop.json';
import { dealsFor } from './shopx.js';

const LS = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
};
const today = () => new Date().toISOString().slice(0, 10); // UTC, like the server
const untilTomorrow = () => { const n = new Date(); return Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + 1) - n.getTime(); };
const better = (mode, a, b) => (mode === 'daily' ? a < b : a > b);

const shopItem = id => SHOP.items.find(i => i.id === id);
const readJson = (k, fallback) => { try { return JSON.parse(LS.get(k)) || fallback; } catch (e) { return fallback; } };

function localApi() {
  // offline: coins and shop items only live in this browser
  const profile = () => ({ name: LS.get('dd2:name') || '', coins: Number(LS.get('dd2:coins') || 0),
    owned: readJson('dd2:owned', []), loadout: { ...SHOP.defaults, ...readJson('dd2:loadout', {}) } });
  return {
    kind: 'local',
    outdated: false,
    async profile() { return profile(); },
    async buy(id) {
      const p = profile(), item = shopItem(id);
      if (!item || item.price === 0 || p.owned.includes(id)) throw Object.assign(new Error('You already own this'), { status: 409 });
      if (item.pass) throw Object.assign(new Error('Only in the season pass'), { status: 403 });
      const deal = dealsFor(today()).find(d => d.id === id), price = deal ? deal.price : item.price;
      if (p.coins < price) throw Object.assign(new Error('Not enough coins'), { status: 409 });
      LS.set('dd2:coins', String(p.coins - price)); LS.set('dd2:owned', JSON.stringify([...p.owned, id]));
      return profile();
    },
    async deals() { return { day: today(), endsInMs: untilTomorrow(), deals: dealsFor(today()) }; },
    async equip(lo) { LS.set('dd2:loadout', JSON.stringify({ ...profile().loadout, ...lo })); return profile(); },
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
  const toProfile = j => ({ name: j.name, coins: j.coins, owned: j.owned || [], loadout: { ...SHOP.defaults, ...(j.loadout || {}) }, email: j.email || null });
  const api = {
    kind: 'rest',
    outdated,
    async profile() {
      if (!LS.get('dd2:token')) return { name: LS.get('dd2:name') || '', coins: 0, owned: [], loadout: { ...SHOP.defaults } };
      return toProfile(await call('GET', '/api/players/me'));
    },
    async buy(id) { return toProfile(await call('POST', '/api/players/me/items', { itemId: id })); },
    async equip(lo) { return toProfile(await call('PUT', '/api/players/me/loadout', lo)); },
    deals: () => call('GET', '/api/shop/deals'), // {day, endsInMs, deals: [{id, price, was, off}]}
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
      return call('POST', `/api/runs/${r.mode}`, { runId: r.runId, value: r.coinsOnly ? null : r.value, distance: Math.floor(r.distance), coins: r.coins, durationMs: Math.round(r.durationMs), trace: r.trace || undefined }); // {…, quests: finished quests}
    },
    async list(mode, key) {
      const j = await call('GET', `/api/leaderboard/${mode}?key=${encodeURIComponent(key)}`);
      const me = LS.get('dd2:pid');
      return j.map(e => ({ name: String(e.name), value: Number(e.value), me: e.playerId === me }));
    },
    // friends (need a registered player): {code, friends, incoming, outgoing: [{playerId, name}]}; every change returns the new lists
    friends: () => call('GET', '/api/friends'),
    addFriend: code => call('POST', '/api/friends', { code }),
    addFriendById: id => call('POST', `/api/friends/player/${encodeURIComponent(id)}`),
    friendStats: id => call('GET', `/api/friends/${encodeURIComponent(id)}/stats`),
    quests: () => call('GET', '/api/quests'),
    // season pass (SeasonController): the pass, claim all reached tiers, a pack for coins, a Stripe payment page {url}
    season: () => call('GET', '/api/season'),
    claimSeason: () => call('POST', '/api/season/claim'),
    buyPack: id => call('POST', `/api/season/packs/${encodeURIComponent(id)}`),
    checkout: (kind, id) => call('POST', '/api/pay/checkout', { kind, id }), // {day, endsInMs, quests: [{id, text, target, progress, reward, done}], bonus, bonusDone}
    // login by email link (LoginController): is it on, send a link, open one (logs this device in), log this device out
    loginOn: async () => { try { return !!(await call('GET', '/api/auth')).enabled; } catch (e) { return false; } },
    loginLink: email => call('POST', '/api/auth/link', { email }),
    async verifyLogin(token) {
      const j = await call('POST', '/api/auth/verify', { token });
      LS.set('dd2:token', j.token); LS.set('dd2:pid', j.playerId); LS.set('dd2:name', j.name);
      return j;
    },
    async verifyCode(email, code) {
      const j = await call('POST', '/api/auth/verify', { email, code });
      LS.set('dd2:token', j.token); LS.set('dd2:pid', j.playerId); LS.set('dd2:name', j.name);
      return j;
    },
    logout: () => call('POST', '/api/auth/logout').catch(() => null),
    invites: () => call('GET', '/api/invites'),
    dismissInvite: code => call('DELETE', `/api/invites/${encodeURIComponent(code)}`),
    acceptFriend: id => call('POST', `/api/friends/${encodeURIComponent(id)}/accept`),
    removeFriend: id => call('DELETE', `/api/friends/${encodeURIComponent(id)}`),
    async listFriends(mode, key) {
      const j = await call('GET', `/api/friends/leaderboard/${mode}?key=${encodeURIComponent(key)}`);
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
