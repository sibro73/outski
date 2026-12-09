import { $ } from './util.js';
// ---------- audio ----------
const AU = { ctx: null, muted: false };
function initAudio() {
  if (AU.ctx) { if (AU.ctx.resume) AU.ctx.resume(); return; }
  try {
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    const ctx = new C(), sr = ctx.sampleRate, len = sr * 2; AU.ctx = ctx;
    const brown = ctx.createBuffer(1, len, sr), bd = brown.getChannelData(0); let last = 0;
    for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; bd[i] = last * 3.5; }
    const white = ctx.createBuffer(1, len, sr), wd = white.getChannelData(0);
    for (let i = 0; i < len; i++) wd[i] = Math.random() * 2 - 1;
    AU.white = white;
    AU.master = ctx.createGain(); AU.master.gain.value = AU.muted ? 0 : 0.8; AU.master.connect(ctx.destination);
    const loop = (buf, type, f, q) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; if (q) fl.Q.value = q; const g = ctx.createGain(); g.gain.value = 0; s.connect(fl).connect(g).connect(AU.master); s.start(); return g; };
    AU.rumble = loop(brown, 'lowpass', 140); AU.wind = loop(white, 'bandpass', 700, 0.5);
  } catch (e) { AU.ctx = null; }
}
function setGain(g, v) { if (AU.ctx && g) g.gain.setTargetAtTime(v, AU.ctx.currentTime, 0.12); }
function tone(freqs, type, vol, len, gap = 0.06) {
  const ctx = AU.ctx, t = ctx.currentTime;
  freqs.forEach((f, i) => { const o = ctx.createOscillator(), g = ctx.createGain(), s = t + i * gap; o.type = type; o.frequency.value = f; g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(vol, s + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, s + len); o.connect(g).connect(AU.master); o.start(s); o.stop(s + len + 0.02); });
}
function sfx(type) {
  const ctx = AU.ctx; if (!ctx) return;
  try {
    if (type === 'coin') return tone([1320, 1980], 'triangle', 0.16, 0.18);
    if (type === 'boost') return tone([520, 780, 1040], 'sawtooth', 0.06, 0.16, 0.05);
    if (type === 'achieve') return tone([784, 988, 1175, 1568], 'triangle', 0.14, 0.32, 0.08);
    if (type === 'finish') return tone([660, 880, 1320, 1760], 'triangle', 0.2, 0.4, 0.12);
    const t = ctx.currentTime, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = AU.white;
    if (type === 'crack') { f.type = 'highpass'; f.frequency.value = 1800; g.gain.setValueAtTime(0.6, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35); }
    else { f.type = 'lowpass'; f.frequency.value = 400; g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.4); }
    s.connect(f).connect(g).connect(AU.master); s.start(t); s.stop(t + 0.5);
    if (type === 'crash') { const o = ctx.createOscillator(), og = ctx.createGain(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.3); og.gain.setValueAtTime(0.5, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.35); o.connect(og).connect(AU.master); o.start(t); o.stop(t + 0.4); }
  } catch (e) {}
}
function toggleMute() {
  AU.muted = !AU.muted;
  if (AU.master) AU.master.gain.value = AU.muted ? 0 : 0.8;
  $('mute').textContent = AU.muted ? 'Sound off' : 'Sound on';
  $('mute').setAttribute('aria-pressed', String(AU.muted));
  for (const el of document.querySelectorAll('[data-sound]')) el.textContent = AU.muted ? 'Sound off' : 'Sound on';
}

export { AU, initAudio, setGain, tone, sfx, toggleMute };
