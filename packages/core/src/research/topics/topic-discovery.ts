import type { CreativeHotSnapshot } from '../../providers/creativeHotlists';
export interface TopicDirection {
  summary:string; platform:'xiaohongshu'|'douyin'; audience:string; resources:string; keywords:string[];
}
export interface TopicSource {id:string;title:string;url:string;snippet:string;query:string;capturedAt:number}
export type TopicDimensionKey='relevance'|'timeliness'|'competition'|'production'|'risk';
export type TopicDimensionTone='positive'|'neutral'|'warning'|'unknown';
export interface TopicDimension {key:TopicDimensionKey;label:string;detail:string;tone:TopicDimensionTone;evidence?:string[]}
export interface TopicSuggestion {id:string;title:string;angle:string;reason:string;materialIds:string[];sourceIds:string[];dimensions?:TopicDimension[];sourceKind?:'creator'|'public'|'none'}
export interface TopicDiscoveryEvidence {direction:TopicDirection;reason:string;sources?:TopicSource[];snapshot?:CreativeHotSnapshot}
/** 临时查看另一平台的热点；只返回页面会话数据，不写入 TopicDiscovery。 */
export interface TopicPlatformHot {
  platform:TopicDirection['platform'];
  snapshot?:CreativeHotSnapshot;
  relatedHot?:CreativeHotSnapshot;
  notices:string[];
  fetchedAt:number;
}
export interface TopicDiscovery {
  id:string;profileId:string;contextKey:string;messages:{role:'user'|'assistant';text:string}[];
  direction?:TopicDirection;confirmed?:boolean;requestId?:string;requestText?:string;
  sources?:TopicSource[];suggestions?:TopicSuggestion[];snapshot?:CreativeHotSnapshot;relatedHot?:CreativeHotSnapshot;
  /** 最近 30 天内最多 20 份快照，用于判断排名变化；每份只留前 10 条，避免撑破资产 body 上限。 */
  history?:CreativeHotSnapshot[];notices?:string[];
}
export const TOPIC_HISTORY_DAYS=30;
export const TOPIC_HISTORY_LIMIT=20;
export const TOPIC_HISTORY_ITEMS=10;
export const TOPIC_HISTORY_MAX_CHARS=35_000;
/**
 * 历史快照保留规则：只留最近 30 天、最多 20 份，并去掉同一来源同一时刻的重复项。
 * 30 天是设计约定的趋势窗口；每份快照只保留排名靠前的条目和趋势判断需要的字段——
 * 选题状态整包要存进资产 body（上限 100k），原样堆 20 份完整榜单会直接保存失败。
 * 最后再按序列化长度兜底，超出预算就从最旧的快照开始丢。
 */
export function retainTopicHistory(history:CreativeHotSnapshot[],now=Date.now(),days=TOPIC_HISTORY_DAYS,limit=TOPIC_HISTORY_LIMIT,maxChars=TOPIC_HISTORY_MAX_CHARS):CreativeHotSnapshot[] {
  const cutoff=now-days*24*60*60*1000,seen=new Set<string>(),kept:CreativeHotSnapshot[]=[];
  for(const snapshot of history){
    if(!Number.isFinite(snapshot.fetchedAt)||snapshot.fetchedAt<cutoff)continue;
    const key=`${snapshot.platform}:${snapshot.source}:${snapshot.fetchedAt}:${snapshot.sourceUrl}`;
    if(seen.has(key))continue;
    seen.add(key);kept.push(compactTopicSnapshot(snapshot));
  }
  kept.sort((a,b)=>a.fetchedAt-b.fetchedAt);
  kept.splice(0,Math.max(0,kept.length-limit));
  while(kept.length&&JSON.stringify(kept).length>maxChars){
    if(kept.length>1){kept.shift();continue;}
    const only=kept[0];
    if(only.items.length<=1)break;
    kept[0]={...only,items:only.items.slice(0,Math.max(1,Math.floor(only.items.length/2)))};
  }
  return kept;
}
/** 趋势只需要平台、时间和排名；相关作品、热度原文、完整条目都留给当前快照。 */
function compactTopicSnapshot(snapshot:CreativeHotSnapshot):CreativeHotSnapshot {
  const items=snapshot.items
    .slice()
    .sort((a,b)=>(a.rank??Number.MAX_SAFE_INTEGER)-(b.rank??Number.MAX_SAFE_INTEGER))
    .slice(0,TOPIC_HISTORY_ITEMS)
    .map(item=>({
      id:item.id,
      title:item.title.slice(0,120),
      url:item.url,
      rank:item.rank,
      ...(item.rankKind?{rankKind:item.rankKind}:{}),
      kind:item.kind,
      metrics:{},
    }));
  return {
    id:snapshot.id,
    source:snapshot.source,
    platform:snapshot.platform,
    sourceName:snapshot.sourceName.slice(0,100),
    sourceUrl:snapshot.sourceUrl,
    fetchedAt:snapshot.fetchedAt,
    expiresAt:snapshot.expiresAt,
    window:'',
    query:'',
    items,
    ...(snapshot.sourceKind?{sourceKind:snapshot.sourceKind}:{}),
    ...(snapshot.adapterVersion?{adapterVersion:snapshot.adapterVersion}:{}),
  };
}
export const topicField=(v:unknown,max:number)=>{if(typeof v!=='string'||!v.trim()||v.length>max)throw Error('选题建议不完整，请重试');return v.trim();};
export const topicJson=(v:string)=>{try{return JSON.parse(v.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}catch{throw Error('选题结果未完整返回，请重试');}};
export function parseTopicDirection(raw:unknown):TopicDirection {
 const v=raw as TopicDirection;
 if(!v||!['xiaohongshu','douyin'].includes(v.platform)||!Array.isArray(v.keywords)||v.keywords.length<2||v.keywords.length>5)throw Error('请先确认平台和搜索方向');
 const keywords=[...new Set(v.keywords.map(k=>topicField(k,30)))];if(keywords.length<2)throw Error('请先确认至少两个不同的搜索词');
 return {summary:topicField(v.summary,300),platform:v.platform,audience:topicField(v.audience,300),resources:topicField(v.resources,500),keywords};
}
