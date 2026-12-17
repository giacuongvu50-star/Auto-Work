import { TASK_REPLACEMENT_PROMPT, completeStructured, genId, parseReplacementTopic, parseTaskMutation, parsePlanRevisions, assertPlanTaskRevisable, assertTaskManageable, TASK_BUSY_PUBLISH_STATES, type TaskMutation } from '@gravity/core';
import { getActiveProfile, getActivePlanBundle, listJobsByStatus, getLatestStrategy, listAssets, mutateSingleTask, revisePlanTasks } from '../../repo';
import { hasRealProvider, currentProvider, NO_PROVIDER_MSG } from '../../llmProvider';
import { chatMemoryContext } from '../../chat/memory/chatMemory';
import { assertSessionWork } from '../../sessionWork';
import { emitToRenderer } from '../../events';
import { readCreativeIntent, parseCreativeGuidance } from '@gravity/core';

let activityBlocked = (_profileId: string, _taskId: string) => false;
export function setTaskManagementActivityReader(reader: typeof activityBlocked) { activityBlocked = reader; }
async function context(taskId: string, revision: string) {
  const started = chatMemoryContext();
  const check = () => { assertSessionWork(); if (started !== chatMemoryContext()) throw Error('工作空间已变化，请重新打开任务'); };
  const profile = await getActiveProfile(); check();
  const bundle = await getActivePlanBundle(); check();
  const source = bundle?.tasks.find(task => task.id === taskId);
  const task = source ? { ...source } : undefined;
  if (!profile || !task) throw Error('任务不在当前工作空间的计划中，请刷新列表');
  const input = parseTaskMutation({ taskId, expectedRevision: revision, profileId: profile.id });
  const jobs = await listJobsByStatus(TASK_BUSY_PUBLISH_STATES as import('@gravity/core').PublishJobStatusName[]); check();
  assertTaskManageable(task, input, jobs.some(job => job.taskId === taskId));
  if (activityBlocked(profile.id, taskId)) throw Error('该任务的素材或描述仍在制作，请先停止后台任务并等待当前项结束');
  return { task, profile, bundle: bundle!, input, check };
}

/** 只生成待确认的任务简报，不写计划，不复用旧主题的文案或素材关联。 */
export async function proposeReplacementTask(taskId: string, expectedRevision: string, preference = ''): Promise<TaskMutation> {
  if (typeof preference !== 'string' || preference.length > 1200) throw Error('换题要求过长');
  const c = await context(taskId, expectedRevision);
  if (c.task.status === 'published') throw Error('已发布任务请另建新任务');
  if (!hasRealProvider()) throw Error(NO_PROVIDER_MSG);
  const strategy = await getLatestStrategy(c.profile.id); c.check();
  const assets = await listAssets('real'); c.check();
  const scopedAssets = assets.filter(a => !a.deletedAt && (!a.profileId || a.profileId === c.profile.id));
  const kind = c.task.format === 'video_script' ? 'video' : 'image';
  const guidanceAsset = scopedAssets.filter(a => a.taskId === taskId && a.tags?.includes('creative-guidance') && a.tags.includes(kind)).sort((a,b) => b.createdAt-a.createdAt)[0];
  // The user's saved intent is context, not a randomly selected material from another task.
  const creative = {
    intent: readCreativeIntent(scopedAssets, c.profile.id, taskId),
    guidance: guidanceAsset ? parseCreativeGuidance(JSON.parse(guidanceAsset.body ?? '{}')) : undefined,
  };
  const materials = scopedAssets.filter(a => (!a.taskId || a.taskId === taskId) && a.source !== 'reference'
    && !a.tags?.some(tag => ['task-creative-intent','creative-guidance','creative-conversation','creative-draft','creative-reflection','creative-review','creative-output'].includes(tag)
      || /^(guided-|replica-|video-effect:)/.test(tag)))
    .slice(0,12).map(a => ({ title:a.title, text:a.type === 'text' ? a.body?.slice(0,800) : undefined }));
  const result = await completeStructured<unknown>({
    provider: currentProvider(), tier: 'pro', maxTokens: 2000, mockFallback: null,
    system: TASK_REPLACEMENT_PROMPT,
    user: JSON.stringify({ profile: c.profile, strategy, original: c.task, creative, otherTopics: c.bundle.tasks.filter(t => t.id !== taskId).map(t => t.topic).slice(0,60), materials, preference }),
    validate: value => { try { const replacement = { ...parseReplacementTopic(value), id: 'proposal' }; assertTaskManageable(c.task, { ...c.input, replacement }, false); return true; } catch { return false; } },
  });
  c.check();
  await context(taskId, expectedRevision); c.check();
  return { ...c.input, replacement: { ...parseReplacementTopic(result), id: genId('task') } };
}

export async function manageSingleTask(raw: Omit<TaskMutation, 'profileId'> & { profileId?: string }): Promise<{ taskId?: string }> {
  const c = await context(raw?.taskId, raw?.expectedRevision);
  if (raw.profileId && raw.profileId !== c.profile.id) throw Error('工作空间已变化，请重新打开任务');
  const input = parseTaskMutation({ ...raw, profileId: c.profile.id });
  assertTaskManageable(c.task, input, false); c.check();
  const result = await mutateSingleTask(input);
  emitToRenderer('plan:event', { type: 'changed' });
  emitToRenderer('chat:event', { type: 'state-changed' });
  return result;
}

/** 原任务就地修改；沿用持久层的版本与发布状态校验，不生成或覆盖内容。 */
export async function reviseSingleTask(raw: unknown): Promise<void> {
  const [input] = parsePlanRevisions([raw]);
  const c = await context(input.taskId, input.expectedRevision);
  assertPlanTaskRevisable(c.task, input, false);
  c.check();
  await revisePlanTasks(c.task.planId, c.profile.id, [input]);
  emitToRenderer('plan:event', { type: 'changed' });
  emitToRenderer('chat:event', { type: 'state-changed' });
}
