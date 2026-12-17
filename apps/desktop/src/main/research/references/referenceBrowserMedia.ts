import type { Channel, CreativeKind } from '@gravity/core';
import { referenceUrl } from './creativeReferenceDownload';

const domains:Record<Channel,string[]>={douyin:['douyin.com','iesdouyin.com'],xiaohongshu:['xiaohongshu.com','xhslink.com'],bilibili:['bilibili.com','b23.tv'],zhihu:['zhihu.com','zhihu.link']};
export function referencePlatform(raw:string):Channel|undefined {
  try{const u=referenceUrl(raw);return (Object.keys(domains) as Channel[]).find(p=>domains[p].some(d=>u.hostname===d||u.hostname.endsWith('.'+d)));}catch{return;}
}
export function referenceReadNavigationAllowed(platform:Channel,raw:string):boolean {
  try{return new URL(raw).protocol==='https:'&&referencePlatform(raw)===platform;}catch{return false;}
}
/** A stable, public player for the exact work; short URLs must resolve first. */
export function publicDouyinPlayer(raw:string):string|undefined {
  try{
    const u=new URL(raw);
    const id=u.origin==='https://www.douyin.com'&&!u.username&&!u.password&&/^\/video\/(\d{10,25})\/?$/.exec(u.pathname)?.[1];
    if(id)return 'https://open.douyin.com/player/video?vid='+id;
  }catch{}
}
export interface BrowserMediaCandidate {url:string;audioUrl?:string}
export interface BrowserMediaSnapshot {url:string;title:string;text:string;candidates:BrowserMediaCandidate[];segmented:boolean}
/** 只查看当前作品已加载的播放器信息/正文，不请求平台私有接口或扫描推荐流。 */
export function referenceMediaSnapshotScript(platform:Channel,kind:CreativeKind):string {
  return `(${snapshot.toString()})(${JSON.stringify(platform)},${JSON.stringify(kind)})`;
}
function snapshot(platform:Channel,kind:CreativeKind):BrowserMediaSnapshot {
  const candidates:BrowserMediaCandidate[]=[],seen=new Set<string>();let segmented=false;
  const add=(value:unknown,audio?:unknown)=>{if(typeof value!=='string'||!value)return;if(value.startsWith('blob:')){segmented=true;return;}try{const u=new URL(value,location.href);if(!/^https?:$/.test(u.protocol)||u.username||u.password||seen.has(u.href))return;const a=typeof audio==='string'?new URL(audio,location.href):undefined;if(a&&(!/^https?:$/.test(a.protocol)||a.username||a.password))return;seen.add(u.href);candidates.push({url:u.href,...(a?{audioUrl:a.href}:{})});}catch{}};
  const visible=(e:Element)=>e.getClientRects().length>0;
  // B站的音视频独立轨道必须成对读取，不能保存无声的视频轨道当作完整作品。
  if(platform==='bilibili'&&kind==='video'){
    const data=(window as any).__playinfo__?.data;
    const video=data?.dash?.video?.find((v:any)=>v.codecs?.startsWith('avc1'))??data?.dash?.video?.[0];
    const audio=data?.dash?.audio?.[0];
    if(video&&audio)add(video.baseUrl??video.base_url,audio.baseUrl??audio.base_url);
    else if(Array.isArray(data?.durl)&&data.durl.length===1)add(data.durl[0].url);
    else if(video||data?.durl?.length>1)segmented=true;
  }
  if(kind==='video'){
    const videos=Array.from(document.querySelectorAll('video')).filter(visible).sort((a,b)=>Number(b.readyState>0)-Number(a.readyState>0)||b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight);
    const video=videos[0];if(video){add(video.currentSrc);add(video.src);video.querySelectorAll('source').forEach(s=>add(s.src));}
  }
  if(platform==='xiaohongshu'){
    const id=location.pathname.match(/\/(?:explore|item)\/([a-f\d]+)/i)?.[1];
    const entry=id?(window as any).__INITIAL_STATE__?.note?.noteDetailMap?.[id]:undefined;
    const note=entry?.note;
    if(note&&(!note.noteId||note.noteId===id)){
      if(kind==='video')for(const s of note.video?.media?.stream?.h264??[])add(s.masterUrl);
      else for(const img of note.imageList??[])add(img.urlDefault??img.infoList?.find((i:any)=>i.imageScene==='WB_DFT')?.url);
    }
  }
  if(kind==='image'){
    const selectors:Record<Channel,string>={douyin:'[data-e2e="note-detail"] img, .note-detail img',xiaohongshu:'.note-detail-mask .swiper-slide img, #noteContainer .swiper-slide img',bilibili:'.opus-module-content img, .article-holder img',zhihu:'.RichContent-inner .RichText img, .Post-RichTextContainer img'};
    for(const img of Array.from(document.querySelectorAll<HTMLImageElement>(selectors[platform])).filter(visible)){
      if(img.naturalWidth>=200&&img.naturalHeight>=150)add(img.currentSrc||img.src);
    }
  }
  // 标准元数据只用于视频，图文参考必须来自正文，避免头像/推荐/视频封面误入。
  if(kind==='video')for(const meta of document.querySelectorAll<HTMLMetaElement>('meta[property="og:video"],meta[property="og:video:url"],meta[property="og:video:secure_url"],meta[name="twitter:player:stream"]'))add(meta.content);
  return {url:location.href,title:document.title.slice(0,200),text:document.body?.innerText?.slice(0,16000)??'',candidates:candidates.slice(0,8),segmented};
}
