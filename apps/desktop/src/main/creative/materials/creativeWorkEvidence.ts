import type { CreativeWork, CreativeKind } from '@gravity/core';
/** Public page claims only. Never parse arbitrary digit strings or unrelated recommendations. */
export function parsePublicWorkEvidence(html:string,pageUrl:string,kind:CreativeKind,now=Date.now()):CreativeWork['observation']|undefined {
 const same=(raw:unknown)=>{try{if(typeof raw!=='string')return false;const a=new URL(raw,pageUrl),b=new URL(pageUrl);return a.origin===b.origin&&a.pathname.replace(/\/$/,'')===b.pathname.replace(/\/$/,'');}catch{return false;}};
 const found:Record<string,any>[]=[];
 for(const match of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){
  try{const walk=(v:any,depth=0)=>{if(!v||depth>8)return;if(Array.isArray(v)){v.slice(0,30).forEach(x=>walk(x,depth+1));return;}if(typeof v!=='object')return;
   if(v['@type']===(kind==='video'?'VideoObject':'ImageObject')&&(same(v.url)||same(v['@id'])||same(typeof v.mainEntityOfPage==='object'?v.mainEntityOfPage?.['@id']:v.mainEntityOfPage)))found.push(v);
   Object.values(v).forEach(x=>walk(x,depth+1));
  };walk(JSON.parse(match[1]));}catch{/* No inferred metrics on malformed markup. */}
 }
 if(found.length!==1)return;
 const v=found[0],metrics:Record<string,number>={};
 const labels:Record<string,string>={WatchAction:'views',ViewAction:'views',LikeAction:'likes',CommentAction:'comments',ShareAction:'shares'};
 const counters=Array.isArray(v.interactionStatistic)?v.interactionStatistic:[v.interactionStatistic];
 for(const c of counters){if(!c||c.interactionService)continue;const type=typeof c.interactionType==='string'?c.interactionType:c.interactionType?.['@type'];
  const key=labels[String(type).replace(/^https?:\/\/schema.org\//,'')],n=c.userInteractionCount;
  if(key&&(typeof n==='number'||typeof n==='string'&&/^\d+$/.test(n))&&Number.isSafeInteger(Number(n))&&Number(n)>=0&&metrics[key]===undefined)metrics[key]=Number(n);
 }
 const published=typeof v.uploadDate==='string'?v.uploadDate:typeof v.datePublished==='string'?v.datePublished:undefined;
 return {sourceUrl:pageUrl,capturedAt:now,metrics,publishedAt:published&&Number.isFinite(Date.parse(published))&&Date.parse(published)<=now?published:undefined,author:typeof v.author?.name==='string'?v.author.name.slice(0,150):undefined,scope:'网页公开结构化声明；累计或统计周期未注明，非平台认证，不含成交数据'};
}
