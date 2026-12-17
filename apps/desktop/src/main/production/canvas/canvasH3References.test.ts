import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { canvasH3References } from './canvasH3References';

const picture = (background: string) =>
  sharp({ create: { width: 360, height: 640, channels: 3, background } });

it('keeps the first frame, deduplicates and converts two images without editing files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gravity-refs-'));
  try {
    const path = join(dir, 'first.jpg');
    const jpg = await picture('red').jpeg().toBuffer();
    await writeFile(path, jpg);
    const webp = await picture('blue').webp().toBuffer();
    const refs = await canvasH3References([path, path, 'data:image/jpeg;base64,' + jpg.toString('base64'),
      'data:image/webp;base64,' + webp.toString('base64'), 'unused']);
    expect(refs).toHaveLength(2);
    for (const [i, ref] of refs.entries()) {
      expect(ref.startsWith('data:image/png;base64,')).toBe(true);
      const image = sharp(Buffer.from(ref.split(',')[1], 'base64'));
      expect(await image.metadata()).toMatchObject({ format: 'png', width: 360, height: 640 });
      expect((await image.stats()).channels[i * 2].mean).toBeGreaterThan(240);
    }
    expect(await readFile(path)).toEqual(jpg);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('fits noisy PNGs into the H3 payload limit', async () => {
  const png = await sharp(randomBytes(1600 * 1600 * 3), {
    raw: { width: 1600, height: 1600, channels: 3 },
  }).png().toBuffer();
  expect(png.length).toBeGreaterThan(5 * 1024 * 1024);
  const [ref] = await canvasH3References(['data:image/png;base64,' + png.toString('base64')]);
  expect(ref.length).toBeLessThan(7 * 1024 * 1024);
}, 15000);

it('distinguishes text-only generation from missing or invalid references', async () => {
  expect(await canvasH3References([])).toEqual([]);
  await expect(canvasH3References(['missing-file.jpg'])).rejects.toThrow('找不到参考图');
  await expect(canvasH3References(['data:image/png;base64,AA=='])).rejects.toThrow('损坏');
});
