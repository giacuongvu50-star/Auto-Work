import { expect, it } from 'vitest';
import { matchingPixels, visualTargetUnchanged } from './visualFrame';
it('rejects changed controls and tolerates small compression noise', () => {
  const original = new Uint8ClampedArray(400).fill(100);
  expect(matchingPixels(original, new Uint8ClampedArray(400).fill(102))).toBe(true);
  expect(matchingPixels(original, new Uint8ClampedArray(400).fill(200))).toBe(false);
  expect(matchingPixels(original, new Uint8ClampedArray())).toBe(false);
});
it('does not decode identical captures', async () => expect(await visualTargetUnchanged('same', 'same', .5, .5)).toBe(true));
