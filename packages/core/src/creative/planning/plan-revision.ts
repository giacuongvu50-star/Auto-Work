import type { PlanTask } from '../../types';

export type PlanTaskChanges = Partial<Pick<PlanTask, 'date' | 'topic' | 'angle' | 'goal'>>;
export interface PlanTaskRevision { taskId: string; expectedRevision: string; changes: PlanTaskChanges }
/** Stable optimistic snapshot; null and absent optional fields are equivalent across SQLite/PG. */
export function planTaskRevision(task: Pick<PlanTask, 'id' | 'date' | 'channel' | 'format' | 'topic' | 'angle' | 'goal' | 'status' | 'contentId'>): string {
 return JSON.stringify([task.id, task.date, task.channel, task.format, task.topic, task.angle ?? '', task.goal, task.status, task.contentId ?? '']);
}
export function parsePlanRevisions(value: unknown): PlanTaskRevision[] {
 if (!Array.isArray(value) || !value.length || value.length > 60) throw new Error('请提供 1–60 条待修改任务');
 const ids = new Set<string>();
 return value.map(item => {
  if (!item || typeof item.taskId !== 'string' || !item.taskId || ids.has(item.taskId) || typeof item.expectedRevision !== 'string' || item.expectedRevision.length > 6000) throw new Error('任务编号或原版本无效，请重新读取计划');
  ids.add(item.taskId);
  const changes: PlanTaskChanges = {};
  if (!item.changes || typeof item.changes !== 'object' || Array.isArray(item.changes)) throw new Error('缺少修改内容');
  for (const key of Object.keys(item.changes)) {
   if (!['date','topic','angle','goal'].includes(key)) throw new Error('仅可修改日期、选题、角度和目标；保留原渠道、文案和任务状态');
   const field = key as keyof PlanTaskChanges;
   const raw = item.changes[field];
   const max = field === 'topic' ? 300 : field === 'angle' ? 2000 : field === 'goal' ? 1000 : 10;
   if (typeof raw !== 'string' || raw.length > max || (field !== 'angle' && !raw.trim())) throw new Error('修改内容为空或过长');
   if (field === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !Number.isFinite(Date.parse(raw)) || new Date(raw).toISOString().slice(0,10) !== raw)) throw new Error('日期须为有效的 YYYY-MM-DD');
   changes[field] = raw.trim();
  }
  if (!Object.keys(changes).length) throw new Error('缺少修改内容');
  return { taskId: item.taskId, expectedRevision: item.expectedRevision, changes };
 });
}
export function assertPlanTaskRevisable(task: Parameters<typeof planTaskRevision>[0], revision: PlanTaskRevision, hasPublishing: boolean): void {
 if (['published','skipped','generating'].includes(task.status) || hasPublishing) throw new Error(`任务 ${task.id} 已完成、正在生成或涉及发布流程，请先处理该任务；本批未保存`);
 if (planTaskRevision(task) !== revision.expectedRevision) throw new Error(`任务 ${task.id} 已变更，请重新读取计划；本批未保存`);
}
