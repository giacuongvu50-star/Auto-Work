export interface ReferenceVideoCandidate {
 id:string; platform:'douyin'; title:string; url:string; author:string; coverUrl?:string; durationMs?:number;
}
export class ReferenceVideoError extends Error {constructor(public code:string,message:string,public status=502){super(message);}}
export interface DouyinReferenceConfig {clientKey:string;clientSecret:string;deviceId:string}
const object=(v:unknown):Record<string,any>=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,any>:{};
const safeUrl=(v:unknown):string|undefined=>{try{const u=new URL(String(v));if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port)return u.href;}catch{}};
async function read(url:string,init:RequestInit,fetcher:typeof fetch) {
 const response=await fetcher(url,{...init,signal:AbortSignal.timeout(25000),redirect:'error'});
 if(!response.ok)throw new ReferenceVideoError('reference_provider_unavailable','抖音接口暂不可用，请稍后重试。');
 const reader=response.body?.getReader();if(!reader)throw new ReferenceVideoError('reference_invalid_response','抖音接口返回空响应。');
 const chunks:Uint8Array[]=[];let size=0;
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4_000_000){await reader.cancel();throw new ReferenceVideoError('reference_invalid_response','抖音接口响应过大。');}chunks.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 try{return object(JSON.parse(new TextDecoder().decode(bytes)));}catch{throw new ReferenceVideoError('reference_invalid_response','抖音接口未返回有效数据。');}
}
export function parseReferenceVideos(raw:unknown):ReferenceVideoCandidate[] {
 const rows=object(object(object(raw).data).data).video_list;
 if(!Array.isArray(rows))throw new ReferenceVideoError('reference_invalid_response','抖音搜索结果格式异常。');
 const seen=new Set<string>();
 return rows.slice(0,100).flatMap(value=>{
  const row=object(value),id=row.item_id;
  if(typeof id!=='string'||!/^\d{10,25}$/.test(id)||seen.has(id)||typeof row.title!=='string')return [];
  seen.add(id);return [{id,platform:'douyin' as const,title:row.title.slice(0,200),url:'https://www.douyin.com/video/'+id,author:String(row.nickname??'').slice(0,100),coverUrl:safeUrl(row.cover)}];
 }).slice(0,12);
}
export async function searchReferenceVideos(config:DouyinReferenceConfig,query:string,fetcher:typeof fetch=fetch):Promise<ReferenceVideoCandidate[]> {
 if(!query.trim()||query.length>90)throw new ReferenceVideoError('invalid_request','搜索词须为1至90字。',400);
 if(!config.clientKey||!config.clientSecret||!/^\d{1,19}$/.test(config.deviceId))throw new ReferenceVideoError('reference_provider_unconfigured','管理员尚未配置抖音官方搜索服务，仍可导入自己的视频。',503);
 // 稳定凭证在有效期内重复获取不使其他请求失效，密钥仅留服务端。
 const token=object((await read('https://open.douyin.com/oauth/stable_client_token/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_key:config.clientKey,client_secret:config.clientSecret,grant_type:'client_credential'})},fetcher)).data);
 if(Number(token.error_code)!==0||typeof token.access_token!=='string')throw new ReferenceVideoError('reference_auth_failed','抖音应用凭证无效，请管理员检查配置。',503);
 const url=new URL('https://open.douyin.com/dy_open_api/v1/search/video/');
 url.search=new URLSearchParams({keyword:query.trim(),device_id:config.deviceId,count:'12',cursor:'0',sort_type:'0',publish_time:'0'}).toString();
 const raw=await read(url.href,{headers:{'access-token':token.access_token,'Content-Type':'application/json'}},fetcher);
 if(raw.err_no!==0)throw new ReferenceVideoError('reference_search_denied',[28001014,28001018].includes(raw.err_no)?'应用尚未开通抖音视频搜索权限，请管理员申请开通。':'抖音搜索暂不可用，请管理员检查权限与配额。',503);
 return parseReferenceVideos(raw);
}
export async function resolveReferenceVideo(id:string,fetcher:typeof fetch=fetch):Promise<{embedUrl:string}> {
 if(!/^\d{10,25}$/.test(id))throw new ReferenceVideoError('invalid_request','视频编号无效。',400);
 const raw=await read('https://open.douyin.com/api/douyin/v1/video/get_iframe_by_video?video_id='+id,{},fetcher);
 const html=object(raw.data).iframe_code;
 if(raw.err_no!==0||typeof html!=='string')throw new ReferenceVideoError('reference_not_playable','这条视频暂不支持内嵌观看，可能已下架或不是公开视频。请换一条参考。',422);
 // 不执行平台返回的 HTML；仅验证官方播放器地址后自行构造。
 const src=html.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1];
 let url:URL;try{url=new URL(src??'');}catch{throw new ReferenceVideoError('reference_invalid_response','抖音播放器地址无效。');}
 if(url.origin!=='https://open.douyin.com'||url.pathname!=='/player/video'||url.username||url.password||url.searchParams.get('vid')!==id)throw new ReferenceVideoError('reference_invalid_response','抖音播放器地址无效。');
 return {embedUrl:'https://open.douyin.com/player/video?vid='+id+'&autoplay=0'};
}
