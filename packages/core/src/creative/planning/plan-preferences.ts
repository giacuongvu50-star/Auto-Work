import { CHANNELS, type Channel, type ContentFormat } from '../../types';

export const PLAN_DIRECTIONS = ['实操教程', '案例拆解', '产品介绍', '个人经历', '观点分享', '常见问题答疑'] as const;
export const PLAN_FORMATS: { value: ContentFormat; label: string }[] = [
  { value: 'note', label: '图文笔记' }, { value: 'article', label: '长文' },
  { value: 'video_script', label: '视频' }, { value: 'answer', label: '问答' },
];
export interface PlanPreferences { directions: string[]; formats: ContentFormat[]; instructions: string; channels?: Channel[]; taskCount?: number; startDate?: string; cadence?: string }
export interface PlanPreferencesRequest { id: string; profileId: string; profileName: string; preferences: PlanPreferences; fromConversation?: boolean; conversation?: string }
export function parsePlanPreferences(value: unknown): PlanPreferences {
  if (!value || typeof value !== 'object') throw new Error('请选择内容偏好');
  const v = value as Record<string, unknown>;
  if (!Array.isArray(v.directions) || v.directions.length > 12 || v.directions.some(x => typeof x !== 'string' || !x.trim() || x.length > 120)) throw new Error('内容方向无效，每项请填写 120 字以内的具体主题');
  if (!Array.isArray(v.formats) || v.formats.some(x => !PLAN_FORMATS.some(f => f.value === x))) throw new Error('内容形式无效');
  if (typeof v.instructions !== 'string' || v.instructions.length > 2000) throw new Error('补充要求最多 2000 字');
  if (v.channels !== undefined && (!Array.isArray(v.channels) || v.channels.some(c => !CHANNELS.includes(c as Channel)))) throw new Error('发布平台无效');
  if (v.taskCount !== undefined && (!Number.isInteger(v.taskCount) || Number(v.taskCount) < 1 || Number(v.taskCount) > 7)) throw new Error('每周最多安排 7 条主任务，本批篇数请填写 1 至 7');
  if (v.startDate !== undefined && (typeof v.startDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v.startDate) || !Number.isFinite(Date.parse(v.startDate)) || new Date(v.startDate).toISOString().slice(0,10) !== v.startDate)) throw new Error('开始日期无效');
  if (v.cadence !== undefined && (typeof v.cadence !== 'string' || v.cadence.length > 200)) throw new Error('发布节奏最多 200 字');
  const preferences: PlanPreferences = { directions: [...new Set(v.directions.map(x => x.trim()))], formats: [...new Set(v.formats)] as ContentFormat[], instructions: v.instructions.trim(),
    ...(v.channels !== undefined ? {channels:[...new Set(v.channels as Channel[])]} : {}),
    ...(v.taskCount !== undefined ? {taskCount:v.taskCount as number} : {}),
    ...(v.startDate !== undefined ? {startDate:v.startDate as string} : {}),
    ...(v.cadence !== undefined ? {cadence:(v.cadence as string).trim()} : {}),
  };
  if (!preferences.directions.length && !preferences.instructions) throw new Error('请选择至少一个内容方向，或填写自定义要求');
  return preferences;
}
