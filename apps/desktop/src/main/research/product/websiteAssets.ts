import {emitToRenderer} from '../../events';
import { app, BrowserWindow, session } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Asset } from '@gravity/core';
import { getActiveProfile, getActiveProfileId, listAssets, addAsset } from '../../repo';
import { assertSessionWork, onSessionInvalidated } from '../../sessionWork';
import { readPublicReference, referenceUrl, mediaExtension } from '../references/creativeReferenceDownload';

type Candidate = { id:string; title:string; type:'image'|'video'|'text'; source:string;
  preview?:string; description?:string; bytes?:Buffer; ext?:string };
type Scan = { profileId:string; url:string; items:Candidate[]; expires:number };
const MAX = 6 * 1024 * 1024;
const hash = (data:string|Buffer) => createHash('sha256').update(data).digest('hex').slice(0,24);
function publicPage(raw:string) {
  const url=referenceUrl(raw);
  url.hash='';
  if (/token|password|signature|api_key|auth_code/i.test(url.search)) throw Error('请将产品网址改为公开的官网地址');
  return url.href;
}

async function scope(id:string) {
  const p=await getActiveProfile();
  assertSessionWork();
  if (!p || p.id!==id || p.kind!=='product' || !p.url || !/^[\w-]+$/.test(id)) throw Error('请先为当前产品保存官网地址');
  return publicPage(p.url);
}

// Render public markup in an isolated, script-free session. Every resource uses the
// same DNS-pinned, size-bounded reader as reference imports. Never use account cookies.
async function collect(profileId:string,url:string):Promise<Scan> {
  const root=await readPublicReference(url,2*1024*1024,0,undefined,12000);
  if (!root.type.includes('html')) throw Error('网址未返回公开网页');
  const origin=new URL(root.url).origin;
  const partition=session.fromPartition('site-'+randomUUID(),{cache:false});
  partition.setPermissionRequestHandler((_c,_p,done)=>done(false));
  partition.on('will-download',e=>e.preventDefault());
  const win=new BrowserWindow({show:false,width:1360,height:885,useContentSize:true,
    webPreferences:{session:partition,sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false}});
  const wc=win.webContents;
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate',e=>e.preventDefault());
  const policy="default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; base-uri 'none'; form-action 'none'";
  const files=new Map<string,Buffer>();
  let budget=22*1024*1024,requests=0;
  const handle=async(req:Request)=>{
    const deny=()=>new Response(null,{status:403});
    if(req.method!=='GET'||new URL(req.url).origin!==origin)return deny();
    if(req.url===root.url) return new Response(new Uint8Array(root.bytes),{headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':policy}});
    if(++requests>28||budget<=0)return deny();
    try {
      const f=await readPublicReference(req.url,MAX,0,undefined,6500);
      if (new URL(f.url).origin!==origin || !/^(image\/|font\/|text\/css)/i.test(f.type) || (budget-=f.bytes.length)<0) return deny();
      if(f.type.startsWith('image/'))files.set(req.url,f.bytes);
      return new Response(new Uint8Array(f.bytes),{headers:{'Content-Type':f.type,'X-Content-Type-Options':'nosniff'}});
    }catch{return deny()}
  };
  const proto=new URL(root.url).protocol.slice(0,-1);
  const timer=setTimeout(()=>{if(!win.isDestroyed())win.destroy()},22000);
  try {
    partition.protocol.handle(proto,handle);
    partition.protocol.handle(proto==='https'?'http':'https',()=>new Response(null,{status:403}));
    await win.loadURL(root.url);
    await new Promise(r=>setTimeout(r,350));
    const page=await wc.executeJavaScript(`(() => {
      const attr=(s,a)=>document.querySelector(s)?.getAttribute(a)||'';
      const link=s=>attr(s,'href');
      const meta=s=>attr(s,'content');
      const pics=[...document.images].filter(x=>x.naturalWidth>=180||/logo/i.test(x.alt+x.src)).map(x=>[x.currentSrc||x.src,/logo|[-_]mark[.]/i.test(x.src)?'品牌标志':x.alt||'官网配图']);
      return {text:[document.title,meta('meta[name=description]'),document.body.innerText.slice(0,1800)].filter(Boolean).join('\\n'),
        pics:[[link('link[rel~=icon]'),'品牌标志'],[meta('meta[property="og:image"]'),'官网分享图'],...pics].filter(x=>x[0]).slice(0,12),
        videos:[...document.querySelectorAll('video[src],video source[src],meta[property="og:video"]')].map(v=>v.src||v.content).slice(0,3),
        colors:[...new Set([...document.querySelectorAll('button,a,h1,h2,header,main,section')].flatMap(x=>{const s=getComputedStyle(x);return [s.color,s.backgroundColor]}).filter(c=>c.startsWith('rgb(')))].slice(0,6),
        height:document.body.scrollHeight};
    })()`) as {text:string;pics:string[][];videos:string[];colors:string[];height:number};
    const items:Candidate[]=[];
    const add=(item:Candidate)=>{if(!items.some(a=>a.id===item.id))items.push(item)};
    const text=(title:string,description:string)=>{if(description.trim())add({id:hash(description),title,type:'text',description,source:root.url})};
    const image=async(title:string,source:string,bytes:Buffer,description?:string)=>{
      if(!mediaExtension(bytes,'image'))return;
      const pic=sharp(bytes,{limitInputPixels:24000000}).rotate();
      const result=await pic.resize(2200,2200,{fit:'inside',withoutEnlargement:true}).png().toBuffer();
      const thumb=await sharp(result).resize(280,160,{fit:'inside'}).png().toBuffer();
      if(result.length<=12*1024*1024)add({title,source,description,id:hash(result),type:'image',ext:'.png',bytes:result,preview:'data:image/png;base64,'+thumb.toString('base64')});
    };
    text('官网产品介绍',page.text.trim());
    text('官网界面配色',page.colors.map(c=>'#'+(c.match(/\d+/g)??[]).map(n=>Number(n).toString(16).padStart(2,'0')).join('')).join('  '));
    if(page.text.length>50){
      for(const [i,y] of [0,780,1560].entries()){
        if(i && page.height<y+300)break;
        await wc.executeJavaScript('window.scrollTo(0,'+y+')');
        await new Promise(r=>setTimeout(r,170));
        const caption=await wc.executeJavaScript(`[...document.querySelectorAll('h1,h2,h3,p,button,li')].filter(e=>{
          const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.top<innerHeight&&r.bottom>0
        }).map(e=>e.innerText).join(' ').slice(0,500)`);
        const shot=await wc.capturePage();
        if(!shot.isEmpty())await image(i?'官网场景截图 '+i:'官网首页截图',root.url,shot.toPNG(),caption);
      }
    }
    await Promise.all(page.pics.map(async ([src,label])=>{
      try{
        const u=referenceUrl(new URL(src,root.url).href);
        if(u.origin!==origin)return;
        const bytes=files.get(u.href)??(await readPublicReference(u.href,MAX,0,undefined,6000)).bytes;
        await image(label.slice(0,60),u.href,bytes);
      }catch{ /* A broken thumbnail should not discard the entire scan. */ }
    }));
    for(const src of page.videos)try{
      const u=referenceUrl(new URL(src,root.url).href);
      if(u.origin===origin)add({title:'官网视频',source:u.href,type:'video',id:hash(u.href)});
    }catch{ /* skip streams and invalid addresses */ }
    if(!items.length)throw Error('页面没有可采集的公开素材，可手动添加素材');
    return {profileId,url,items,expires:Date.now()+30*60000};
  }finally{
    clearTimeout(timer);
    if(!win.isDestroyed())win.destroy();
    partition.protocol.unhandle(proto);
    partition.protocol.unhandle(proto==='https'?'http':'https');
  }
}

// Animated banners and font rendering can change the pixels between two visits.
function alreadySaved(saved:Asset[],id:string,item:Pick<Candidate,'id'|'title'|'source'>){
  return saved.some(a=>a.profileId===id && (a.tags.includes('site-id:'+item.id) ||
    (a.tags.includes('官网素材') && /^官网(首页截图|场景截图 [12])$/.test(item.title)
      && a.title===item.title && a.body?.split('\n').at(-1)==='来源 '+item.source)));
}


// One pending product at a time. Never persist a page under an unrelated profile.
let staged: Scan | undefined;
onSessionInvalidated(() => { staged=undefined; });

function matchesSite(profileUrl:string, page:string){
  const a=new URL(publicPage(profileUrl)),b=new URL(publicPage(page));
  return a.origin===b.origin && (a.pathname==='/' || a.pathname.replace(/\/$/,'')===b.pathname.replace(/\/$/,''));
}

export async function beginProductAssets(raw:string){
  const profile=await getActiveProfile();
  assertSessionWork();
  if(profile && profile.kind!=='product')return null;
  const url=publicPage(raw);
  if(profile?.url && profile.setupStatus!=='pending' && !matchesSite(profile.url,url))return null;
  return collect(profile?.id??'',url);
}

export async function finishProductAssets(scan:Scan|null,signal?:AbortSignal){
  if(!scan)return '';
  assertSessionWork();
  signal?.throwIfAborted();
  const profile=await getActiveProfile();
  if((profile?.id??'')!==scan.profileId || (profile&&profile.kind!=='product'))return '';
  if(!profile?.url||profile.setupStatus==='pending'){
    staged=scan;
    return '已采集 '+scan.items.length+' 项官网素材，保存产品档案后自动入库';
  }
  if(!matchesSite(profile.url,scan.url))return '';
  return saveScan(scan,profile.id,publicPage(profile.url),signal);
}

export function stagedWebsite(id?:string){
  if(staged&&staged.expires>Date.now()&&staged.profileId===(id??''))return staged.url;
}

export async function saveStagedWebsite(id:string,previousId?:string){
  const scan=staged;
  if(!scan||!stagedWebsite(previousId))return '';
  const url=await scope(id);
  if(!matchesSite(url,scan.url))return '';
  staged=undefined;
  return saveScan(scan,id,url);
}

export async function syncWebsite(id:string){
  const url=await scope(id);
  return saveScan(await collect(id,url),id,url);
}

async function saveScan(scan:Scan,id:string,url:string,signal?:AbortSignal){
  const check=async()=>{
    signal?.throwIfAborted();
    assertSessionWork();
    if(getActiveProfileId()!==id||await scope(id)!==url)throw Error('产品已切换，采集已停止');
    signal?.throwIfAborted();
    assertSessionWork();
  };
  await check();
  const dir=join(app.getPath('userData'),'assets',id,'website');
  const saved=await listAssets('real');
  let count=0,failed=0;
  for(const item of scan.items){
    if(alreadySaved(saved,id,item))continue;
    await check();
    try{
      let bytes=item.bytes,ext=item.ext;
      if(item.type==='video'){
        const f=await readPublicReference(item.source,40*1024*1024,0,undefined,25000);
        bytes=f.bytes;ext=mediaExtension(bytes,'video')??undefined;
        if(!ext)throw Error('视频格式不支持');
      }
      await check();
      const assetId='web_'+hash(id+item.id);
      const filePath=bytes&&ext?join(dir,assetId+ext):undefined;
      if(filePath&&bytes){await mkdir(dir,{recursive:true});await writeFile(filePath,bytes)}
      await check();
      const asset:Asset={id:assetId,profileId:id,kind:'real',title:item.title,type:item.type,filePath,
        body:[item.description,'来源 '+item.source].filter(Boolean).join('\n'),tags:['官网素材','site-id:'+item.id],createdAt:Date.now()};
      if((await addAsset(asset)).inserted)count++;
    }catch{await check();failed++}
  }
  const message='官网素材新增 '+count+' 项，已存在 '+(scan.items.length-count-failed)+' 项'+(failed?'，失败 '+failed+' 项':'');
  emitToRenderer('assets:website-synced',{id,message});
  return message;
}
