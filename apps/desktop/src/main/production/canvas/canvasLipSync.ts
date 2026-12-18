import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname } from 'node:path';
import { videoEncoderPath } from '../../media/video/videoEncoderPath';
import { runVideoEncoder } from '../../media/video/explainerRender';

// Compare loudness contours, not sample phase: H3 can change pitch and timbre.
const step = 0.02;
async function envelope(path: string, signal: AbortSignal) {
  const { stdout } = await promisify(execFile)(videoEncoderPath(), [
    '-v', 'error', '-i', path, '-t', '16', '-vn', '-ar', '8000', '-ac', '1', '-f', 's16le', '-',
  ], { encoding: 'buffer', windowsHide: true, signal, timeout: 30000 });
  const frames: number[] = [];
  for (let i = 0; i + 320 <= stdout.length; i += 320) {
    let power = 0;
    for (let j = i; j < i + 320; j += 2) power += stdout.readInt16LE(j) ** 2;
    frames.push(Math.sqrt(power / 160));
  }
  const peak = Math.max(1, ...frames);
  return frames.map(x => x < 25 ? 0 : Math.sqrt(x / peak));
}

export function alignDialogue(source: number[], dub: number[]) {
  let end = dub.length;
  while (end && dub[end - 1] < 0.18) end--;
  if (end < 20 || source.length < end - 5) return;
  let best = 0;
  let lag = 0;
  for (let shift = -12; shift <= 25; shift++) {
    let a = 0, b = 0, aa = 0, bb = 0, ab = 0;
    for (let i = 0; i < end; i++) {
      const x = source[i + shift] ?? 0, y = dub[i];
      a += x; b += y; aa += x*x; bb += y*y; ab += x*y;
    }
    const variance = (aa - a*a/end) * (bb - b*b/end);
    if (variance < 0.01) continue;
    const score = (ab - a*b/end) / Math.sqrt(variance);
    if (score > best) { best = score; lag = shift; }
  }
  if (best < 0.55) return;
  // Only hold a reaction when silence separates a matched line from extra speech.
  const tail = source.slice(end + lag);
  const quiet = tail.findIndex((_, i) => i <= 8 && tail.slice(i, i+6).length === 6 &&
    tail.slice(i, i+6).every(x => x < 0.16));
  const extra = quiet >= 0 && tail.slice(quiet + 6).filter(x => x > 0.32).length >= 8;
  return {
    offsetMs: lag * 20, correlation: Math.round(best * 100) / 100,
    holdAt: extra && tail.length <= 100 ? (end + lag + quiet + 5) * step : undefined,
  };
}

export async function syncDialogue(video: string, voice: string, output: string, duration: number, signal: AbortSignal) {
  const [source, dub] = await Promise.all([envelope(video, signal), envelope(voice, signal)]);
  const match = alignDialogue(source, dub);
  if (!match) return;
  const shift = match.offsetMs / 1000;
  const filters = [
    'trim=start=' + Math.max(0, shift) + (match.holdAt ? ':end=' + match.holdAt : ''),
    'setpts=PTS-STARTPTS',
    'tpad=start_mode=clone:start_duration=' + Math.max(0,-shift) + ':stop_mode=clone:stop_duration=' + duration,
  ];
  await runVideoEncoder(['-i',video,'-i',voice,'-map','0:v:0','-map','1:a:0','-vf',filters.join(','),
    '-af','apad','-t',String(duration),'-c:v','libx264','-crf','17','-preset','veryfast','-pix_fmt','yuv420p',
    '-c:a','aac','-b:a','192k','-movflags','+faststart',output],dirname(output),signal);
  return match;
}
