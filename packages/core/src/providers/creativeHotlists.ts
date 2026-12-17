/** Real upstream snapshots only. Topic heat is never a video's play count. */
export type CreativeHotSource = 'douyin-topics' | 'douyin-videos' | 'xiaohongshu-topics' | 'xiaohongshu-notes';
/** 创作中心页面里与当前话题相关的作品；只在登录态读取时出现，公开榜没有。 */
export interface CreativeHotRelatedWork {
  url: string; title?: string; author?: string; authorFollowers?: number;
  likes?: number; comments?: number; collects?: number; publishedAt?: string;
}
/**
 * 话题级的竞争信号：页面直接给出的参与/播放/视频量，不靠猜。
 * 抖音用 views/videos/avgViews，小红书用 participants/views。
 */
export interface CreativeHotCompetition {
  participants?: number;
  views?: number;
  videos?: number;
  avgViews?: number;
}
export interface CreativeHotItem {
  id: string; title: string; url: string; rank: number;
  /** official = 页面给出的排名；list-order = 页面只给了顺序，按列表位置记录。 */
  rankKind?: 'official' | 'list-order';
  kind: 'topic' | 'video' | 'image' | 'note';
  /** 作品类热点自带的封面/首帧；话题类没有。只接受 https，不伪造。 */
  coverUrl?: string;
  author?: string; publishedAt?: string; heatText?: string;
  metrics: { heat?: number; views?: number; likes?: number; comments?: number; collects?: number; fans?: number };
  relatedWorks?: CreativeHotRelatedWork[];
  competition?: CreativeHotCompetition;
}
export interface CreativeHotSnapshot {
  id: string; source: CreativeHotSource; platform: 'douyin' | 'xiaohongshu';
  sourceName: string; sourceUrl: string; fetchedAt: number; upstreamAt?: number;
  expiresAt: number; window: string; query: string; items: CreativeHotItem[];
  /** public = 公开榜；creator = 插件读取的登录态创作中心页面。缺省视为 public。 */
  sourceKind?: 'creator' | 'public';
  loginState?: 'logged-in' | 'unknown';
  /** 读取适配器版本；页面改版或抓取口径变化时用它解释来源。 */
  adapterVersion?: string;
}
export interface CreativeHotEvidence { snapshot: Omit<CreativeHotSnapshot,'items'>; item: CreativeHotItem }
export const HOT_SOURCES = {
  'douyin-topics': { platform:'douyin', name:'抖音话题热点榜', url:'https://aweme.snssdk.com/aweme/v1/hot/search/list/' },
  'douyin-videos': { platform:'douyin', name:'抖音官方热门视频榜', url:'https://open.douyin.com/data/extern/billboard/hot_video/' },
  'xiaohongshu-topics': { platform:'xiaohongshu', name:'小红书话题榜 · 四六啦公开转载', url:'https://www.46.la/api/hot/hot/xiaohongshu.txt' },
  'xiaohongshu-notes': { platform:'xiaohongshu', name:'小红书热门笔记 · Wellbyte 数据服务', url:'https://api.wellbyte.net/v1/xiaohongshu/search/hot_search_v1' },
} as const;
const record=(v:unknown):Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const str=(v:unknown,max=300)=>typeof v==='string'?v.trim().slice(0,max):'';
const num=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:typeof v==='string'&&/^\d+(\.\d+)?$/.test(v)?Number(v):undefined;
function url(v:unknown,platform:'douyin'|'xiaohongshu'):string {
  try {const u=new URL(str(v,2000));const hosts=platform==='douyin'?['www.douyin.com','www.iesdouyin.com','v.douyin.com']:['www.xiaohongshu.com','xiaohongshu.com','xhslink.com'];if(u.protocol!=='https:'||u.username||u.password||!hosts.includes(u.hostname))return '';return u.href;}catch{return '';}
}
function time(v:unknown,now:number):number|undefined {const n=num(v);if(n===undefined)return;const ms=n<1e12?n*1000:n;return ms>946684800000&&ms<=now+300000?ms:undefined;}
/** 封面/首帧只收 https，不把 data/blob/账号密码 URL 放进渲染层。 */
function mediaUrl(v:unknown):string|undefined {const raw=str(v,2000);if(!raw)return;try{const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password)return;return u.href;}catch{return;}}
export function parseCreativeHotlist(source:CreativeHotSource,raw:unknown,now=Date.now(),query=''):CreativeHotSnapshot {
  if(!Object.hasOwn(HOT_SOURCES,source))throw Error('不支持的榜单来源');
  const root=record(raw),data=record(root.data),spec=HOT_SOURCES[source];let rows:unknown;let upstreamAt:number|undefined;
  if(source==='douyin-topics') {if(root.status_code!==0)throw Error('抖音话题榜返回错误，不能使用搜索结果替代');rows=data.word_list;upstreamAt=time(record(root.extra).now,now);}
  else if(source==='douyin-videos') {if(data.error_code!==0)throw Error('热门视频榜未授权或凭据失效，请检查应用权限');rows=data.list;upstreamAt=time(record(root.extra).now,now);}
  else if(source==='xiaohongshu-topics') {rows=root.items;upstreamAt=time(root.sourceUpdatedAt,now);if(!upstreamAt)throw Error('公开转载榜未提供有效更新时间，暂不作为当前趋势依据');}
  else {if(root.code!==0)throw Error('小红书榜单服务返回错误，请检查服务权限与余额');rows=data.noteList;}
  if(!Array.isArray(rows))throw Error('榜单数据格式已变化，暂不提供热度判断');
  const seen=new Set<string>();const items:CreativeHotItem[]=[];
  for(const [index,value] of rows.slice(0,100).entries()){
    const row=record(value);let item:CreativeHotItem;
    if(source==='douyin-topics'){
      const id=str(row.sentence_id,100),title=str(row.word),rank=num(row.position),heat=num(row.hot_value);
      if(!/^\d+$/.test(id)||!title||!rank||!Number.isInteger(rank)||heat===undefined)continue;
      item={id,title,url:'https://www.douyin.com/hot/'+id,rank,rankKind:'official',kind:'topic',metrics:{heat}};
    }else if(source==='douyin-videos'){
      const link=url(row.share_url,'douyin'),rank=num(row.rank),title=str(row.title);
      if(!link||!rank||!Number.isInteger(rank)||!title)continue;
      item={id:link,title,url:link,rank,rankKind:'official',kind:'video',coverUrl:mediaUrl(row.cover)??mediaUrl(row.cover_url)??mediaUrl(row.poster),author:str(row.author),metrics:{heat:num(row.hot_value),views:num(row.play_count),likes:num(row.digg_count),comments:num(row.comment_count)}};
    }else if(source==='xiaohongshu-topics'){
      const title=str(row.title),link=url(row.url,'xiaohongshu'),heatText=str(row.num,40);
      if(!title||!link||new URL(link).pathname!=='/search_result'||!/^\d+(\.\d+)?[万亿]?$/.test(heatText))continue;
      item={id:link,title,url:link,rank:index+1,rankKind:'list-order',kind:'topic',heatText,metrics:{}};
    }else{
      const note=record(row.noteInfo),user=record(row.userInfo),id=str(note.noteId,100),link=url(note.noteLink,'xiaohongshu'),title=str(note.title);
      if(!/^[a-f\d]{24}$/i.test(id)||!link||!title)continue;
      const imageUrls=(Array.isArray(note.noteImages)?note.noteImages:[]).map(x=>mediaUrl(record(x).imageUrl)).filter((x):x is string=>!!x);
      const coverUrl=imageUrls[0];
      item={id,title,url:link,rank:index+1,rankKind:'list-order',kind:note.noteType===2?'video':imageUrls.length?'image':'note',coverUrl,author:str(user.nickName),publishedAt:str(note.notePublishTime),metrics:{views:num(note.readNum),likes:num(note.likeNum),comments:num(note.cmtNum),collects:num(note.favNum),fans:num(user.fansNum)}};
    }
    if(seen.has(item.id))continue;seen.add(item.id);items.push(item);
  }
  if(rows.length&&!items.length)throw Error('榜单未包含可核验的有效条目，不能用示例或模型补齐');
  // Old upstream timestamps cannot be relabeled fresh by refreshing the local cache.
  const ageBase=upstreamAt===undefined?now:Math.min(now,upstreamAt);
  return {id:'',source,platform:spec.platform,sourceName:spec.name,sourceUrl:spec.url,fetchedAt:now,upstreamAt,expiresAt:ageBase+2*60*60*1000,window:source==='xiaohongshu-topics'?'第三方公开转载的话题榜，排名为来源列表顺序；热度保留原文，统计周期未提供，更新时间为来源文件时间':source==='douyin-topics'?'平台当前话题榜；热度值不是播放量':source==='douyin-videos'?'官方最近24小时离线统计，每日10点前产出；条目发布时间可能更早':'请求最近7天，按曝光排序；服务未提供精确统计起止时间，互动指标口径按服务返回',query,items,sourceKind:'public',loginState:'unknown',adapterVersion:'public-v1'};
}
async function readJson(response:Response):Promise<unknown>{if(!response.ok)throw Error(`榜单请求失败（${response.status}），请检查网络、权限或余额`);const text=await response.text();if(text.length>2_000_000)throw Error('榜单响应过大');try{return JSON.parse(text);}catch{throw Error('榜单未返回有效JSON，可能需要登录或来源暂不可用');}}
export async function fetchCreativeHotlist(source:CreativeHotSource,options:{clientToken?:string;wellbyteKey?:string;query?:string;fetcher?:typeof fetch;now?:number}={}):Promise<CreativeHotSnapshot>{
  if(!Object.hasOwn(HOT_SOURCES,source))throw Error('不支持的榜单来源');
  const fetcher=options.fetcher??fetch,query=options.query?.trim()??'';if(query.length>100)throw Error('榜单关键词最多100字');
  const target=new URL(HOT_SOURCES[source].url),headers:Record<string,string>={'Accept':'application/json'};
  if(source==='douyin-videos'){if(!options.clientToken)throw Error('请配置有热门视频榜权限的抖音应用');headers['access-token']=options.clientToken;}
  if(source==='xiaohongshu-notes'){if(!options.wellbyteKey)throw Error('小红书作品榜需要配置 Wellbyte 数据服务；不会用网页搜索或示例冒充榜单');headers.Authorization='Bearer '+options.wellbyteKey;target.search=new URLSearchParams({nd:'DAY_7',orderBy:'premium_imp_num',pageNum:'1',...(query?{searchWord:query}:{})}).toString();}
  const response=await fetcher(target.href,{headers,signal:AbortSignal.timeout(25000),redirect:'error'});
  const body=await readJson(response);
  const raw=source==='xiaohongshu-topics'?{items:body,sourceUpdatedAt:Date.parse(response.headers.get('last-modified')??'')}:body;
  return parseCreativeHotlist(source,raw,options.now??Date.now(),source==='xiaohongshu-notes'?query:'');
}
export async function fetchDouyinClientToken(clientKey:string,clientSecret:string,fetcher:typeof fetch=fetch):Promise<{token:string;expiresAt:number}>{
  const raw=record(await readJson(await fetcher('https://open.douyin.com/oauth/client_token/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_key:clientKey,client_secret:clientSecret,grant_type:'client_credential'}),signal:AbortSignal.timeout(25000),redirect:'error'}))),data=record(raw.data);
  if(data.error_code!==0||!str(data.access_token,4096)||!num(data.expires_in))throw Error('抖音应用凭据无效，未取得榜单调用权限');
  return {token:str(data.access_token,4096),expiresAt:Date.now()+Math.min(num(data.expires_in)!,86400)*1000-60000};
}
