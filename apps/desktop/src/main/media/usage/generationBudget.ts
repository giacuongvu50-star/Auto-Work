import { loadDailyQuota } from "./dailyQuota";
import { getSetting, setSetting } from '../../storage';
export type BudgetKind = 'image' | 'repair' | 'video';
export interface GenerationBudget { limits: Record<BudgetKind, number>; used: Record<BudgetKind, number> }
const defaults = { image: 18, repair: 9, video: 3 };
const key = (profile: string, task: string) => `generation-budget:${JSON.stringify([profile, task])}`;
export function getGenerationBudget(profile: string, task: string, limits = defaults): GenerationBudget {
  const raw = getSetting(key(profile, task));
  if (!raw) return { limits: {...limits}, used: {image:0, repair:0, video:0} };
  try {
    const value = JSON.parse(raw) as GenerationBudget;
    for (const kind of ['image','repair','video'] as const) {
      if (!Number.isSafeInteger(value.used[kind]) || value.used[kind] < 0) throw new Error();
    }
    return {...value,limits:{...limits}};
  } catch { throw new Error('任务生成预算记录无法读取，已停止调用。请恢复记录后继续，避免重复计费。'); }
}
export async function loadGenerationLimits() {
 const specs=[['image','taskImageRequestLimit'],['repair','taskImageRepairLimit']] as const;
 const values=await Promise.all(specs.map(async([kind,field])=>[kind,(await loadDailyQuota({field,cacheKey:`generation_limit_${kind}`,fallback:defaults[kind],unit:'次',label:'任务生成'})).dailyQuota] as const));
 return {...Object.fromEntries(values),video:0} as GenerationBudget['limits'];
}
/** Reserve synchronously BEFORE dispatch. Failed/unknown requests remain counted across restarts and new batches. */
export function reserveGeneration(profile: string, task: string, kind: BudgetKind, limits = defaults) {
  if(kind==='video')return; // 视频改为成功阶段计数，旧启动记录仅用于诊断。
  const budget = getGenerationBudget(profile, task, limits);
  const counters: BudgetKind[] = kind === 'repair' ? ['image','repair'] : [kind];
  if (counters.some(k => budget.used[k] >= budget.limits[k])) throw new Error('已达到本任务生成次数上限，后续请求已停止。请核对已生成结果和服务商用量，套餐上限由管理员在档位权益中调整。');
  for (const counter of counters) budget.used[counter]++;
  setSetting(key(profile, task), JSON.stringify(budget));
}
