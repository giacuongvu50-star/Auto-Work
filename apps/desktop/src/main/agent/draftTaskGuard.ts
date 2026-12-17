import {isIndependentCreation, creationScope} from '@gravity/core';
import type { PlanTask } from '@gravity/core';
import { getActivePlanBundle, getPlanTask, getActiveProfile, listJobsByStatus } from '../repo';

export async function draftTaskError(task: PlanTask, allowGenerating = false): Promise<string | null> {
  if (isIndependentCreation(task)) {
    const profile=await getActiveProfile(), stored=await getPlanTask(task.id);
    if(!profile||!stored||stored.planId!==creationScope(profile.id)||stored.planId!==task.planId)return '作品不存在或工作空间已切换';
    return ['published','skipped',...(allowGenerating?[]:['generating'])].includes(stored.status)?'请等待当前制作结束后继续':null;
  }
  const bundle = await getActivePlanBundle();
  if (!bundle?.tasks.some(item => item.id === task.id)) return '此任务不在当前档案的当前计划中，请重新读取当前任务';
  if (['published', 'skipped', ...(allowGenerating ? [] : ['generating'])].includes(task.status)) return '此任务已发布、已跳过或正在生成；请另建任务或等待当前操作完成';
  // waiting_user_action 已停止调度，payload 是独立的发布快照。允许修订草稿，
  // 不修改或重试旧发布任务；提交结果不确定的记录仍需在发布台账核对。
  const jobs = await listJobsByStatus(['queued', 'uploading', 'platform_reviewing', 'failed_retry']);
  return jobs.some(job => job.taskId === task.id && ['queued', 'uploading', 'platform_reviewing', 'failed_retry'].includes(job.status)) ? '此任务已有发布流程，请先在发布队列处理该任务后再改稿' : null;
}
