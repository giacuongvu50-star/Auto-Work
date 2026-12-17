import { expect, it } from 'vitest';
import { GROWTH_CAUSES, growthPerformance, growthPerformanceEvidence, parseGrowthDiagnosis } from './growth-diagnosis';
import { detectGrowthSignals } from './growth-learning';
import type { PublishOverviewItem } from '../../types';
const now=Date.parse('2026-10-28T12:00:00Z'),hour=3600000;
function work(id:string,views:number,favorites:number):PublishOverviewItem {return {record:{id,taskId:id,profileId:'p',accountId:'a',channel:'douyin',url:`https://www.douyin.com/video/${id}`,publishedAt:now-48*hour},task:{id,profileId:'p',planId:'plan',topic:id,format:'video_script',channel:'douyin',date:'2026-10-26',goal:'记录',status:'published'},latestMetric:{id:`m_${id}`,publishRecordId:id,profileId:'p',capturedAt:now,views,favorites}};}
it('播放更多不能当成内容回应更强：比较每条自己的收藏率后再取中位数',()=>{
  const rows=[work('source',10000,100),work('a',1000,10),work('b',2000,20),work('c',3000,30)];
  const signal=detectGrowthSignals(rows,'p',now)[0],performance=growthPerformance(signal,rows,[],'p',now);
  expect(performance.multiple).toBe(5);expect(performance.rates[0]).toMatchObject({rate:.01,baselineRate:.01,peerCount:3});
  expect(growthPerformanceEvidence(performance,signal)[0].text).toContain('1.00%');
});
it('近似、沿用、空值不进入互动率，对照缺失不补成零',()=>{
  const rows=[work('source',10000,100),work('a',1000,10),work('b',2000,20),work('c',3000,30)];
  rows[1].latestMetric!.retainedMetrics={favorites:{capturedAt:now-hour,source:'manual',precision:'exact'}};
  rows[2].latestMetric!.collection={metrics:{favorites:{value:20,precision:'approximate'}}} as any;
  const signal=detectGrowthSignals(rows,'p',now)[0];
  expect(growthPerformance(signal,rows,[],'p',now).rates[0]).toMatchObject({baselineRate:undefined,peerCount:1});
  rows[0].latestMetric!.collection={metrics:{favorites:{value:null,precision:'missing'}}} as any;
  expect(growthPerformance(signal,rows,[],'p',now).rates).toEqual([]);
});
it('两次快照才有增量，支持发布初期快照，倒退与跨空间数据不能伪造增长',()=>{
  const row=work('s',10000,100),signal=detectGrowthSignals([row],'p',now)[0];
  const previous={...row.latestMetric!,id:'early',capturedAt:now-40*hour,views:2000};
  expect(growthPerformance(signal,[row],[previous],'p',now).interval).toMatchObject({addedViews:8000,hours:40});
  expect(growthPerformance(signal,[row],[{...previous,profileId:'q'}],'p',now).interval).toBeUndefined();
  expect(growthPerformance(signal,[row],[{...previous,views:12000}],'p',now).interval).toBeUndefined();
});
const sources:any=[{id:'metrics',kind:'metrics',text:'收藏率 2.00%，对照中位数 0.50%。'},{id:'comment',kind:'comment',text:'能分享备菜的顺序吗？'}];
const diagnosis={verdict:'leading_clue',headline:'可照着做的备菜顺序，值得优先延续',primaryHypothesisId:'hypothesis_1',mechanism:'读者追问具体顺序，结合收藏比例可将实操需求作为线索，尚不能证明平台因它增加分发。',evidence:[{sourceId:'metrics',quote:'收藏率 2.00%',meaning:'收藏相对播放的比例更高'},{sourceId:'comment',quote:'能分享备菜的顺序吗？',meaning:'这位读者想知道具体做法'}],checks:Object.keys(GROWTH_CAUSES).map(cause=>({cause,status:'unknown',finding:'资料不足',evidenceIds:[],needed:'缺少对应指标'})),nextCheck:'下次仍保留步骤，发布48小时后比较收藏率'};
it('直接依据必须逐字可核对，不能把模型改写的评论当成原话',()=>{
  expect(parseGrowthDiagnosis(diagnosis,sources,['hypothesis_1']).headline).toContain('备菜');
  expect(()=>parseGrowthDiagnosis({...diagnosis,evidence:[{...diagnosis.evidence[1],quote:'大家都想知道步骤'}]},sources,['hypothesis_1'])).toThrow('逐字');
});
it('纯指标不能直接归因内容；推荐与完播不凭空判断，热点需要来源',()=>{
  expect(()=>parseGrowthDiagnosis({...diagnosis,evidence:[diagnosis.evidence[0]]},sources,['hypothesis_1'])).toThrow('仅凭');
  for(const cause of ['distribution','trend'])expect(()=>parseGrowthDiagnosis({...diagnosis,checks:diagnosis.checks.map(c=>c.cause===cause?{...c,status:'clue',evidenceIds:['metrics']}:c)},sources,['hypothesis_1'])).toThrow();
});
it('资料不足可以直接说明不能判断，但必须给具体缺口和下一步',()=>{
  const insufficient={...diagnosis,verdict:'insufficient',primaryHypothesisId:null,evidence:[diagnosis.evidence[0]]};
  expect(parseGrowthDiagnosis(insufficient,sources,['hypothesis_1']).verdict).toBe('insufficient');
  expect(()=>parseGrowthDiagnosis({...insufficient,checks:insufficient.checks.map(c=>({...c,needed:''}))},sources,['hypothesis_1'])).toThrow('缺少');
});
