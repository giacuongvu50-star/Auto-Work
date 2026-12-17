import {referenceSearchErrorMessage} from "./platformReferenceErrors";
import { BrowserWindow } from 'electron';
import { creativeWorkUrl, type CreativeGuidance, type CreativeSearchResult } from '@gravity/core';
import {onSessionInvalidated} from '../../sessionWork';
import { publicDouyinPlayer, referenceReadNavigationAllowed } from './referenceBrowserMedia';
import { installReferencePermissions } from '../../media/reference/referenceRecordingPermissions';
type Platform=CreativeGuidance['platform'];
const hosts:Record<Platform,string[]>={douyin:['www.douyin.com','open.douyin.com'],xiaohongshu:['www.xiaohongshu.com','xiaohongshu.com'],zhihu:['www.zhihu.com','zhuanlan.zhihu.com'],bilibili:['www.bilibili.com','search.bilibili.com','player.bilibili.com','passport.bilibili.com']};
export function referenceNavigationAllowed(platform:Platform,raw:string):boolean {try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&hosts[platform]?.includes(u.hostname);}catch{return false;}}
export function platformReferenceSearchUrl(platform:Platform,query:string):string {
 if(!hosts[platform]||typeof query!=='string'||!query.trim()||query.length>150)throw Error('请输入150字以内的参考关键词');
 const q=encodeURIComponent(query.trim());
 // The slash avoids a server redirect to HTTP on a fresh XHS session. Its client
 // router may remove the slash again after loading; compare decoded queries below.
 return platform==='douyin'?`https://www.douyin.com/search/${q}`:platform==='xiaohongshu'?`https://www.xiaohongshu.com/search_result/?keyword=${q}&source=web_search_result_notes`:platform==='zhihu'?`https://www.zhihu.com/search?type=content&q=${q}`:`https://search.bilibili.com/all?keyword=${q}`;
}
/** XHS normalizes spaces, trailing slash and adds type=51 after hydration. */
export function sameReferenceSearch(platform:Platform,current:string,target:string):boolean {
 if(!referenceNavigationAllowed(platform,current))return false;
 if(current===target)return true;
 if(platform!=='xiaohongshu')return false;
 try{const a=new URL(current),b=new URL(target);return a.hostname===b.hostname&&a.pathname.replace(/\/$/,'')===b.pathname.replace(/\/$/,'')&&a.searchParams.get('keyword')===b.searchParams.get('keyword');}catch{return false;}
}
export function parsePlatformReferenceLinks(platform:Platform,rows:unknown):CreativeSearchResult[] {
 if(!Array.isArray(rows))return [];
 const results:CreativeSearchResult[]=[],seen=new Set<string>();
 for(const row of rows.slice(0,400)){
  if(!row||typeof row.url!=='string'||typeof row.title!=='string')continue;
  let raw=row.url;
  try{const u=new URL(raw);if(platform==='douyin'&&u.origin==='https://www.douyin.com'&&/^\d{10,25}$/.test(u.searchParams.get('modal_id')??''))raw=`https://www.douyin.com/video/${u.searchParams.get('modal_id')}`;

  }catch{continue;}
  const url=creativeWorkUrl(raw,platform),title=row.title.trim().slice(0,200);if(!url||!title)continue;
  const identity=new URL(url).pathname.replace(/\/$/,'');if(seen.has(identity))continue;seen.add(identity);
  results.push({url,title,snippet:'来自平台搜索页的可见作品卡片；正文与画面尚未分析。'});
 }
 return results.slice(0,12);
}
export const referenceSearchSnapshotScript=`(()=>({text:document.title+' '+(document.body?.innerText?.slice(0,12000)||''),rows:Array.from(document.querySelectorAll('main a[href], #app .video-list a[href], .bili-video-card a[href], .note-item a[href], .SearchResult-Card a[href], [data-e2e*=search] a[href]')).filter(a=>a.getClientRects().length).map(a=>({url:a.href,title:a.getAttribute('title')||a.innerText||a.getAttribute('aria-label')||a.querySelector('img')?.alt||''})).filter(a=>a.title.trim()).concat(Array.from(document.querySelectorAll('[id^=waterfall_item_]')).filter(e=>e.getClientRects().length&&!e.innerText.startsWith('相关搜索')&&e.querySelector('img')&&/^waterfall_item_[0-9]{10,25}$/.test(e.id)).map(e=>({url:'https://www.douyin.com/'+(e.innerText.includes('图文')?'note/':'video/')+e.id.slice(15),title:e.innerText.slice(0,200)}))).slice(0,400)}))()`;
const windows=new Map<string,BrowserWindow>(),locks=new Set<string>();
const loadedTargets=new WeakMap<BrowserWindow,string>();
onSessionInvalidated(()=>{for(const window of windows.values())if(!window.isDestroyed())window.destroy();windows.clear();});
export function getReferenceWindow(profile:string,platform:Platform,purpose:'search'|'preview'|'read',check:()=>void) {
 if(!profile||!hosts[platform])throw Error('参考平台或工作空间无效');
 const key=profile+':'+platform+':'+purpose;
 let window=windows.get(key);if(window&&!window.isDestroyed())return window;
 window=new BrowserWindow({show:false,width:1100,height:780,title:'Gravity · '+(purpose==='search'?'平台参考搜索':'参考作品'),webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,backgroundThrottling:false,partition:'persist:reference-direct-'+encodeURIComponent(profile+':'+platform)}});
 windows.set(key,window);const current=window;
 const ownerTimer=setInterval(()=>{try{check();}catch{if(!current.isDestroyed())current.destroy();}},1000);ownerTimer.unref();
 current.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 const guard=(e:{preventDefault():void;url?:string},url:string)=>{if(!(purpose==='read'?referenceReadNavigationAllowed(platform,e.url??url):referenceNavigationAllowed(platform,e.url??url)))e.preventDefault();};
 current.webContents.on('will-navigate',guard);
 current.webContents.on('will-redirect',guard);
 current.webContents.on('did-fail-load',(_event,_code,_description,_url,isMainFrame)=>{if(isMainFrame)loadedTargets.delete(current);});
 installReferencePermissions(current.webContents.session);
 current.webContents.session.on('will-download',event=>event.preventDefault());
 current.on('closed',()=>{clearInterval(ownerTimer);if(windows.get(key)===current)windows.delete(key);});
 return current;
}
const getWindow=getReferenceWindow;
async function load(window:BrowserWindow,url:string) {
 let timer:ReturnType<typeof setTimeout>|undefined;
 loadedTargets.delete(window);
 try{await Promise.race([window.loadURL(url),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{if(!window.isDestroyed())window.webContents.stop();reject(Error('平台页面加载超时，请点击“重新推荐具体作品”重试'));},20000);})]);loadedTargets.set(window,url);}
 finally{if(timer)clearTimeout(timer);}
}
export async function openPlatformReference(profile:string,platform:Platform,url:string,check=()=>{}):Promise<void> {
 const source=creativeWorkUrl(url,platform);if(!source)throw Error('请选择当前平台的具体作品');check();
 const window=getWindow(profile,platform,'preview',check);
 const target=(platform==='douyin'&&publicDouyinPlayer(source))||source;
 try{await load(window,target);check();window.show();}catch(error){if(!window.isDestroyed())window.destroy();throw Error(referenceSearchErrorMessage(error,platform));}
}
export async function openPlatformReferenceSearch(profile:string,platform:Platform,query:string,check=()=>{}) {
 check();const window=getWindow(profile,platform,'search',check);try{await load(window,platformReferenceSearchUrl(platform,query));check();window.show();}catch(error){if(!window.isDestroyed())window.show();throw Error(referenceSearchErrorMessage(error,platform));}
}
/** 只读可见网页，不访问平台内部私有接口，不绕过登录或验证码。 */
export async function searchPlatformReferences(profile:string,platform:Platform,query:string,check=()=>{}):Promise<CreativeSearchResult[]> {
 const target=platformReferenceSearchUrl(platform,query);
 const key=profile+':'+platform;if(locks.has(key))throw Error('此平台正在搜索，请稍后重试');locks.add(key);
 let current:BrowserWindow|undefined;
 try{
  check();current=getWindow(profile,platform,'search',check);
  if(loadedTargets.get(current)!==target||!sameReferenceSearch(platform,current.webContents.getURL(),target))await load(current,target);check();
  const end=Date.now()+25000;
  do{
   check();if(current.isDestroyed())throw Error('参考搜索窗口已关闭');
   const state=await current.webContents.executeJavaScript(referenceSearchSnapshotScript);check();
   if(/安全验证|完成验证|确认您不是机器人|访问异常|请求过于频繁|拖动.{0,12}滑块|滑动.{0,12}验证/.test(state.text)||state.text.trim()==='验证码'){current.show();throw Error('平台需要安全验证，请在 Gravity 参考窗口手动完成后重试');}
   const items=parsePlatformReferenceLinks(platform,state.rows);if(items.length){current.hide();return items;}
   if(/扫码登录|登录后.*搜索|登录后.*查看|登录即可|登录后体验完整|注册或登录/.test(state.text)){current.show();throw Error('平台需要登录，请在 Gravity 参考窗口手动登录后重试');}
   if(/没有找到|暂无搜索结果|没有相关结果|未找到相关|暂无相关内容/.test(state.text)){current.hide();return [];}
   await new Promise(resolve=>setTimeout(resolve,500));
  }while(Date.now()<end);
  current.show();throw Error('平台搜索页面尚未返回可读取的作品，请在 Gravity 参考窗口检查页面后重试');
 }catch(error){try{check();}catch(ownerError){if(current&&!current.isDestroyed())current.destroy();throw ownerError;}
  if(current&&!current.isDestroyed())current.show();
  throw Error(referenceSearchErrorMessage(error,platform));}
 finally{locks.delete(key);}
}

/** Read only labeled counters in the official player's interaction bar for this work. */
export async function readDouyinPlayerEvidence(url:string,check:()=>void){
 const target=publicDouyinPlayer(url);
 if(!target)return;
 check();
 const window=new BrowserWindow({show:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,webSecurity:true,backgroundThrottling:false}});
 window.webContents.setAudioMuted(true);
 window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 const guard=(event:{preventDefault():void},next:string)=>{if(next!==target)event.preventDefault();};
 window.webContents.on('will-navigate',guard);
 window.webContents.on('will-redirect',guard);
 try{
  await load(window,target);
  const end=Date.now()+5000;
  while(Date.now()<end){
   check();
   if(window.webContents.getURL()!==target)return;
   const metrics=await window.webContents.executeJavaScript(`(()=>{
     const bar=document.querySelector('.interaction-bar-wrap'),result={};
     if(!bar||!document.querySelector('video'))return result;
     for(const [name,field] of [['digg','likes'],['comment','comments'],['collect','collects'],['share','shares']]){
       const text=bar.querySelector(':scope > .'+name)?.textContent?.trim().replaceAll(',','');
       const m=text?.match(/^(\\d+(?:\\.\\d+)?)(万|亿)?$/);
       if(m){const n=Math.round(Number(m[1])*(m[2]==='万'?10000:m[2]==='亿'?100000000:1));if(Number.isSafeInteger(n))result[field]=n;}
     }
     return result;
   })()`) as Record<string,number>;
   check();
   if(Object.keys(metrics).length)return {sourceUrl:target,capturedAt:Date.now(),metrics,scope:'抖音官方播放器公开互动数；万、亿按页面显示精度换算。'};
   await new Promise(resolve=>setTimeout(resolve,250));
  }
 }finally{if(!window.isDestroyed())window.destroy();}
}
