import type { Asset, PlanTask } from '@gravity/core';

/** 仅继承这条任务采用的完整视频；同一来源不重复让用户选择。 */
export function taskVideoReferences(assets: Asset[], task: PlanTask, adoptedIds: string[] = [], preferredId?: string) {
  const adopted = new Set(adoptedIds);
  const candidates = assets.filter(a => !a.deletedAt && a.type === 'video' && a.source === 'reference'
    && !!a.filePath && !a.tags?.includes('reference-playback-frames') && !a.tags?.includes('placeholder')
    && (!task.profileId || !a.profileId || a.profileId === task.profileId)
    && (a.taskId === task.id || adopted.has(a.id) || a.id === preferredId));
  candidates.sort((a,b) => Number(b.id === preferredId) - Number(a.id === preferredId) || b.createdAt - a.createdAt);
  const sources = new Set<string>();
  return candidates.filter(a => {
    const source = a.sourceMeta?.platformUrl || a.filePath!;
    if (sources.has(source)) return false;
    sources.add(source); return true;
  });
}
