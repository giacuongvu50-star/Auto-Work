import { growthObservation, scopedGrowthWorks, type GrowthEvidence, type GrowthSignal } from './growth-learning';
import type { MetricEntry, PublishOverviewItem } from '../../types';

export const GROWTH_ANALYSIS_VERSION = 2;
export const GROWTH_CAUSES = {
  demand: '选题与需求', opening: '标题与开头', usefulness: '内容实用性',
  sharing: '讨论与传播', trend: '热点与时机', distribution: '平台推荐与观看表现',
} as const;
export type GrowthCause = keyof typeof GROWTH_CAUSES;
export interface GrowthDiagnosis {
  verdict: 'leading_clue' | 'insufficient';
  headline: string;
  primaryHypothesisId: string | null;
  mechanism: string;
  evidence: { sourceId: string; quote: string; meaning: string }[];
  checks: { cause: GrowthCause; status: 'clue' | 'unsupported' | 'unknown'; finding: string; evidenceIds: string[]; needed: string }[];
  nextCheck: string;
}
export interface GrowthPerformance {
  views: number; baselineViews?: number; multiple?: number; peerCount: number;
  rates: { key: 'likes'|'comments'|'favorites'|'shares'; label: string; count: number; rate: number; baselineRate?: number; peerCount: number }[];
  interval?: { from: number; to: number; previousViews: number; addedViews: number; hours: number };
}
const median = (values:number[]) => {const a=[...values].sort((x,y)=>x-y),m=Math.floor(a.length/2);return a.length%2?a[m]:(a[m-1]+a[m])/2;};
const percent = (value:number) => `${(value*100).toFixed(2)}%`;
function exact(metric:MetricEntry,key:'likes'|'comments'|'favorites'|'shares') {
  if(key==='shares' && metric.collection)return; // Current collectors do not expose a share-count sample.
  const sample=key==='shares'?undefined:metric.collection?.metrics[key];
  if(metric.retainedMetrics?.[key] || sample && sample.precision!=='exact')return;
  const value=sample?sample.value:metric[key];
  return typeof value==='number'&&Number.isFinite(value)&&value>=0?value:undefined;
}
/** Rates use each work's own denominator at the same snapshot, never a retained/approximate numerator. */
export function growthPerformance(signal:GrowthSignal,items:PublishOverviewItem[],history:MetricEntry[],profileId:string,now=Date.now()):GrowthPerformance {
  const works=scopedGrowthWorks(items,profileId),item=works.find(w=>w.record.id===signal.recordId);
  const performance:GrowthPerformance={views:signal.views,baselineViews:signal.baseline?.median,multiple:signal.baseline?.median?signal.views/signal.baseline.median:undefined,peerCount:signal.baseline?.peers.length??0,rates:[]};
  if(!item)return performance;
  const metric=[...history,...(item.latestMetric?[item.latestMetric]:[])].find(m=>m.capturedAt===signal.capturedAt && growthObservation(item,m,now,false)?.views===signal.views);
  if(metric && signal.views>0) {
    const labels={likes:'点赞率',comments:'评论率',favorites:'收藏率',shares:'分享率'} as const;
    for(const key of Object.keys(labels) as (keyof typeof labels)[]) {
      const count=exact(metric,key);if(count===undefined)continue;
      const rates=(signal.baseline?.peers??[]).flatMap(peer=>{
        const work=works.find(w=>w.record.id===peer.recordId && w.record.accountId===signal.accountId && w.record.channel===signal.channel && w.task?.format===signal.format);
        const snapshot=work?.latestMetric,observation=work&&growthObservation(work,snapshot,now,false);
        if(!snapshot||!observation||snapshot.capturedAt!==peer.capturedAt||observation.views!==peer.views||peer.views<=0)return [];
        const value=exact(snapshot,key);return value===undefined?[]:[value/peer.views];
      });
      performance.rates.push({key,label:labels[key],count,rate:count/signal.views,baselineRate:rates.length>=3?median(rates):undefined,peerCount:rates.length});
    }
  }
  const previous=history.map(m=>growthObservation(item,m,now,false,true)).filter((x):x is NonNullable<typeof x>=>!!x&&x.capturedAt<signal.capturedAt).sort((a,b)=>b.capturedAt-a.capturedAt)[0];
  if(previous && previous.views<=signal.views)performance.interval={from:previous.capturedAt,to:signal.capturedAt,previousViews:previous.views,addedViews:signal.views-previous.views,hours:(signal.capturedAt-previous.capturedAt)/3_600_000};
  return performance;
}
export function growthPerformanceEvidence(performance:GrowthPerformance,signal:GrowthSignal):GrowthEvidence[] {
  const output:GrowthEvidence[]=[];
  for(const row of performance.rates)output.push({id:`rate_${row.key}`,kind:'metrics',title:row.label,text:`这条作品：${row.count} 次${row.label.slice(0,-1)} / ${performance.views} 次播放或阅读，${row.label} ${percent(row.rate)}。${row.baselineRate===undefined?`只有 ${row.peerCount} 条可比作品有精确指标，不能判断该比例是否高于平时。`:`同账号、同形式、相近发布时长的 ${row.peerCount} 条对照，${row.label}中位数 ${percent(row.baselineRate)}。`}观察窗口：发布约${Math.round(signal.ageHours)}小时；流量来源未知，不能称为自然增长。分母固定为本作品同次快照的播放或阅读，不能替换为触达或粉丝。 这是每次播放或阅读对应的互动次数，不是独立用户占比；仅反映同时出现的表现，不能证明互动导致推荐。`,capturedAt:signal.capturedAt,url:signal.url});
  if(performance.interval){const p=performance.interval;output.push({id:'view_interval',kind:'metrics',title:'两次快照之间的实际增量',text:`从 ${new Date(p.from).toISOString()} 到 ${new Date(p.to).toISOString()}，间隔 ${p.hours.toFixed(1)} 小时，累计播放或阅读由 ${p.previousViews} 变为 ${performance.views}，新增 ${p.addedViews}。只有一个观察区间，不能判断增长是否加速，也不能确定增长发生在哪一刻。`,capturedAt:p.to,url:signal.url});}
  return output;
}
/** Exact excerpts prevent the visible evidence from drifting into invented comments or numbers. */
export function parseGrowthDiagnosis(raw:unknown,sources:GrowthEvidence[],hypothesisIds:string[]):GrowthDiagnosis {
  const d=raw as GrowthDiagnosis;
  const validText=(v:unknown,max:number)=>typeof v==='string'&&!!v.trim()&&v.length<=max;
  if(!d||!['leading_clue','insufficient'].includes(d.verdict)||!validText(d.headline,160)||!validText(d.mechanism,700)||!validText(d.nextCheck,400))throw Error('复盘需要直接结论、解释过程和下一步核验');
  if(d.verdict==='leading_clue'?!hypothesisIds.includes(d.primaryHypothesisId??''):d.primaryHypothesisId!==null)throw Error('首要原因与证据不足状态不一致');
  if(!Array.isArray(d.evidence)||d.evidence.length<1||d.evidence.length>4)throw Error('请提供1至4条可核对的直接依据');
  for(const evidence of d.evidence){const source=sources.find(s=>s.id===evidence?.sourceId);if(!source||!validText(evidence.quote,500)||!source.text.includes(evidence.quote)||!validText(evidence.meaning,300))throw Error('直接依据必须逐字来自原始资料');}
  if(d.verdict==='leading_clue' && !d.evidence.some(e=>sources.some(s=>s.id===e.sourceId&&(s.kind==='comment'||s.kind==='topic'||s.kind==='content'&&s.contentRole==='published-copy'))))throw Error('仅凭播放量、互动数或选题意图不能归因于某种内容');
  if(!Array.isArray(d.checks)||d.checks.length!==Object.keys(GROWTH_CAUSES).length||new Set(d.checks.map(c=>c.cause)).size!==d.checks.length)throw Error('需逐项检查六类流量原因');
  for(const check of d.checks){
    if(!Object.hasOwn(GROWTH_CAUSES,check.cause)||!['clue','unsupported','unknown'].includes(check.status)||!validText(check.finding,300)||!Array.isArray(check.evidenceIds)||check.evidenceIds.some(id=>!sources.some(s=>s.id===id)))throw Error('原因检查缺少有效结论或证据');
    if(check.status==='unknown'?!validText(check.needed,300):!check.evidenceIds.length)throw Error('有判断需引用证据，未知项需说明缺少什么');
    if(check.cause==='distribution'&&check.status!=='unknown')throw Error('尚未接入流量来源和观看数据，不能断言推荐或完播原因');
    if(check.cause==='trend'&&check.status==='clue'&&!check.evidenceIds.some(id=>sources.some(s=>s.id===id&&s.kind==='topic')))throw Error('热点判断必须有相关话题来源');
  }
  return {verdict:d.verdict,headline:d.headline.trim(),primaryHypothesisId:d.primaryHypothesisId,mechanism:d.mechanism.trim(),evidence:d.evidence.map(e=>({...e})),checks:d.checks.map(c=>({...c,evidenceIds:[...c.evidenceIds],needed:typeof c.needed==='string'?c.needed:''})),nextCheck:d.nextCheck.trim()};
}
