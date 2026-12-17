import { describe, expect, it } from 'vitest';
import { COVER_BADGE_PRESETS, COVER_TEMPLATES, wrapCoverLines } from './coverTypography';

describe('coverTypography', () => {
  it('wraps CJK and mixed titles cleanly within max 4 lines', () => {
    const lines = wrapCoverLines('别再靠脑子硬记了！这套生活助理记忆工作流直接省一半时间', 10);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.length).toBeLessThanOrEqual(4);
    expect(lines.join('')).toContain('生活助理记忆');
  });

  it('respects explicit manual line breaks', () => {
    expect(wrapCoverLines('第一行标题\n第二行副题', 12)).toEqual(['第一行标题', '第二行副题']);
  });

  it('exposes 4 distinct cover templates and badge presets', () => {
    expect(COVER_TEMPLATES).toHaveLength(4);
    expect(new Set(COVER_TEMPLATES.map((t) => t.id)).size).toBe(4);
    expect(COVER_BADGE_PRESETS.length).toBeGreaterThanOrEqual(4);
  });
});
