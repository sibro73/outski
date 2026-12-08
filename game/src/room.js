// ---------- race rooms: the connection to the server (backend RoomSocket, /ws/rooms) ----------
// Up to 8 players ride the same map; the server keeps the room and passes positions on. This module only talks to the
// server; main.js draws the lobby and the other riders.
//   const link = roomLink({ base, token, on: { room, go, pos, error, status } })
//   link.create(mode) · link.join(code) · link.start() · link.kick(id) · link.invite(id) · link.pos({x, d, y, r, f, o, b, h, v})
//   · link.done(value, out) · link.emote(n) · link.leave()
// status(text) reports the connection ('connecting', 'open', 'lost', 'closed'). A dropped connection is opened again
// (a few times, with a growing pause) and the room joined again, so a short network hiccup does not throw you out.
export function roomLink({ base, token, on }) {
  const url = (base || location.origin).replace(/^http/, 'ws').replace(/\/$/, '') + '/ws/rooms';
  let ws = null, code = null, closedByUs = false, tries = 0, ping = null, queue = [], ready = false;
  const emit = (k, v) => { if (on[k]) on[k](v); };
  function open() {
    emit('status', 'connecting');
    ready = false; ws = new WebSocket(url);
    ws.onopen = () => { tries = 0; ws.send(JSON.stringify({ t: 'hello', token })); };
    ws.onmessage = e => {
      let m; try { m = JSON.parse(e.data); } catch (err) { return; }
      if (m.t === 'hello') {
        ready = true; emit('status', 'open');
        if (code) send({ t: 'join', code }); // back after a drop
        for (const q of queue) send(q); queue = [];
        clearInterval(ping); ping = setInterval(() => send({ t: 'ping' }), 25000); // keeps proxies from closing it
        return;
      }
      if (m.t === 'room') code = m.code;
      if (m.t === 'error' && m.message === 'Unknown player') closedByUs = true; // no point in trying again
      if (m.t !== 'pong') emit(m.t, m);
    };
    ws.onclose = () => {
      ready = false; clearInterval(ping);
      if (closedByUs) { emit('status', 'closed'); return; }
      emit('status', 'lost');
      if (++tries <= 6) setTimeout(open, Math.min(8000, 500 * 2 ** tries));
      else emit('status', 'closed');
    };
  }
  const send = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
  // before the server said hello, actions wait (create / join right after opening)
  const act = m => { if (ready) send(m); else queue.push(m); };
  open();
  return {
    create: mode => { queue = []; act({ t: 'create', mode }); },
    join: c => { queue = []; act({ t: 'join', code: String(c).trim().toUpperCase() }); },
    quick: () => { queue = []; act({ t: 'quick' }); }, // a quick race: the server picks the room
    start: () => send({ t: 'start' }),
    kick: id => send({ t: 'kick', id }),
    invite: id => send({ t: 'invite', id }),
    pos: p => send({ t: 'pos', ...p }),
    emote: e => send({ t: 'emote', e }),
    done: (value, out) => send({ t: 'done', value, out }),
    leave() { code = null; send({ t: 'leave' }); closedByUs = true; clearInterval(ping); if (ws) ws.close(); },
    get code() { return code; },
  };
}
