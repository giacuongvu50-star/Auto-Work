import { parseGrowthDiagnosis, type GrowthDiagnosis, type GrowthPerformance } from './growth-diagnosis';
import type { Asset, Channel, ContentFormat, MetricEntry, PlanTask, PublishOverviewItem } from '../../types';

export const GROWTH_POLICY = { minimumViews: 1000, multiplier: 2, minimumPeers: 3, freshnessDays: 7, minimumAgeHours: 24, maximumAgeDays: 90 } as const;
const DAY = 86_400_000;
export interface GrowthObservation { recordId: string; title: string; url: string; views: number; capturedAt: number; ageHours: number }
export interface GrowthSignal extends GrowthObservation {
  accountId: string; channel: Channel; format?: ContentFormat; publishedAt: number;
  kind: 'relative' | 'early'; baseline?: { median: number; peers: GrowthObservation[] };
}
export interface GrowthEvidence { id: string; kind: 'metrics' | 'comment' | 'content' | 'topic' | 'followup'; contentRole?: 'published-copy'|'task-intent'|'peer-copy'; title: string; text: string; url?: string; capturedAt: number }
export interface GrowthHypothesis { id: string; title: string; explanation: string; alternative: string; evidenceIds: string[] }
export interface GrowthIdea { id: string; hypothesisId: string; topic: string; audience: string; hook: string; outline: string[]; keep: string; change: string }
export interface GrowthInsight {
  id: string; profileId: string; recordId: string; createdAt: number; inputKey: string; signal: GrowthSignal;
  analysisVersion?: number; diagnosis?: GrowthDiagnosis; performance?: GrowthPerformance;
  sources: GrowthEvidence[]; notices: string[]; summary: string; hypotheses: GrowthHypothesis[]; ideas: GrowthIdea[];
}
export interface GrowthExperiment {
  id: string; profileId: string; insightId: string; ideaId: string; hypothesisId: string; taskId: string; sourceRecordId: string;
  createdAt: number; topic: string; date: string; format: ContentFormat; keep: string; change: string; benchmark: GrowthSignal;
  measurement?: {metric: 'views'; windowHours: number; traffic: 'unknown'; sourceIds: string[]; nextCheck: string};
}
export interface GrowthFollowup {
  experiment: GrowthExperiment; status: 'unpublished' | 'waiting' | 'comparable' | 'unavailable';
  message: string; observation?: GrowthObservation; reached?: boolean;
}
export interface GrowthLearningState {
  profileId: string; enabled: boolean; running: boolean; message: string; checkedAt?: number; error?: string;
  insights: GrowthInsight[]; followups: GrowthFollowup[];
}
export interface GrowthAdoption { profileId: string; insightId: string; ideaId: string; topic: string; date: string; format: ContentFormat }

function median(values: number[]) { const sorted = [...values].sort((a,b) => a-b); const i = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[i] : (sorted[i-1]+sorted[i])/2; }
export function growthAgeBucket(hours: number) { return hours < 24 ? -1 : hours < 72 ? 0 : hours < 168 ? 1 : hours < 336 ? 2 : hours < 720 ? 3 : hours <= 2160 ? 4 : -1; }
/** 仅当前快照的精确值；不把沿用值、约数、未来时间或跨记录指标当作当前证据。 */
export function growthObservation(item: PublishOverviewItem, metric = item.latestMetric, now = Date.now(), requireFresh = true, allowEarly = false): GrowthObservation | null {
  if (!metric || metric.publishRecordId !== item.record.id || metric.profileId && (item.record.profileId || item.task?.profileId) && metric.profileId !== (item.record.profileId || item.task?.profileId)
    || metric.retainedMetrics?.views || metric.collection?.metrics.views && metric.collection.metrics.views.precision !== 'exact'
    || !Number.isFinite(metric.capturedAt) || metric.capturedAt > now || metric.capturedAt < item.record.publishedAt
    || requireFresh && now-metric.capturedAt > GROWTH_POLICY.freshnessDays*DAY) return null;
  const views = metric.collection?.metrics.views ? metric.collection.metrics.views.value : metric.views;
  if (typeof views !== 'number' || !Number.isFinite(views) || views < 0) return null;
  const ageHours = (metric.capturedAt-item.record.publishedAt)/3_600_000;
  if (growthAgeBucket(ageHours) < 0 && !(allowEarly && ageHours >= 0 && ageHours < 24)) return null;
  return {recordId:item.record.id,title:item.task?.topic || item.record.title || '未命名作品',url:item.record.url,views,capturedAt:metric.capturedAt,ageHours};
}
export function scopedGrowthWorks(items: PublishOverviewItem[], profileId: string): PublishOverviewItem[] {
  const owned=items.filter(i => (i.record.profileId===profileId || !i.record.profileId && i.task?.profileId===profileId) && (!i.task?.profileId || i.task.profileId===profileId));
  const replaced=new Set(owned.map(i=>i.record.replacesRecordId).filter(Boolean)), seen=new Set<string>();
  return owned.filter(i=>!i.record.deletedAt && !replaced.has(i.record.id) && !!i.record.accountId).sort((a,b)=>(b.latestMetric?.capturedAt??0)-(a.latestMetric?.capturedAt??0)).filter(i=>{
    let url:URL;try{url=new URL(i.record.url);if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return false;}catch{return false;}
    const key=[i.record.accountId,i.record.channel,i.record.platformNoteId || url.origin+url.pathname.replace(/\/$/,'')].join(':');
    if(seen.has(key))return false;seen.add(key);return true;
  });
}
export function detectGrowthSignals(items: PublishOverviewItem[], profileId: string, now = Date.now()): GrowthSignal[] {
  const rows=scopedGrowthWorks(items,profileId).map(item=>({item,observation:growthObservation(item,undefined,now)})).filter((r):r is {item:PublishOverviewItem;observation:GrowthObservation}=>!!r.observation);
  return rows.flatMap(({item,observation}):GrowthSignal[]=>{
    if(observation.views<GROWTH_POLICY.minimumViews)return [];
    const peers=item.task?.format ? rows.filter(r=>r.item.record.id!==item.record.id && r.item.record.accountId===item.record.accountId && r.item.record.channel===item.record.channel && r.item.task?.format===item.task?.format && growthAgeBucket(r.observation.ageHours)===growthAgeBucket(observation.ageHours) && Math.abs(r.observation.ageHours-observation.ageHours)<=Math.max(12,observation.ageHours*.25)).map(r=>r.observation).slice(0,20):[];
    const baseline=peers.length>=GROWTH_POLICY.minimumPeers?{median:median(peers.map(p=>p.views)),peers}:undefined;
    if(baseline && observation.views < Math.max(1,baseline.median)*GROWTH_POLICY.multiplier)return [];
    return [{...observation,accountId:item.record.accountId!,channel:item.record.channel,format:item.task?.format,publishedAt:item.record.publishedAt,kind:baseline?'relative':'early',baseline}];
  }).sort((a,b)=>Number(b.kind==='relative')-Number(a.kind==='relative')||b.views-a.views);
}

export function assessGrowthExperiment(experiment: GrowthExperiment, items: PublishOverviewItem[], histories: Record<string,MetricEntry[]>, task?: PlanTask, now=Date.now()):GrowthFollowup {
  const works=scopedGrowthWorks(items,experiment.profileId).filter(i=>i.record.taskId===experiment.taskId);
  const base={experiment};
  if(!works.length)return {...base,status:task?'unpublished':'unavailable',message:task?'下一条尚未发布，发布并读取数据后再比较。':'任务或有效发布记录已移除，保留试验依据。'};
  const same=works.filter(i=>i.record.accountId===experiment.benchmark.accountId && i.record.channel===experiment.benchmark.channel && !!experiment.benchmark.format && i.task?.format===experiment.benchmark.format);
  if(!same.length)return {...base,status:'unavailable',message:'新作品的账号或内容形式不同，本次不做流量对比。'};
  const tolerance=Math.max(12,experiment.benchmark.ageHours*.25);
  const observations=same.flatMap(item=>(histories[item.record.id]??(item.latestMetric?[item.latestMetric]:[])).map(m=>growthObservation(item,m,now,false)).filter((x):x is GrowthObservation=>!!x && Math.abs(x.ageHours-experiment.benchmark.ageHours)<=tolerance));
  const observation=observations.sort((a,b)=>Math.abs(a.ageHours-experiment.benchmark.ageHours)-Math.abs(b.ageHours-experiment.benchmark.ageHours))[0];
  if(!observation)return {...base,status:'waiting',message:`等待发布约 ${Math.round(experiment.benchmark.ageHours)} 小时附近的精确播放／阅读数据；缺失或观察时间不同不能判为失败。`};
  const reached=observation.views>=experiment.benchmark.views;
  return {...base,status:'comparable',observation,reached,message:reached?'相近发布时长下，已达到原作品的观察水平；仍需更多作品验证。':'相近发布时长下，尚未达到原作品的观察水平，可检查这次变化。'};
}
export function summarizeGrowthFollowups(rows:GrowthFollowup[]):string {
  const comparable=rows.filter(r=>r.status==='comparable');
  if(comparable.length<2)return '目前不足两条可比较的延伸作品，继续观察，不据此确定流量原因。';
  const reached=comparable.filter(r=>r.reached).length;
  return `${comparable.length} 条可比较作品中，${reached} 条达到原观察水平。${reached>=2?'可继续小范围验证这个方向。':'建议调整这次变化，再做小范围验证。'}这只是表现对照，尚不能证明因果。`;
}

const text=(v:unknown,max:number)=>typeof v==='string'?v.trim().slice(0,max):'';
export function parseGrowthAnalysis(raw:unknown,sources:GrowthEvidence[],requireDiagnosis=false):Pick<GrowthInsight,'summary'|'hypotheses'|'ideas'|'diagnosis'> {
  const value=raw as Partial<GrowthInsight>;
  if(!value || !text(value.summary,1800) || !Array.isArray(value.hypotheses) || !Array.isArray(value.ideas))throw Error('复盘没有返回完整内容，请重试');
  const hypotheses=value.hypotheses.slice(0,3).map((h,i)=>{
    const refs=Array.isArray(h?.evidenceIds)?[...new Set(h.evidenceIds)]:[];
    if(!h || !text(h.title,120) || !text(h.explanation,1200) || !text(h.alternative,600) || !refs.length || refs.some(id=>!sources.some(s=>s.id===id)))throw Error('原因假设缺少有效证据或其他解释');
    return {id:`hypothesis_${i+1}`,title:text(h.title,120),explanation:text(h.explanation,1200),alternative:text(h.alternative,600),evidenceIds:refs.slice(0,8)};
  });
  const ideas=value.ideas.slice(0,3).map((idea,i)=>{
    if(!idea || !hypotheses.some(h=>h.id===idea.hypothesisId) || !text(idea.topic,200) || !text(idea.audience,500) || !text(idea.hook,500) || !text(idea.keep,600) || !text(idea.change,600) || !Array.isArray(idea.outline) || !idea.outline.length)throw Error('延伸选题必须关联假设，并说明保留和改变的内容');
    const outline=idea.outline.map(s=>text(s,500)).filter(Boolean).slice(0,4);if(!outline.length)throw Error('延伸选题缺少可执行结构');
    return {id:`idea_${i+1}`,hypothesisId:idea.hypothesisId,topic:text(idea.topic,200),audience:text(idea.audience,500),hook:text(idea.hook,500),outline,keep:text(idea.keep,600),change:text(idea.change,600)};
  });
  if(!hypotheses.length || ideas.length<2)throw Error('需要至少一个原因假设和两个可选的延伸选题');
  const diagnosis=value.diagnosis||requireDiagnosis?parseGrowthDiagnosis(value.diagnosis,sources,hypotheses.map(h=>h.id)):undefined;
  if(diagnosis?.verdict==='leading_clue' && diagnosis.evidence.some(e=>!hypotheses.find(h=>h.id===diagnosis.primaryHypothesisId)?.evidenceIds.includes(e.sourceId)))throw Error('首要解释与直接依据的引用不一致');
  return {summary:text(value.summary,1800),hypotheses,ideas,...(diagnosis?{diagnosis}:{})};
}
export function readGrowthAssets<T extends {id:string;profileId:string}>(assets:Asset[],profileId:string,tag:string):T[] {
  return assets.filter(a=>a.profileId===profileId&&!a.deletedAt&&a.tags.includes(tag)).sort((a,b)=>b.createdAt-a.createdAt).flatMap(a=>{try{const v=JSON.parse(a.body??'');return v?.id===a.id&&v.profileId===profileId?[v as T]:[];}catch{return [];}});
}
/** 用户确认的试验约束；后续生产明确知道哪些沿用、哪些变化，不能把假设写成成绩。 */
export function growthExperimentContext(assets:Asset[],profileId:string,taskId:string):string {
  const experiment=readGrowthAssets<GrowthExperiment>(assets,profileId,'growth-experiment').find(e=>e.taskId===taskId);
  return experiment?`本任务是用户确认的延伸试验，来源作品 ${experiment.sourceRecordId}，复盘 ${experiment.insightId}。保留：${experiment.keep}。这次只改：${experiment.change}。回看约定：${experiment.measurement ? JSON.stringify(experiment.measurement) : '沿用原作品观察时长与播放/阅读口径'}。流量来源未核实，不能称为自然增长；缺数或窗口未到不能判失败。原作品在发布约${Math.round(experiment.benchmark.ageHours)}小时的播放／阅读为${experiment.benchmark.views}；这不是已证明可复现的效果，不得作为宣传成绩。` : '';
}
