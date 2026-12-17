import { describe, expect, it } from 'vitest';
import { buildFallbackCanvasCopyPack } from './canvasCopyPack';

describe('canvasCopyPack', () => {
  it('builds distinct platform-native copy variants for xiaohongshu, douyin, and zhihu', () => {
    const variants = buildFallbackCanvasCopyPack(
      '钳多多｜3:4 多图套图',
      ['封面：玄关钥匙收纳', '图2：桌面效率清单', '图3：多设备实时同步'],
      '钳多多｜生活助理的记忆',
    );
    expect(variants.map((v) => v.channel)).toEqual(['xiaohongshu', 'douyin', 'zhihu']);
    expect(new Set(variants.map((v) => v.title)).size).toBe(3);
    expect(new Set(variants.map((v) => v.body)).size).toBe(3);
    expect(variants[0].body).toContain('玄关钥匙收纳');
    expect(variants[1].body).toContain('收藏');
    expect(variants[2].body).toContain('一、核心执行清单');
    expect(variants.every((v) => v.hashtags.length >= 3)).toBe(true);
  });
});
