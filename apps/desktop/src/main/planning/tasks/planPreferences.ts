import { randomUUID } from 'node:crypto';
import { parsePlanPreferences, type PlanPreferences, type PlanPreferencesRequest } from '@gravity/core';
import { emitToRenderer } from '../../events';

type Pending = { request: PlanPreferencesRequest; finish: (value: PlanPreferences | null) => void };
let pending: Pending | null = null;
const previous = new Map<string, PlanPreferences>();
export function pendingPlanPreferences() { return pending?.request ?? null; }
export function answerPlanPreferences(id: string, profileId: string, value: unknown) {
  if (!pending || pending.request.id !== id) throw new Error('这次计划选择已结束，请重新生成');
  if (pending.request.profileId !== profileId) { pending.finish(null); throw new Error('工作空间已切换，请重新生成'); }
  const preferences = value === null ? null : parsePlanPreferences(value);
  if (preferences) previous.set(profileId, preferences);
  pending.finish(preferences);
}
export function requestPlanPreferences(profileId: string, profileName: string, signal?: AbortSignal, conversation?: string, initial?: PlanPreferences, suggestedStart?: string): Promise<PlanPreferences | null> {
  if (signal?.aborted) return Promise.resolve(null);
  if (pending) throw new Error('请先完成当前的计划偏好选择');
  if (conversation && !initial) throw new Error('尚未完成讨论整理，请重试创建计划');
  return new Promise(resolve => {
    const abort = () => finish(null);
    const timer = setTimeout(abort, 10 * 60_000);
    const finish = (value: PlanPreferences | null) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      pending = null;
      emitToRenderer('plan:preferences', null);
      resolve(value);
    };
    pending = { request: { id: randomUUID(), profileId, profileName, ...(conversation ? { fromConversation: true, conversation } : {}), preferences: conversation ? initial! : { ...(previous.get(profileId) ?? { directions: [], formats: [], instructions: '' }), ...(suggestedStart ? {startDate:suggestedStart} : {}) } }, finish };
    signal?.addEventListener('abort', abort, { once: true });
    emitToRenderer('plan:preferences', pending.request);
  });
}

export function clearPlanPreferences(): void {
  pending?.finish(null);
  previous.clear();
}
