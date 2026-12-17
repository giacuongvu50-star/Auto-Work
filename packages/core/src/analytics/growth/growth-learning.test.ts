import { describe, expect, it } from 'vitest';
import { assessGrowthExperiment, detectGrowthSignals, growthObservation, parseGrowthAnalysis, scopedGrowthWorks, summarizeGrowthFollowups, type GrowthExperiment } from './growth-learning';
import type { PublishOverviewItem } from '../../types';
const now = Date.parse('2026-10-28T10:00:00Z'), hour = 3_600_000;
function work(id:string,views=1000,age=48):PublishOverviewItem { return {record:{id,profileId:'p',taskId:`task_${id}`,accountId:'a',channel:'douyin',url:`https://www.douyin.com/video/${id}`,publishedAt:now-age*hour},task:{id:`task_${id}`,profileId:'p',planId:'plan',date:'2026-10-26',channel:'douyin',format:'video_script',topic:id,goal:'记录',status:'published'},latestMetric:{id:`m_${id}`,profileId:'p',publishRecordId:id,capturedAt:now,views}}; }
describe('作品起量判断',()=>{
  it('使用同账号同形式、相近时长的中位数，不与新发布作品或其他账号混算',()=>{
    const rows=[work('source',2400),work('a',900),work('b',1000),work('c',1100),work('new',1,25),work('old',1,60*24)];
    rows.push({...work('foreign',1),record:{...work('foreign').record,accountId:'b'}});
    const signal=detectGrowthSignals(rows,'p',now).find(x=>x.recordId==='source')!;
    expect(signal.kind).toBe('relative');expect(signal.baseline?.median).toBe(1000);expect(signal.baseline?.peers).toHaveLength(3);
    expect(detectGrowthSignals(rows,'p',now).some(x=>x.recordId==='c')).toBe(false);
  });
  it('对照不足只给观察候选，低于门槛不分析',()=>{expect(detectGrowthSignals([work('s')],'p',now)[0].kind).toBe('early');expect(detectGrowthSignals([work('s',999)],'p',now)).toEqual([]);});
  it('拒绝沿用、近似、缺失、过期、未来、跨记录与跨空间指标',()=>{
    const item=work('s');
    const metrics=[{...item.latestMetric!,retainedMetrics:{views:{capturedAt:now,source:'manual',precision:'exact'}}},{...item.latestMetric!,collection:{metrics:{views:{precision:'approximate',value:1000}}}},{...item.latestMetric!,collection:{metrics:{views:{precision:'exact',value:null}}}},{...item.latestMetric!,capturedAt:now-8*24*hour},{...item.latestMetric!,capturedAt:now+1},{...item.latestMetric!,publishRecordId:'x'},{...item.latestMetric!,profileId:'q'}];
    for(const metric of metrics)expect(growthObservation(item,metric as any,now)).toBeNull();
    expect(growthObservation(work('too-new',1000,23),undefined,now)).toBeNull();
  });
  it('不分析被替换、删除、未知账号和外空间作品，并按平台作品去重',()=>{
    const source=work('s');const duplicate={...source,record:{...source.record,id:'dup'}};
    expect(scopedGrowthWorks([source,duplicate, {...work('deleted'),record:{...work('deleted').record,deletedAt:now}}, {...work('foreign'),record:{...work('foreign').record,profileId:'q'}}, {...work('unknown'),record:{...work('unknown').record,accountId:null}}],'p')).toHaveLength(1);
    expect(scopedGrowthWorks([source,{...work('replacement'),record:{...work('replacement').record,replacesRecordId:'s'}}],'p').map(w=>w.record.id)).toEqual(['replacement']);
  });
});
describe('延伸方向的验证',()=>{
  const benchmark=detectGrowthSignals([work('source',2000)],'p',now)[0];
  const experiment:GrowthExperiment={id:'e',profileId:'p',insightId:'i',ideaId:'idea_1',hypothesisId:'hypothesis_1',taskId:'task_next',sourceRecordId:'source',createdAt:now,topic:'下一条',date:'2026-10-28',format:'video_script',keep:'题材',change:'开头',benchmark};
  it('使用相近时长的历史快照而不是当前更高的累计数',()=>{
    const item=work('next',9000,120),metric={...item.latestMetric!,capturedAt:item.record.publishedAt+48*hour,views:1800};
    const result=assessGrowthExperiment(experiment,[item],{next:[item.latestMetric!,metric]},item.task!,now);
    expect(result.status).toBe('comparable');expect(result.reached).toBe(false);expect(result.observation?.views).toBe(1800);
  });
  it('未发布、删任务、缺少同龄数据和换账号均不能判为失败',()=>{
    const item=work('next',4000,120);
    expect(assessGrowthExperiment(experiment,[],{},item.task!,now).status).toBe('unpublished');
    expect(assessGrowthExperiment(experiment,[],{},undefined,now).status).toBe('unavailable');
    const waiting=assessGrowthExperiment(experiment,[item],{},item.task!,now);expect(waiting.status).toBe('waiting');expect(waiting.reached).toBeUndefined();
    item.record.accountId='other';expect(assessGrowthExperiment(experiment,[item],{},item.task!,now).status).toBe('unavailable');
  });
  it('一条成功不直接固化方向',()=>{
    const item=work('next',2400),result=assessGrowthExperiment(experiment,[item],{},item.task!,now);
    expect(summarizeGrowthFollowups([result])).toContain('不足两条');expect(summarizeGrowthFollowups([result,{...result,experiment:{...experiment,id:'e2'}}])).toContain('不能证明因果');
  });
});
it('模型必须给证据引用、备选解释和可执行的单变量延伸，不能引用不存在的证据',()=>{
  const sources:any=[{id:'metrics'}], idea={hypothesisId:'hypothesis_1',topic:'晚饭',audience:'新人',hook:'回家后',outline:['过程'],keep:'预算',change:'食材'};
  const raw={summary:'值得验证',hypotheses:[{title:'需求',explanation:'可能',alternative:'也可能发布时间',evidenceIds:['metrics']}],ideas:[idea,{...idea,topic:'早餐'}]};
  expect(parseGrowthAnalysis(raw,sources).ideas).toHaveLength(2);
  expect(()=>parseGrowthAnalysis({...raw,hypotheses:[{...raw.hypotheses[0],evidenceIds:['fake']}]},sources)).toThrow('证据');
  expect(()=>parseGrowthAnalysis({...raw,ideas:[idea]},sources)).toThrow('两个');
});
