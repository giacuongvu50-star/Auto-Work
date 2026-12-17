import type { Profile } from '@gravity/core';
import { reviseVariant, type GeneratedContent, type LLMProvider, type PlanTask } from '@gravity/core';

/** 只生成待预览的修订稿；用户保存时沿用编辑器的版本检查与合规检查。 */
export async function optimizeCopy(input: { taskId: string; contentId: string; variantId: string; instruction: string }, deps: {
  getTask(id: string): Promise<PlanTask | null>;
  getContent(id: string): Promise<GeneratedContent | null>;
  guard(task: PlanTask): Promise<string | null>;
  provider: LLMProvider;
  getProfile?: () => Promise<Profile | null>;
  getCreativeContext?: (task: PlanTask) => Promise<string>;
}) {
  if (typeof input?.instruction !== 'string' || !input.instruction.trim() || input.instruction.length > 2000) throw new Error('请填写优化要求，最多 2000 字');
  const task = await deps.getTask(input.taskId);
  const content = await deps.getContent(input.contentId);
  const variant = content?.variants.find(v => v.id === input.variantId);
  if (!task || task.contentId !== content?.id || content?.channel !== task.channel || !variant) throw new Error('任务或方案已变更，请重新打开后重试');
  const blocked = await deps.guard(task);
  if (blocked) throw new Error(blocked);
  const creativeContext=await deps.getCreativeContext?.(task) ?? '';
  const profile = await deps.getProfile?.();
  if(profile && task.profileId && profile.id !== task.profileId)throw Error('工作空间已切换，请重新打开任务');
  const revised = await reviseVariant(deps.provider, { channel: content.channel, variant, profile: profile ?? undefined, topic: task.topic, instruction: [creativeContext,input.instruction.trim()].filter(Boolean).join('\n') });
  const latestProfile = await deps.getProfile?.();
  if(deps.getProfile && (latestProfile?.id !== profile?.id || latestProfile?.updatedAt !== profile?.updatedAt))throw Error('档案已更新，未保存，请按最新资料重试');
  const latestTask = await deps.getTask(input.taskId);
  const latest = await deps.getContent(input.contentId);
  if (!latestTask || latestTask.contentId !== content.id || !latest || JSON.stringify(latest.variants) !== JSON.stringify(content.variants)) throw new Error('优化期间原方案已变更，未保存，请重新打开后重试');
  if (creativeContext !== (await deps.getCreativeContext?.(latestTask) ?? '')) throw Error('创作想法已更新，未替换原方案，请按最新要求重试');
  const blockedNow = await deps.guard(latestTask);
  if (blockedNow) throw new Error(blockedNow);
  return { title: revised.title, body: revised.body, hashtags: revised.hashtags, ...(revised.coverIdea !== undefined ? { coverIdea: revised.coverIdea } : {}), ...(revised.mediaPlan !== undefined ? { mediaPlan: revised.mediaPlan } : {}) };
}
