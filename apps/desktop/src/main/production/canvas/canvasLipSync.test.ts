import { describe, it, expect } from 'vitest';
import { alignDialogue } from './canvasLipSync';

const line = Array.from({ length: 120 }, (_, i) => i % 17 < 6 ? 0 : (i * 37 % 11 + 2) / 13);
line[119] = 1;
const silence = (frames: number) => Array(frames).fill(0);

describe('dialogue timing', () => {
  it('matches speech starting later in the video', () => {
    const match = alignDialogue([...silence(8), ...line, ...silence(30)], line);
    expect(match).toEqual({ offsetMs: 160, correlation: 1, holdAt: undefined });
  });
  it('pads an early start and catches an extra utterance after the pause', () => {
    const match = alignDialogue([...line, ...silence(14), ...line.slice(0, 30)], [...silence(6), ...line]);
    expect(match?.offsetMs).toBe(-120);
    expect(match?.holdAt).toBeCloseTo(2.5);
  });
  it('leaves unmatched, silent and very short takes alone', () => {
    expect(alignDialogue(silence(180), line)).toBeUndefined();
    expect(alignDialogue(line, silence(150))).toBeUndefined();
    expect(alignDialogue(line, line.slice(0, 10))).toBeUndefined();
    expect(alignDialogue(line.map((_, i) => i % 2), line)).toBeUndefined();
  });
});
