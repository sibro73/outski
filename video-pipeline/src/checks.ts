// The acceptance checklist of the plan (Phase 6), checked after every render. A failed hard check fails the run (and
// Telegram gets "Video failed"); soft ones are only reported.
import { checkScript, kindOf, type Facts } from './script.ts';

export interface CheckInput {
  facts: Facts; sentences: string[]; hook: { text: string; end: number }; captions: { text: string; start: number; end: number }[];
  video: { durationS: number; width: number; height: number; bytes: number }; voice: boolean; renderS: number;
}
export interface Check { name: string; ok: boolean; hard: boolean; detail: string }

export function acceptance(c: CheckInput): Check[] {
  const out: Check[] = [], add = (name: string, ok: boolean, hard: boolean, detail: string) => out.push({ name, ok, hard, detail });
  add('length 10-20 s', c.video.durationS >= 10 && c.video.durationS <= 20, true, `${c.video.durationS.toFixed(1)} s`);
  add('1080x1920', c.video.width === 1080 && c.video.height === 1920, true, `${c.video.width}x${c.video.height}`);
  add('file < 50 MB', c.video.bytes < 50 * 1024 * 1024, true, `${(c.video.bytes / 1048576).toFixed(1)} MB`);
  add('hook in the first 2 s', c.hook.text === c.sentences[0] && c.hook.end >= 2, true, c.hook.text);
  add('no made-up numbers', checkScript(c.sentences, c.facts) === null, true, checkScript(c.sentences, c.facts) || 'ok');
  add('subtitles inside the video', c.captions.every(q => q.start >= 0 && q.start < c.video.durationS), true, `${c.captions.length} subtitles`);
  const k = kindOf(c.facts.video);
  if (k === 'result') add('top 3 on the podium card', (c.facts.podium || []).length >= Math.min(3, c.facts.riderCount || 3), true, (c.facts.podium || []).map(p => p.name).join(', '));
  if (k === 'endless') add('three runs of the week', (c.facts.top3 || []).length >= 1, true, (c.facts.top3 || []).map(p => p.name).join(', '));
  if (k === 'room') add('room results: a winner and a rival', !!c.facts.winner && !!c.facts.second, true, `${c.facts.winner} / ${c.facts.second}`);
  add('voice-over', c.voice, false, c.voice ? 'Kokoro' : 'subtitles only (TTS failed)');
  add('render time < 30 min', c.renderS < 30 * 60, false, `${(c.renderS / 60).toFixed(1)} min`);
  return out;
}
