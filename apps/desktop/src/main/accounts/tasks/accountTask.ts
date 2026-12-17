import { createHash } from 'node:crypto';
import { accountTaskContext, accountTaskGuidance, parseAccountTask, type PlanTask, type PersonalStrategy } from '@gravity/core';
import { addAsset, getActiveProfile, getActivePlanBundle, getLatestStrategy, getPlanTask, listAssets, saveSinglePlannedTask, saveProfile, saveStrategy } from '../../repo';
import { chatMemoryContext } from '../../chat/memory/chatMemory';
import { assertSessionWork } from '../../sessionWork';
import { emitToRenderer } from '../../events';

let busy = false;
/** Fixed ids make retries after partial saves safe, including API mode. */
export async function createAccountTask(raw: unknown): Promise<{taskId:string;profileId:string;reused:boolean}> {
  const input = parseAccountTask(raw);
  if (busy) throw Error('正在保存这次试做，请稍候');
  busy = true;
  const context = chatMemoryContext();
  const check = () => { assertSessionWork(); if (context !== chatMemoryContext()) throw Error('工作空间已切换，请回原空间核对，未继续创建'); };
  try {
    const profile = await getActiveProfile(); check();
    if (!profile || profile.id !== input.profileId) throw Error('工作空间已切换，请重新打开任务');
    const assets = await listAssets(); check();
    const idea=input.ideaSourceId?assets.find(a=>a.id===input.ideaSourceId&&a.profileId===profile.id&&!a.deletedAt&&['account-coach-result','account-knowledge','creative-reflection'].some(tag=>a.tags.includes(tag))):undefined;
    if(input.ideaSourceId&&!idea)throw Error('选题依据不属于当前空间，请重新选择');
    const source = input.sourceTaskId ? await getPlanTask(input.sourceTaskId) : null; check();
    if (input.sourceTaskId && (!source || (source.profileId && source.profileId !== profile.id))) throw Error('找不到当前空间的来源任务');
    if (profile.kind !== 'personal') {
      const account = source && assets.some(a=>a.taskId===source.id&&a.tags?.includes('creative-guidance')&&(()=>{try{return JSON.parse(a.body??'{}').purpose==='account';}catch{return false;}})());
      if (!account) throw Error('请在个人起号空间开始试做');
    }
    const requestKey=createHash('sha256').update(profile.id+':'+input.requestId).digest('hex').slice(0,40);
    const taskId = `trial_${requestKey}`;
    const existing = await getPlanTask(taskId); check();
    const bundle = await getActivePlanBundle(); check();
    if (existing && !bundle?.tasks.some(t=>t.id===taskId)) throw Error('这次试做已保存在另一份计划中，请先查看原计划，未重复创建');
    const marker = assets.find(a=>a.id===`trial_request_${requestKey}`);
    if (marker && marker.body !== JSON.stringify(input)) throw Error('试做内容已改变，请重新确认后创建');
    if (existing && assets.some(a=>a.id===`trial_done_${requestKey}`)) return {taskId,profileId:profile.id,reused:true};
    let initialStrategy = bundle ? null : await getLatestStrategy(profile.id); check();
    if (!bundle && initialStrategy && !initialStrategy.confirmedAt) throw Error('已有一份待确认方向，请在工作台核对并确认后再安排试做');
    // Save the exact confirmed request before writes so a failed response cannot be retried with different data.
    if (!marker) { await addAsset({id:`trial_request_${requestKey}`,profileId:profile.id,kind:'real',type:'text',title:'已确认的单篇试做条件',body:JSON.stringify(input),tags:['account-task-request'],createdAt:Date.now()}); check(); }
    if (profile.kind === 'personal' && (!profile.background?.trim() || profile.setupStatus === 'pending')) {
      const {setupStatus:_,...saved} = profile;
      await saveProfile({...saved,background:profile.background?.trim()||input.experience,resources:profile.resources?.trim()||input.resources,updatedAt:Date.now()}); check();
    }
    let plan = bundle?.plan;
    if (!plan) {
      let strategy = initialStrategy;
      if (!strategy) {
        if (profile.kind !== 'personal') throw Error('请先确认当前空间的策略');
        // The form explicitly confirms this limited trial. It is not an AI diagnosis or a growth forecast.
        strategy = {kind:'personal',id:`trial_strategy_${requestKey}`,profileId:profile.id,trackName:'单篇试做方向（待验证）',persona:input.experience,differentiation:'以自己的真实材料分享具体过程，差异点待反馈验证',benchmarks:[],contentPillars:[input.topic],channelPriority:[input.platform],goals30d:[],cadence:[],confirmedAt:Date.now(),createdAt:Date.now()} satisfies PersonalStrategy;
        await saveStrategy(strategy); check();
      }
      plan = {id:`trial_plan_${requestKey}`,profileId:profile.id,strategyId:strategy.id,startDate:input.date,days:1,rationale:'用户确认的单篇试做，不预设整月更新频率',createdAt:Date.now()};
    }
    const kind = input.platform === 'douyin' ? 'video' : 'image';
    const task:PlanTask = {id:taskId,profileId:profile.id,planId:plan.id,date:input.date,channel:input.platform,format:kind==='video'?'video_script':'note',topic:input.topic,
      angle:input.experiment==='opening'?'只调整开头，保留其他表达':input.experiment==='answer'?'回应记录中的一个具体问题':'用自己的材料展示一个真实步骤',goal:'完成一条可核对的内容，观察表达与制作负担；效果待验证',status:'todo'};
    if (!existing) { await saveSinglePlannedTask(plan,task); check(); }
    const now = Date.now();
    const records = [
      {id:`trial_context_${requestKey}`,title:'这条试做的依据与时间',body:JSON.stringify(accountTaskContext(input)),tags:['account-task-context',kind]},
      {id:`trial_guidance_${requestKey}`,title:'用户确认的试做方向',body:JSON.stringify(accountTaskGuidance(input)),tags:['creative-guidance',kind]},
      ...(idea?[{id:`trial_idea_${requestKey}`,title:'这条作品采用的选题依据',body:JSON.stringify({sourceId:idea.id,title:idea.title,topic:input.topic,body:idea.body}),tags:['account-task-inspiration',kind]}]:[]),
      ...(input.sourceTaskId||input.observation?[{id:`trial_reflection_${requestKey}`,title:'用户带入的观察与经验（未核验）',body:`${input.sourceTaskId?'来源任务：'+input.sourceTaskId+'\n':''}${input.observation||'暂无反馈数据，继续小范围试做。'}\n下一条只验证：${task.angle}`,tags:['creative-reflection',kind]}]:[]),
      {id:`trial_done_${requestKey}`,title:'单篇试做已安排',body:taskId,tags:['account-task-created']},
    ];
    for (const record of records) { check(); await addAsset({...record,taskId,profileId:profile.id,kind:'real',type:'text',createdAt:now}); check(); }
    emitToRenderer('plan:event',{type:'changed'});
    emitToRenderer('chat:event',{type:'state-changed'});
    return {taskId,profileId:profile.id,reused:!!existing};
  } finally { busy = false; }
}
