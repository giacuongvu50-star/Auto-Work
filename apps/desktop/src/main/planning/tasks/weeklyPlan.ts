import {addDays, type Plan, type PlanTask} from '@gravity/core';
import {getActivePlanBundle, getActiveProfile, savePlan, listWeeklyReviews} from '../../repo';

/** Continue after existing future arrangements; never silently replace them. */
export function nextPlanWeekStart(today:string,tasks:PlanTask[]):string {
  const last=tasks.filter(t=>t.status!=='skipped'&&t.date>=today).map(t=>t.date).sort().at(-1);
  return last?addDays(last,1):today;
}
let saving=false;
export async function saveWeeklyPlan(proposed:Plan,tasks:PlanTask[],signal?:AbortSignal):Promise<Plan> {
  if(saving)throw Error('正在保存本周安排，请稍后重试');
  saving=true;
  try {
    signal?.throwIfAborted();
    const dates=tasks.map(t=>t.date);
    if(!tasks.length || tasks.length>7 || new Set(dates).size!==dates.length || tasks.some(t=>!/^\d{4}-\d{2}-\d{2}$/.test(t.date)||!Number.isFinite(Date.parse(t.date)))) throw Error("每周安排1至7条任务，每天最多1条");
    dates.sort();
    if(Date.parse(dates.at(-1)!)-Date.parse(dates[0])>=7*86400000)throw Error("每批任务须在7天内");
    const profile=await getActiveProfile();
    if(!profile||profile.id!==proposed.profileId)throw Error('工作空间已切换，未保存计划');
    const current=await getActivePlanBundle();
    if(current&&current.plan.profileId&&current.plan.profileId!==profile.id)throw Error('工作空间已切换，未保存计划');
    const occupied=new Set(current?.tasks.filter(t=>t.status!=='skipped').map(t=>t.date));
    if(tasks.some(t=>occupied.has(t.date)))throw Error('这些日期已有安排，原任务已保留。请选择空闲日期或调整已有任务');
    const plan=current?.plan??proposed;
    signal?.throwIfAborted();
    await savePlan(plan,tasks.map(t=>({...t,planId:plan.id})));
    return plan;
  } finally {saving=false;}
}

export async function weeklyPlanEvidence(profileId:string) {
  return (await listWeeklyReviews()).filter(r=>r.profileId===profileId).sort((a,b)=>b.createdAt-a.createdAt).slice(0,3);
}
