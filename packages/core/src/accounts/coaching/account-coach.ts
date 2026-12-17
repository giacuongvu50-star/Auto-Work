import type { Asset } from '../../types';

export type AccountCoachAction = 'topics' | 'needs' | 'outreach';
export interface AccountCoachInput {
  profileId:string; action:AccountCoachAction; experience?:string; audience?:string; resources?:string;
  platform?:'xiaohongshu'|'douyin'; minutes?:number; comments?:string; offer?:string; partner?:string;
  refresh?:boolean;
}
export interface AccountCoachSource {id:string; title:string; text:string; url?:string; capturedAt:number; kind:'hot'|'search'|'knowledge'|'comment'|'work'; expiresAt?:number; origin?:'platform'|'provided'}
export interface AccountTopic {title:string; audience:string; hook:string; outline:string[]; reason:string; sourceIds:string[]}
export interface AccountNeed {category:'emotion'|'identity'|'practical'; summary:string; sourceIds:string[]; topic:string}
export interface AccountOutreach {introduction:string; pitch:string; followup:string; sourceIds:string[]}
export interface AccountCoachResult {
  id:string; profileId:string; action:AccountCoachAction; createdAt:number; inputKey:string; sources:AccountCoachSource[]; notices:string[];
  topics?:AccountTopic[]; needs?:AccountNeed[]; outreach?:AccountOutreach;
}
export interface AccountKnowledge {id:string;title:string;body:string;createdAt:number;sourceRecordId?:string;sourceTaskId?:string}
export interface AccountJourney {startedAt:number; completed:number[]}
export interface AccountAutomationLane {message:string; checkedAt?:number; nextAt?:number; recovery?:'accounts'|'settings'|'browser'|'direction'; blocked?:boolean}
export interface AccountAutomationState {enabled:boolean;running:boolean;topics:AccountAutomationLane;comments:AccountAutomationLane}
export interface AccountCoachState {automation?:AccountAutomationState;results:AccountCoachResult[];knowledge:AccountKnowledge[];journey:AccountJourney|null}
export const ACCOUNT_WEEK = [
  {title:'找到一个能讲的方向',hint:'从亲自做过的一件事开始，不要求先有专业人设。'},
  {title:'选一条，找到参考',hint:'选题带着受众和自己的材料，确认开头、镜头或排版。'},
  {title:'完成第一份初稿',hint:'先做一个小作品，再决定是否扩大制作范围。'},
  {title:'检查内容，安排发布',hint:'核对事实与素材，连接账号后确认发布。'},
  {title:'听听观众在问什么',hint:'有评论就分析原话，没有数据就记录制作感受。'},
  {title:'只改一个地方，再做一条',hint:'根据观察改开头、缩小步骤，或回答一个具体问题。'},
  {title:'留下经验，决定下周做什么',hint:'把有用的表达和观察收进经验库；有意愿再准备合作资料。'},
] as const;
const str=(v:unknown,max:number)=>typeof v==='string'?v.trim().slice(0,max):'';
export function parseAccountCoachInput(raw:unknown):AccountCoachInput {
  const v=raw as AccountCoachInput;
  if(!v||typeof v!=='object'||typeof v.profileId!=='string'||!/^[\w-]{1,100}$/.test(v.profileId)||!['topics','needs','outreach'].includes(v.action))throw Error('请选择当前起号空间');
  for(const [key,max] of [['experience',1000],['audience',1000],['resources',1000],['comments',6000],['offer',1000],['partner',1000]] as const){if(v[key]!==undefined&&(typeof v[key]!=='string'||v[key]!.length>max))throw Error('输入内容过长或格式不正确，请缩短后重试');}
  if(v.platform!==undefined&&!['xiaohongshu','douyin'].includes(v.platform))throw Error('请选择小红书或抖音');
  if(v.minutes!==undefined&&![15,30,45,60].includes(v.minutes))throw Error('请选择可用时间');
  if(v.refresh!==undefined&&typeof v.refresh!=='boolean')throw Error('刷新请求无效');
  if(v.action==='topics'&&!v.experience?.trim())throw Error('先告诉我一件你做过的事，再推荐选题');
  if(v.action==='needs'&&!v.comments?.trim())throw Error('先粘贴至少一条实际评论或读者问题');
  if(v.action==='outreach'&&(!v.offer?.trim()||!v.partner?.trim()))throw Error('先说明你能提供什么、希望与谁合作');
  return {...v,experience:str(v.experience,1000),audience:str(v.audience,1000),resources:str(v.resources,1000),comments:str(v.comments,6000),offer:str(v.offer,1000),partner:str(v.partner,1000),platform:v.platform??'xiaohongshu',minutes:v.minutes??30};
}
function refs(raw:unknown,sources:AccountCoachSource[]){return Array.isArray(raw)?Array.from(new Set(raw.filter((x):x is string=>typeof x==='string'&&sources.some(s=>s.id===x)))).slice(0,8):[];}
export function parseAccountCoachOutput(raw:unknown,action:AccountCoachAction,sources:AccountCoachSource[]):Pick<AccountCoachResult,'topics'|'needs'|'outreach'> {
  if(!raw||typeof raw!=='object')throw Error('建议没有返回有效内容，请重试');
  const v=raw as Record<string,unknown>;
  if(action==='topics'){
    const topics=(Array.isArray(v.topics)?v.topics:[]).flatMap((r:any)=>{
      if(!r||typeof r!=='object')return [];
      const title=str(r.title,200),audience=str(r.audience,500),hook=str(r.hook,500),reason=str(r.reason,800),sourceIds=refs(r.sourceIds,sources);
      const outline=Array.isArray(r.outline)?r.outline.map((x:unknown)=>str(x,500)).filter(Boolean).slice(0,4):[];
      return title&&audience&&hook&&reason&&outline.length?[{title,audience,hook,reason,outline,sourceIds}]:[];
    }).slice(0,3);
    if(!topics.length)throw Error('没有得到可执行的选题，请补充一件实际经历后重试');return {topics};
  }
  if(action==='needs'){
    const needs=(Array.isArray(v.needs)?v.needs:[]).flatMap((r:any)=>{
      if(!r||typeof r!=='object')return [];
      const summary=str(r.summary,800),topic=str(r.topic,200),sourceIds=refs(r.sourceIds,sources.filter(s=>s.kind==='comment'));
      return ['emotion','identity','practical'].includes(r.category)&&summary&&topic&&sourceIds.length?[{category:r.category as AccountNeed['category'],summary,topic,sourceIds}]:[];
    }).slice(0,6);
    if(!needs.length)throw Error('没有找到可对应原话的需求，试着补充更具体的读者问题');return {needs};
  }
  const r=v.outreach as Record<string,unknown>|undefined;
  if(!r||!str(r.introduction,3000)||!str(r.pitch,3000)||!str(r.followup,1500))throw Error('合作草稿不完整，请重试');
  return {outreach:{introduction:str(r.introduction,3000),pitch:str(r.pitch,3000),followup:str(r.followup,1500),sourceIds:refs(r.sourceIds,sources)}};
}
export function accountKnowledge(assets:Asset[],profileId:string):AccountKnowledge[]{
  return assets.filter(a=>a.profileId===profileId&&!a.deletedAt&&(a.tags?.includes('account-knowledge')||a.tags?.includes('creative-reflection'))).sort((a,b)=>b.createdAt-a.createdAt).flatMap<AccountKnowledge>(a=>{
    if(a.tags.includes('creative-reflection'))return a.body?[{id:a.id,title:a.title,body:a.body.slice(0,4000),createdAt:a.createdAt,sourceTaskId:a.taskId}]:[];
    try{const v=JSON.parse(a.body??'{}');return typeof v.body==='string'&&v.body.trim()?[{id:a.id,title:a.title,body:v.body.slice(0,10000),createdAt:a.createdAt,sourceRecordId:typeof v.sourceRecordId==='string'?v.sourceRecordId:undefined}]:[];}catch{return [];}
  });
}
/** Deterministic retrieval keeps exact source excerpts; unrelated old observations stay out. */
export function retrieveAccountKnowledge(items:AccountKnowledge[],query:string,limit=5):AccountKnowledge[]{
  const q=query.toLowerCase().replace(/\s/g,'');const tokens=new Set(q.match(/[a-z0-9]{2,}|[\u4e00-\u9fff]{2}/g)??[]);
  for(let i=0;i<q.length-1;i++)if(/[\u4e00-\u9fff]{2}/.test(q.slice(i,i+2)))tokens.add(q.slice(i,i+2));
  if(!tokens.size)return [];
  return items.map(item=>({item,score:[...tokens].reduce((n,token)=>n+Number((item.title+' '+item.body).toLowerCase().includes(token)),0)})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||b.item.createdAt-a.item.createdAt).slice(0,limit).map(x=>x.item);
}
