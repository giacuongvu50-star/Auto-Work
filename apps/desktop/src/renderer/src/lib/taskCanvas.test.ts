import { describe, expect, it } from 'vitest';
import type { CanvasSummary } from '@gravity/core';
import { latestTaskCanvas, taskBrief, taskCanvasDefaults } from './taskCanvas';

describe('task canvas entry', () => {
  it('sets channel-specific modes, ratios and counts', () => {
    expect(taskCanvasDefaults({ format: 'note', channel: 'xiaohongshu' }))
      .toEqual({ mode: 'photo_carousel', aspectRatio: '3:4', shotCount: 4 });
    expect(taskCanvasDefaults({ format: 'video_script', channel: 'douyin' }))
      .toEqual({ mode: 'video', aspectRatio: '9:16', shotCount: 6 });
    expect(taskCanvasDefaults({ format: 'video_script', channel: 'bilibili' }).aspectRatio).toBe('16:9');
    expect(taskCanvasDefaults({ format: 'note', channel: 'douyin' }).mode).toBe('photo_carousel');
  });
  it('uses the latest non-template belonging to this task and workspace only', () => {
    const item = {id:'old',taskId:'task',profileId:'profile',updatedAt:1,isTemplate:false} as CanvasSummary;
    const items = [item, {...item,id:'template',isTemplate:true,updatedAt:4},
      {...item,id:'new',updatedAt:2}, {...item,taskId:'other',updatedAt:5}, {...item,profileId:'elsewhere',updatedAt:6}];
    expect(latestTaskCanvas(items,'task','profile')?.id).toBe('new');
    expect(latestTaskCanvas(items,'task','missing')).toBeUndefined();
  });
  it('includes the angle and caps the draft excerpt', () => {
    expect(taskBrief({topic:'标题',angle:'场景'},'a'.repeat(300))).toBe('标题；切入角度：场景；参考文案：'+'a'.repeat(220));
  });
});
