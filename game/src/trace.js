// ---------- run trace: where a run went, for the daily videos ----------
// Recorded during every run at TRACE_HZ (the ghost rate), sent with the result, kept by the server for the top 100.
// Positions, not inputs: other browsers round Math.sin & co. differently, and a revive moves the rider.
//
// Packed format (JSON, gzip, base64), version 1:
//   { v: 1, hz, seed, version, mode, n,
//     s: [x, d, h, yaw, pitch, roll],   six channels of n samples each, in 1/100 (cm, centi-radians),
//                                       delta-encoded: s[c][0] absolute, then the change to the previous sample
//     ev: [[tMs, type, arg?], …] }
// Sample j is at t = (j + 1) / hz seconds after the start. x = across the slope, d = distance down the run,
// h = height above the snow (0 on the snow, the map gives the ground), yaw = heading incl. spins (0 = straight down),
// pitch = flip angle in the air, roll = air-roll angle. Event types: jump (arg 1 = trick jump, 0 = plain hop), land,
// award (label: trick name, Big Air, Gate, Close Call …), crash (label), switch (1 = backwards, 0 = forward again),
// splash, revive, end (finish, lawine, crash, spalte, bridge).
import RULES from '../../rules.json';

const TRACE_HZ = 20, TRACE_MAX_BYTES = 64 * 1024, CH = 6;

const newTrace = () => ({ s: [[], [], [], [], [], []], ev: [] });
function traceSample(tr, x, d, h, yaw, pitch, roll) {
  const v = [x, d, h, yaw, pitch, roll];
  for (let c = 0; c < CH; c++) tr.s[c].push(Math.round(v[c] * 100));
}
function traceEvent(tr, t, type, arg) { tr.ev.push(arg === undefined ? [Math.round(t * 1000), type] : [Math.round(t * 1000), type, arg]); }

// every k-th sample (k = 1, 2, 4 …), delta-encoded
function packTrace(tr, meta, k = 1) {
  const s = tr.s.map(ch => {
    const out = []; let prev = 0;
    for (let j = k - 1; j < ch.length; j += k) { out.push(out.length ? ch[j] - prev : ch[j]); prev = ch[j]; }
    return out;
  });
  return { v: 1, hz: TRACE_HZ / k, seed: meta.seed, version: RULES.version, mode: meta.mode, n: s[0].length, s, ev: tr.ev };
}
function unpackTrace(p) { // absolute values again, in metres / radians
  return { ...p, s: p.s.map(ch => { let a = 0; return ch.map(dv => (a += dv) / 100); }) };
}

const toB64 = bytes => { let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(bin); };
const fromB64 = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }

// gzip + base64, at most TRACE_MAX_BYTES gzip bytes: long runs fall back to 10 / 5 Hz; null when it cannot be done
// (old browser without CompressionStream, or the run is too long even at 5 Hz)
async function encodeTrace(tr, meta) {
  if (typeof CompressionStream === 'undefined' || !tr || !tr.s[0].length) return null;
  for (const k of [1, 2, 4]) {
    const gz = await pipe(new TextEncoder().encode(JSON.stringify(packTrace(tr, meta, k))), new CompressionStream('gzip'));
    if (gz.length <= TRACE_MAX_BYTES) return toB64(gz);
  }
  return null;
}
async function decodeTrace(b64) {
  return unpackTrace(JSON.parse(new TextDecoder().decode(await pipe(fromB64(b64), new DecompressionStream('gzip')))));
}

export { TRACE_HZ, TRACE_MAX_BYTES, newTrace, traceSample, traceEvent, packTrace, unpackTrace, encodeTrace, decodeTrace };
