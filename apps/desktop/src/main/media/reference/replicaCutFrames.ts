import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runVideoEncoder } from '../video/explainerRender';
import { cleanupReferenceFiles } from '../../research/references/referenceCleanup';

export interface ReplicaCutFrames {
  time: number;
  before?: string;
  after?: string;
}

/** Resolve presentation timestamps before sampling so VFR footage needs no guessed frame rate. */
export async function readReplicaCutFrames(source: string, cuts: number[], check: () => void): Promise<ReplicaCutFrames[]> {
  if (!cuts.length) return [];
  const dir = await mkdtemp(join(tmpdir(), 'gravity-cut-'));
  try {
    const input = ['-i', source, '-map', '0:v:0', '-an'];
    await runVideoEncoder([...input, '-vf', 'scale=2:2', '-vsync', '0', '-enc_time_base', '1:1000000', '-f', 'framecrc', 'times.txt'], dir);
    check();
    const metadata = await readFile(join(dir, 'times.txt'), 'utf8');
    const times = metadata.split(/\r?\n/).filter(line => line.startsWith('0,')).map(line => Number(line.split(',')[2]));
    if (!times.length || times.some(t => !Number.isFinite(t))) throw Error('无法读取原片帧时间');
    const pairs = cuts.map(time => {
      const index = times.findIndex(pts => pts >= Math.round(time * 1e6));
      return {time, before: index < 0 ? times.length - 1 : index - 1, after: index};
    });
    const indices = [...new Set(pairs.flatMap(pair => [pair.before, pair.after]))].filter(i => i >= 0).sort((a,b) => a-b);
    const select = indices.map(i => 'eq(n,'+i+')').join('+');
    await runVideoEncoder([...input, '-vf', "select='"+select+"',scale=240:180:force_original_aspect_ratio=decrease", '-vsync', '0', '-q:v', '3', 'frame-%03d.jpg'], dir);
    check();
    const images = new Map<number,string>();
    for (const [order, index] of indices.entries()) {
      const bytes = await readFile(join(dir, 'frame-'+String(order+1).padStart(3,'0')+'.jpg'));
      images.set(index, 'data:image/jpeg;base64,'+bytes.toString('base64'));
    }
    return pairs.map(({time,before,after}) => ({time,before:images.get(before),after:images.get(after)}));
  } finally {
    await cleanupReferenceFiles([dir]);
  }
}
