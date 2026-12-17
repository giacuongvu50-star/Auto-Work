import { describe, expect, it } from 'vitest';
import { formatCanvasMediaError } from './canvasErrorFormat';

describe('formatCanvasMediaError', () => {
  it('explains MiniMax 1008 insufficient balance and Coding Plan key limitation clearly', () => {
    const imgMsg = formatCanvasMediaError(new Error('MiniMax API error 1008: insufficient balance'), 'image');
    expect(imgMsg).toContain('1008');
    expect(imgMsg).toContain('sk-cp-');
    expect(imgMsg).toContain('本地图补位');

    const vidMsg = formatCanvasMediaError('HTTP 402 insufficient balance', 'video');
    expect(vidMsg).toContain('本地视频补位');
  });

  it('translates auth, rate limit, timeout, and safety errors', () => {
    expect(formatCanvasMediaError('401 invalid_api_key', 'image')).toContain('鉴权失败');
    expect(formatCanvasMediaError('429 too many requests', 'image')).toContain('限流');
    expect(formatCanvasMediaError('ETIMEDOUT while connecting', 'video')).toContain('超时');
    expect(formatCanvasMediaError('blocked by content safety policy', 'image')).toContain('安全过滤');
  });

  it('preserves admin circuit-breaker pause notice', () => {
    expect(formatCanvasMediaError('管理员已临时暂停平台生图服务（熔断维护中）', 'image')).toContain('熔断维护中');
  });
});
