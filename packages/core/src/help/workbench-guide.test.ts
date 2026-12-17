import { describe, expect, it } from 'vitest';
import { GUIDE_DISPLAY_STEPS, deriveWorkbenchGuide, guideDisplayStep, guideTask, type GuideInput } from './workbench-guide';
import { workbenchGuidePrompt } from '../prompts/workbench-guide';
import type { ProductProfile, Strategy, PlanTask, GeneratedContent, PersonalProfile, Diagnosis } from '../types';
const profile={id:'p',kind:'product',name:'产品',problem:'问题',targetUsers:'用户',scenarios:'场景'} as ProductProfile;
const strategy={id:'s',confirmedAt:1} as Strategy;
const task={id:'t',date:'2026-10-16',status:'review',channel:'xiaohongshu',topic:'第一篇',contentId:'c'} as PlanTask;
const content={id:'c',taskId:'t',variants:[{id:'v',body:'正文',title:'标题'}]} as GeneratedContent;
const base:GuideInput={line:'product',profile,diagnosis:null,strategy,tasks:[task],content,mediaCount:1};
describe('界面四步与内部九阶段同源',()=>{
 it('阶段映射到找方向 / 排计划 / 完成作品 / 发布与反馈',()=>{
  expect(guideDisplayStep('profile')).toBe(0);
  expect(guideDisplayStep('direction')).toBe(0);
  expect(guideDisplayStep('strategy')).toBe(0);
  expect(guideDisplayStep('plan')).toBe(1);
  expect(guideDisplayStep('copy')).toBe(2);
  expect(guideDisplayStep('media')).toBe(2);
  expect(guideDisplayStep('review')).toBe(2);
  expect(guideDisplayStep('publish')).toBe(3);
  expect(guideDisplayStep('published')).toBe(3);
  expect(GUIDE_DISPLAY_STEPS.map(step=>step.label)).toEqual(['找方向','排计划','完成作品','发布与反馈']);
 });
});
describe('全流程引导按实际状态推进',()=>{
 it.each([
  [{profile:null},'profile'],
  [{strategy:null},'direction'],
  [{strategy:null,diagnosis:{id:'d'}},'strategy'],
  [{strategy:{id:'s'}},'strategy'],
  [{tasks:[]},'plan'],
  [{content:null},'copy'],
  [{mediaCount:0},'media'],
  [{},'review'],
  [{tasks:[{...task,status:'ready'}]},'publish'],
  [{published:true},'published'],
 ] as const)('根据 %j 推进到 %s',(patch,stage)=>{
  expect(deriveWorkbenchGuide({...base,...patch} as GuideInput).stage).toBe(stage);
 });
 it('先询问起点，不要求新用户写命令或立即生成内容',()=>{
  const guide=deriveWorkbenchGuide({...base,profile:null,tasks:[]});
  expect(guide.question).toContain('帮谁解决');
  expect(guide.actions.every(a=>a.kind==='chat')).toBe(true);
  expect(workbenchGuidePrompt(guide)).toContain('用户已回答的信息直接沿用');
  expect(workbenchGuidePrompt(guide)).toContain('不把“好”“继续”');
 });
 it('个人路线展示推荐赛道并保留选择权',()=>{
  const guide=deriveWorkbenchGuide({...base,profile:{...profile,kind:'personal',background:'开发经历'} as unknown as PersonalProfile,strategy:null,diagnosis:{trackRecommendations:[{trackName:'编程教学'},{trackName:'生活记录'}]} as Diagnosis});
  expect(guide.stage).toBe('direction');expect(guide.actions[0]).toMatchObject({kind:'chat',label:'先试「编程教学」'});
 });
 it('个人从表达意愿开始，第一篇和素材提问不套用产品问题',()=>{
  const personal={...profile,kind:'personal',background:'独居',interests:'单人vlog'} as unknown as PersonalProfile;
  const input={...base,line:'personal' as const,profile:personal};
  expect(deriveWorkbenchGuide({...input,profile:null}).question).toContain('想记录');
  expect(deriveWorkbenchGuide({...input,strategy:null}).question).toContain('你自己');
  const first=deriveWorkbenchGuide({...input,tasks:[]});
  expect(first.question).toContain('你自己最想');expect(first.question).not.toContain('解决读者');
  expect(deriveWorkbenchGuide({...input,mediaCount:0}).question).toContain('画面呈现什么感觉');
  expect(deriveWorkbenchGuide({...input,strategy:{id:'s'} as Strategy}).question).toContain('准确表达你的想法');
 });
 it('核对方向携带具体策略版本，确认只能在核对弹层里完成',()=>{
  const guide=deriveWorkbenchGuide({...base,strategy:{id:'s2'} as Strategy});
  expect(guide.actions[0]).toEqual({kind:'review-strategy',label:'查看并确认方向',strategyId:'s2'});
  expect(guide.actions).not.toContainEqual(expect.objectContaining({kind:'confirm-strategy'}));
 });
 it('方向待确认时先在工作台核对，跳转定位与规划降为次要',()=>{
  const guide=deriveWorkbenchGuide({...base,strategy:{id:'s2',confirmedAt:0} as Strategy});
  expect(guide.stage).toBe('strategy');
  expect(guide.actions[0]).toEqual({kind:'review-strategy',label:'查看并确认方向',strategyId:'s2'});
  expect(guide.actions).not.toContainEqual(expect.objectContaining({kind:'confirm-strategy'}));
  expect(guide.actions).toContainEqual({kind:'navigate',label:'打开定位与规划查看',page:'strategy'});
  expect(guide.actions.findIndex(action=>action.kind==='navigate')).toBeGreaterThan(0);
 });
 it('安排内容先提供计划定制入口，不再让模型自行排整月计划',()=>{
  const guide=deriveWorkbenchGuide({...base,tasks:[]});
  expect(guide.stage).toBe('plan');
  expect(guide.actions[0]).toEqual({kind:'plan',label:'创建/定制计划'});
  expect(guide.actions).toContainEqual(expect.objectContaining({kind:'chat',label:'先聊第一篇'}));
  expect(guide.actions).toContainEqual({kind:'navigate',label:'查看内容日历',page:'calendar'});
  expect(guide.actions).not.toContainEqual(expect.objectContaining({kind:'chat',label:'按策略生成30天计划'}));
 });
 it('素材制作和失败不自动重试，发布进行中不重复提交',()=>{
  for(const mediaState of ['working','attention'] as const)expect(deriveWorkbenchGuide({...base,mediaState}).stage).toBe('media');
  for(const patch of [{publishing:true},{publishAttention:true}]){
   const guide=deriveWorkbenchGuide({...base,...patch});expect(guide.stage).toBe('publish');expect(guide.actions[0]).toMatchObject({kind:'navigate',page:'queue',taskId:'t',variantId:'v'});
  }
 });
 it('允许已有素材的已审核作品进入发布选择素材',()=>{
  const guide=deriveWorkbenchGuide({...base,mediaCount:0,tasks:[{...task,status:'ready'}]});
  expect(guide.actions).toContainEqual(expect.objectContaining({kind:'navigate',taskStage:'publish',taskId:'t',variantId:'v'}));
 });
 it('知乎纯文字跳过素材，有视频仍引导制作',()=>{
  const zhihu={...base,tasks:[{...task,channel:'zhihu' as const}],mediaCount:0};
  expect(deriveWorkbenchGuide(zhihu).stage).toBe('review');
  expect(deriveWorkbenchGuide({...zhihu,content:{...content,variants:[{...content.variants[0],mediaKind:'video'}]}}).stage).toBe('media');
 });
 it('缺少账号先连接，有账号才进入发布核对',()=>{
  const ready={...base,tasks:[{...task,status:'ready' as const}]};
  expect(deriveWorkbenchGuide(ready).actions[0]).toMatchObject({page:'calendar',taskId:'t',taskStage:'publish'});
  expect(deriveWorkbenchGuide({...ready,hasAccount:true}).actions[0]).toMatchObject({taskStage:'publish'});
 });
 it('不把别的任务正文当作当前作品，跳转保留选定变体',()=>{
  expect(deriveWorkbenchGuide({...base,content:{...content,taskId:'other'}}).stage).toBe('copy');
  const guide=deriveWorkbenchGuide({...base,variantId:'v2',content:{...content,variants:[...content.variants,{...content.variants[0],id:'v2'}]}});
  expect(guide.actions[0]).toMatchObject({taskId:'t',variantId:'v2'});
 });
 it('优先选定任务，否则从最早未完成任务继续，不选择跳过项',()=>{
  const tasks=[{...task,id:'later',date:'2026-10-18'},task,{...task,id:'skip',status:'skipped' as const}];
  expect(guideTask(tasks)?.id).toBe('t');expect(guideTask(tasks,'later')?.id).toBe('later');expect(guideTask(tasks,'skip')?.id).toBe('t');
 });
});

it('只有名字的档案继续问缺失信息，已有策略不被退回建档',()=>{
 const partial={...profile,problem:''};expect(deriveWorkbenchGuide({...base,profile:partial,strategy:null}).stage).toBe('profile');expect(deriveWorkbenchGuide({...base,profile:partial}).stage).toBe('review');
});

it('明确继续已有作品时不被未确认策略拉回起点',()=>{
 const guide=deriveWorkbenchGuide({...base,taskId:'t',strategy:null});
 expect(guide.stage).toBe('review');expect(guide.taskId).toBe('t');
 expect(guide.actions[0]).toMatchObject({taskId:'t',page:'review'});
});
it('不存在的任务不能绕过方向引导',()=>{
 expect(deriveWorkbenchGuide({...base,taskId:'missing',strategy:null}).stage).toBe('direction');
});
