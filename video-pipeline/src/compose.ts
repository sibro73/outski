// compose: ffmpeg takes the frames straight from the renderer (JPEG through a pipe), scales them to 1080x1920, adds the
// voice and the game sounds (wind and ski hiss, made by ffmpeg, ducked under the voice) and writes an H.264 MP4.
// No music: Silvan picks it in the app.
import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import ffmpegStatic from 'ffmpeg-static';

export const FFMPEG = process.env.FFMPEG_PATH || (ffmpegStatic as unknown as string) || 'ffmpeg';
export const OUT_W = 1080, OUT_H = 1920, MAX_BYTES = 50 * 1024 * 1024; // Telegram bots can send up to 50 MB

export interface Encoder { write(jpeg: Buffer): Promise<void>; finish(): Promise<void>; }

/** Starts ffmpeg; feed it frames, then finish(). voice: WAV file or null (no voice-over). */
export function startEncoder(out: string, o: { fps: number; durationS: number; voice: string | null; tempo?: number; crf?: number; maxrate?: string }): Encoder {
  const D = o.durationS.toFixed(3), fadeOut = Math.max(0, o.durationS - 0.6).toFixed(3);
  const args = ['-y', '-loglevel', 'error',
    '-f', 'image2pipe', '-framerate', String(o.fps), '-c:v', 'mjpeg', '-i', '-',
    ...(o.voice ? ['-i', o.voice] : ['-f', 'lavfi', '-t', D, '-i', 'anullsrc=r=48000:cl=mono']),
    '-f', 'lavfi', '-t', D, '-i', 'anoisesrc=c=brown:a=0.5:r=48000:seed=7',
    '-f', 'lavfi', '-t', D, '-i', 'anoisesrc=c=white:a=0.08:r=48000:seed=11',
    '-filter_complex', [
      `[0:v]scale=${OUT_W}:${OUT_H}:flags=lanczos,format=yuv420p[v]`,
      // wind: deep brown noise that swells slowly; ski: a soft high hiss
      `[2:a]lowpass=f=520,highpass=f=50,volume='0.55+0.25*sin(2*PI*t/5.3)':eval=frame[w]`,
      `[3:a]highpass=f=2600,lowpass=f=7500,volume=0.4[s]`,
      `[w][s]amix=inputs=2:normalize=0[bed]`,
      `[1:a]aresample=48000${o.tempo && o.tempo > 1.001 ? `,atempo=${o.tempo.toFixed(4)}` : ''},volume=1.6,asplit=2[vo][key]`,
      `[bed][key]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=350[duck]`,
      `[duck][vo]amix=inputs=2:normalize=0:duration=first,afade=t=in:d=0.3,afade=t=out:st=${fadeOut}:d=0.6,alimiter=limit=0.95[a]`,
    ].join(';'),
    '-map', '[v]', '-map', '[a]', '-t', D,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(o.crf ?? 20), '-pix_fmt', 'yuv420p', '-r', String(o.fps),
    ...(o.maxrate ? ['-maxrate', o.maxrate, '-bufsize', o.maxrate] : []),
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-movflags', '+faststart', out];
  const ff: ChildProcessWithoutNullStreams = spawn(FFMPEG, args);
  let err = '';
  ff.stderr.on('data', d => { err += d; });
  const done = new Promise<void>((resolve, reject) => {
    ff.on('error', reject);
    ff.on('close', code => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}: ${err.slice(-800)}`))));
  });
  return {
    write: jpeg => new Promise((resolve, reject) => { ff.stdin.write(jpeg, e => (e ? reject(e) : resolve())); }),
    async finish() { ff.stdin.end(); await done; },
  };
}

/** Over 50 MB: re-encode with a bitrate that fits. */
export function fitSize(file: string, durationS: number): void {
  const size = fs.statSync(file).size;
  if (size <= MAX_BYTES) return;
  const kbps = Math.floor((MAX_BYTES * 0.92 * 8) / 1000 / durationS) - 128, tmp = file.replace(/\.mp4$/, '.small.mp4');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', file, '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', `${kbps}k`, '-maxrate', `${kbps}k`, '-bufsize', `${kbps * 2}k`, '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', tmp]);
  fs.renameSync(tmp, file);
}

/** Duration and size of a video (ffmpeg -i parsing, no ffprobe needed). */
export function probe(file: string): { durationS: number; width: number; height: number; bytes: number } {
  let txt = '';
  try { execFileSync(FFMPEG, ['-hide_banner', '-i', file], { stdio: 'pipe' }); } catch (e) { txt = String((e as { stderr?: Buffer }).stderr || ''); }
  const d = txt.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/), v = txt.match(/Video: .*?(\d{3,4})x(\d{3,4})/);
  return { durationS: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0, width: v ? +v[1] : 0, height: v ? +v[2] : 0, bytes: fs.statSync(file).size };
}
