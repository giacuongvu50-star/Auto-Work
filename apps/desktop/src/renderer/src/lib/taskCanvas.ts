import type { CanvasSummary, PlanTask } from '@gravity/core';

export function taskCanvasDefaults(task: Pick<PlanTask, 'format' | 'channel'>) {
  if (task.format !== 'video_script') {
    return { mode: 'photo_carousel' as const, aspectRatio: '3:4', shotCount: 4 };
  }
  return {
    mode: 'video' as const,
    aspectRatio: task.channel === 'bilibili' || task.channel === 'zhihu' ? '16:9' : '9:16',
    shotCount: task.channel === 'douyin' ? 6 : 3,
  };
}

export function latestTaskCanvas(items: CanvasSummary[], taskId: string, profileId: string) {
  return items.filter(c => !c.isTemplate && c.taskId === taskId && c.profileId === profileId)
    .sort((a,b) => b.updatedAt - a.updatedAt)[0];
}

export function taskBrief(task: Pick<PlanTask, 'topic'|'angle'>, body?: string) {
  return [task.topic, task.angle && '切入角度：' + task.angle, body && '参考文案：' + body.slice(0, 220)]
    .filter(Boolean).join('；');
}
