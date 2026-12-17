import type { LLMProvider, PlanTask, TaskStatus } from '@gravity/core';
import { trackGeneration } from '../../media/usage/generationActivity';
import { onSessionInvalidated } from '../../sessionWork';
export const DRAFT_TIMEOUT_MS = 5 * 60_000;
export type DraftRunState = { running: boolean; stage?: string; startedAt?: number };
type Run = { controller: AbortController; stage: string; startedAt: number };
const runs = new Map<string, Run>();
onSessionInvalidated(() => { for (const run of runs.values()) run.controller.abort(Error('登录会话已变化，请重新打开任务')); });
export function draftRunState(taskId: string): DraftRunState {
 const run = runs.get(taskId);
 return run ? { running: true, stage: run.stage, startedAt: run.startedAt } : { running: false };
}
export function draftRunStage(taskId: string, stage: string) { const run=runs.get(taskId);if(run)run.stage=stage; }
export function stopDraftRun(taskId: string): boolean {
 const run=runs.get(taskId);if(!run)return false;
 run.controller.abort(Error('已停止生成，原有草稿已保留。'));return true;
}
/** 恢复本机没有运行记录的历史任务:草稿确实还在才回 review,否则回 todo。
 *  返回的 contentId 只在草稿可复用时出现 —— 服务端拒绝 null / 空串,
 *  发过去会被判「内容编号不合法」,恢复动作就永远失败。 */
export async function interruptedDraftRestore(
 task: Pick<PlanTask,'id'|'contentId'>,
 getContent:(contentId:string)=>Promise<{id:string;taskId?:string}|null>,
):Promise<{status:Extract<TaskStatus,'review'|'todo'>;contentId?:string}>{
 const draft=task.contentId?await getContent(task.contentId):null;
 return draft&&draft.taskId===task.id?{status:'review',contentId:draft.id}:{status:'todo'};
}
/** 即使供应商忽略取消，迟到结果也不能进入后续保存流程。 */
export function draftProvider(provider: LLMProvider, signal: AbortSignal): LLMProvider {
 return { name:provider.name, complete(req) {
  const combined=req.signal?AbortSignal.any([signal,req.signal]):signal;
  combined.throwIfAborted();
  return new Promise((resolve,reject)=>{
   const aborted=()=>reject(combined.reason);
   combined.addEventListener('abort',aborted,{once:true});
   Promise.resolve().then(()=>{combined.throwIfAborted();return provider.complete({...req,signal:combined});})
    .then(value=>{combined.throwIfAborted();resolve(value);},reject).catch(reject)
    .finally(()=>combined.removeEventListener('abort',aborted));
  });
 }};
}
export async function runDraftGeneration<T>(taskId:string, parent:AbortSignal|undefined, execute:(signal:AbortSignal)=>Promise<T>):Promise<T>{
 if(runs.has(taskId))throw Error('这条任务正在生成，请等待完成或停止当前生成');
 const controller=new AbortController(),run={controller,stage:'正在读取任务与创作资料',startedAt:Date.now()};
 runs.set(taskId,run);
 const timer=setTimeout(()=>controller.abort(Error('本次生成超过 5 分钟，已停止等待；原有草稿保留，请稍后重试。')),DRAFT_TIMEOUT_MS);
 try{return await trackGeneration(()=>execute(parent?AbortSignal.any([parent,controller.signal]):controller.signal))();}
 finally{clearTimeout(timer);if(runs.get(taskId)===run)runs.delete(taskId);}
}
