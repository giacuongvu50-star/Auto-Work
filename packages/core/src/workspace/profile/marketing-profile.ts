import { CHANNELS, type Channel } from '../../types';

/** 随当前档案保存；表达例文不是效果证据，来源由用户核对。 */
export interface MarketingProfile {
  version: number;
  voice: string;
  preferredTerms: string[];
  avoidedTerms: string[];
  examples: { text: string; source: string }[];
  claims: { id: string; wording: string; source: string; scope: string; status: 'confirmed'|'pending'|'withdrawn'; channels: Channel[]; expiresAt?: number }[];
}
const str=(v:unknown,max:number,empty=false):string=>{
  if(typeof v!=='string'||v.length>max||(!empty&&!v.trim()))throw Error('营销资料存在空白或过长字段');
  return v.trim();
};
export function parseMarketingProfile(input:unknown,version:number):MarketingProfile {
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('营销资料格式无效');
  if(!Number.isSafeInteger(version)||version<1)throw Error('营销资料版本无效');
  if(JSON.stringify(input).length>24000)throw Error('营销资料过长，请保留当前使用的表达与证据');
  const v=input as Record<string,unknown>;
  const list=(value:unknown,max:number):unknown[]=>{if(!Array.isArray(value)||value.length>max)throw Error('营销资料条目过多或格式无效');return value;};
  const terms=(value:unknown)=>[...new Set(list(value,30).map(x=>str(x,100)))];
  const examples=list(v.examples,6).map(x=>{const e=x as Record<string,unknown>;return {text:str(e?.text,1000),source:str(e?.source,1000)};});
  const claims=list(v.claims,40).map(x=>{
    const c=x as Record<string,unknown>;
    if(!c||!['confirmed','pending','withdrawn'].includes(String(c.status)))throw Error('卖点状态无效');
    const channels=list(c.channels,4);if(channels.some(x=>!CHANNELS.includes(x as Channel)))throw Error('卖点适用渠道无效');
    if(c.expiresAt!==undefined&&(typeof c.expiresAt!=='number'||!Number.isFinite(c.expiresAt)||c.expiresAt<=0))throw Error('卖点有效期无效');
    return {id:str(c.id,100),wording:str(c.wording,1000),source:str(c.source,1000,c.status!=='confirmed'),scope:str(c.scope,500),status:c.status as MarketingProfile['claims'][number]['status'],channels:[...new Set(channels)] as Channel[],...(c.expiresAt!==undefined?{expiresAt:c.expiresAt as number}:{})};
  });
  if(new Set(claims.map(c=>c.id)).size!==claims.length)throw Error('卖点编号不能重复');
  const preferredTerms=terms(v.preferredTerms),avoidedTerms=terms(v.avoidedTerms);
  if(preferredTerms.some(t=>avoidedTerms.includes(t)))throw Error('标准用词与禁用词不能相同');
  return {version,voice:str(v.voice,2000,true),preferredTerms,avoidedTerms,examples,claims};
}
/** 无效历史资料不被提升为已批准证据；旧档案无需补齐才能创作。 */
export function marketingContext(profile:{marketing?:MarketingProfile}|null|undefined,channel?:Channel,now=Date.now()):string {
  if(!profile?.marketing)return '';
  let m:MarketingProfile;
  try{m=parseMarketingProfile(profile.marketing,profile.marketing.version);}catch{return '营销资料格式异常：不使用其中的卖点或例文作为事实，请重新核对档案。';}
  const usable=m.claims.filter(c=>c.status==='confirmed'&&(!c.expiresAt||c.expiresAt>now)&&(!c.channels.length||!!channel&&c.channels.includes(channel)));
  return JSON.stringify({kind:'当前档案营销资料',version:m.version,voice:m.voice,preferredTerms:m.preferredTerms,avoidedTerms:m.avoidedTerms,examples:m.examples,usableClaims:usable,unavailableClaims:m.claims.filter(c=>!usable.includes(c)).map(c=>({id:c.id,wording:c.wording,status:c.status,scope:c.scope,expiresAt:c.expiresAt,channels:c.channels}))});
}
