import type { PlanTask } from '../../types';
import { planTaskRevision } from '../../creative/planning/plan-revision';

export interface ReplacementTopic { topic: string; angle: string; goal: string }
export interface TaskMutation {
  taskId: string; profileId: string; expectedRevision: string;
  replacement?: ReplacementTopic & { id: string };
}
export const TASK_BUSY_PUBLISH_STATES = ['queued', 'uploading', 'platform_reviewing', 'failed_retry', 'waiting_user_action'];
export function parseReplacementTopic(raw: unknown): ReplacementTopic {
  if (!raw || typeof raw !== 'object') throw Error('新选题未完整返回，请重试');
  const value = raw as Record<string, unknown>;
  const field = (key: string, max: number) => {
    const text = value[key];
    if (typeof text !== 'string' || !text.trim() || text.length > max) throw Error('新选题、角度或目标为空或过长');
    return text.trim();
  };
  return { topic: field('topic', 300), angle: field('angle', 2000), goal: field('goal', 1000) };
}
export function parseTaskMutation(raw: unknown): TaskMutation {
  const value = raw as TaskMutation;
  if (!value || ![value.taskId, value.profileId].every(id => typeof id === 'string' && /^[\w-]{1,100}$/.test(id)) || typeof value.expectedRevision !== 'string' || !value.expectedRevision || value.expectedRevision.length > 10000) throw Error('任务信息不完整，请重新打开任务');
  if (value.replacement !== undefined && (!value.replacement || typeof value.replacement.id !== 'string' || !/^[\w-]{1,100}$/.test(value.replacement.id) || value.replacement.id === value.taskId)) throw Error('新任务编号无效');
  return { taskId: value.taskId, profileId: value.profileId, expectedRevision: value.expectedRevision,
    ...(value.replacement ? { replacement: { ...parseReplacementTopic(value.replacement), id: value.replacement.id } } : {}) };
}
export function assertTaskManageable(task: PlanTask, input: TaskMutation, hasPublishing: boolean): void {
  if (task.id !== input.taskId || planTaskRevision(task) !== input.expectedRevision) throw Error('任务已变更，请重新打开后操作');
  if (task.status === 'generating') throw Error('任务正在生成，请等待完成后再操作');
  if (hasPublishing) throw Error('任务涉及发布流程，请先在发布台账处理后再操作');
  if (input.replacement && task.status === 'published') throw Error('已发布任务不能换题，请新建任务；原发布记录会保留');
  if (input.replacement && input.replacement.topic.replace(/\s/g, '') === task.topic.replace(/\s/g, '')) throw Error('新选题与原选题相同，请重新生成或调整');
}
export function replacementTask(task: PlanTask, input: TaskMutation): PlanTask {
  if (!input.replacement) throw Error('缺少新选题');
  return { id: input.replacement.id, planId: task.planId, profileId: input.profileId,
    date: task.date, channel: task.channel, format: task.format, status: 'todo',
    topic: input.replacement.topic, angle: input.replacement.angle, goal: input.replacement.goal };
}
