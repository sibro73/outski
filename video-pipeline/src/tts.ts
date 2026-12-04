// tts: Kokoro (free, local, ONNX on the CPU), one fixed voice, sentence by sentence. The model (~90 MB, q8) is
// downloaded once from Hugging Face and cached (CI caches the folder, see .github/workflows/video-render.yml).
import fs from 'node:fs';

export const VOICE = process.env.KOKORO_VOICE || 'am_michael';
export const RATE = 24_000; // Kokoro's sample rate
const GAP_S = 0.22, START_S = 0.25, END_PAD_S = 0.35;

export interface Spoken { sentences: string[]; audio: Float32Array[]; }

export async function speak(sentences: string[], log = console.log): Promise<Spoken> {
  const { KokoroTTS } = await import('kokoro-js');
  const t0 = Date.now();
  const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' });
  const audio: Float32Array[] = [];
  for (const s of sentences) {
    const a = await tts.generate(s, { voice: VOICE as any }) as unknown as { audio: Float32Array; sampling_rate: number };
    if (a.sampling_rate !== RATE) throw new Error(`unexpected sample rate ${a.sampling_rate}`);
    audio.push(trimSilence(a.audio));
  }
  log(`  voice: ${sentences.length} sentences in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return { sentences, audio };
}

/** Cut quiet start and end of a sentence (Kokoro leaves some), keep 40 ms. */
export function trimSilence(a: Float32Array, thr = 0.01): Float32Array {
  let s = 0, e = a.length - 1;
  while (s < e && Math.abs(a[s]) < thr) s++;
  while (e > s && Math.abs(a[e]) < thr) e--;
  const pad = Math.round(0.04 * RATE);
  return a.slice(Math.max(0, s - pad), Math.min(a.length, e + pad));
}

export interface Timeline { wav: Float32Array; captions: { text: string; start: number; end: number }[]; tempo: number; }

/**
 * Sentences one after the other from START_S with short gaps. If that is longer than the video, the voice is sped up
 * (up to 1.15x, Kokoro's speed in the next try is better but slower) and as a last resort the sentences before the call
 * to action are dropped from the end. captions[i].text is the written sentence (captionTexts), not the spoken one.
 */
export function timeline(sp: Spoken, captionTexts: string[], videoS: number, at: (number | null)[] = []): Timeline {
  // sentences tied to a part of the video (e.g. the rider it shows) wait for it, if everything still fits
  if (at.some(a => a != null)) {
    const t = timeline(sp, captionTexts, videoS);
    if (t.tempo !== 1 || t.captions.length !== sp.audio.length) return t;
    // a little before its part is fine too (up to 2.1 s): try that before giving up on waiting
    for (const lead of [0, 0.7, 1.4, 2.1]) {
      let pos = START_S;
      const starts = sp.audio.map((a, i) => { const s0 = Math.max(pos, at[i] == null ? 0 : at[i]! - lead); pos = s0 + a.length / RATE + GAP_S; return s0; });
      if (pos - GAP_S + END_PAD_S <= videoS) return placed(sp, captionTexts, starts);
    }
    return t;
  }
  let keep = sp.audio.map((_, i) => i);
  const len = (idx: number[]) => START_S + idx.reduce((s, i) => s + sp.audio[i].length / RATE, 0) + GAP_S * Math.max(0, idx.length - 1) + END_PAD_S;
  while (len(keep) / 1.15 > videoS && keep.length > 2) keep.splice(keep.length - 2, 1); // drop the sentence before the CTA
  const tempo = Math.max(1, Math.min(1.15, len(keep) / videoS));
  const out: number[] = [], caps: Timeline['captions'] = [];
  const push = (n: number) => { for (let k = 0; k < n; k++) out.push(0); };
  push(Math.round(START_S * RATE));
  keep.forEach((i, j) => {
    if (j) push(Math.round(GAP_S * RATE));
    const start = out.length / RATE;
    for (const v of sp.audio[i]) out.push(v);
    caps.push({ text: captionTexts[i], start: start / tempo, end: out.length / RATE / tempo + (j === keep.length - 1 ? 0.6 : GAP_S / tempo) });
  });
  return { wav: Float32Array.from(out), captions: caps, tempo };
}

function placed(sp: Spoken, captionTexts: string[], starts: number[]): Timeline {
  const end = starts[starts.length - 1] + sp.audio[sp.audio.length - 1].length / RATE;
  const wav = new Float32Array(Math.ceil(end * RATE) + 1), caps: Timeline['captions'] = [];
  sp.audio.forEach((a, i) => {
    const o = Math.round(starts[i] * RATE); wav.set(a, o);
    const next = i + 1 < starts.length ? starts[i + 1] : end + 0.6;
    caps.push({ text: captionTexts[i], start: starts[i], end: Math.min(next, starts[i] + a.length / RATE + 0.6) });
  });
  return { wav, captions: caps, tempo: 1 };
}

/** 16-bit mono PCM WAV. */
export function writeWav(file: string, samples: Float32Array, rate = RATE): void {
  const n = samples.length, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  fs.writeFileSync(file, buf);
}
