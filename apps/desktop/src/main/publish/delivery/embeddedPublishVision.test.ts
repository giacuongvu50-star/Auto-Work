import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { isPackaged: false }, dialog: {} }));

import { visionLabelMatches } from './embeddedPublishVision';

describe('视觉定位的标签校验', () => {
  it('模型标签与命中元素文字一致时通过', () => {
    expect(visionLabelMatches('上传图文', { ok: true, text: '上传图文' })).toBe(true);
    expect(visionLabelMatches('上传图文按钮', { ok: true, text: '上传图文' })).toBe(true);
  });

  it('标签明显不一致时拒绝', () => {
    expect(visionLabelMatches('发布', { ok: true, text: '取消' })).toBe(false);
    expect(visionLabelMatches('上传图文', { ok: true, text: '上传视频' })).toBe(false);
  });

  it('没有标签或元素没有文字时不因标签本身拒绝', () => {
    expect(visionLabelMatches(undefined, { ok: true, text: '发布' })).toBe(true);
    expect(visionLabelMatches('标题输入框', { ok: true, text: '', aria: '' })).toBe(true);
  });
});
