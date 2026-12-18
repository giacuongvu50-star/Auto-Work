import { BrowserWindow } from 'electron';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateImageCard, imageCardDisplayPoints, type ImageCardCopy } from '@gravity/core';
const escape=(value:string)=>value.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]!);
/** Exact copy is typeset separately; legacy artwork-only cards retain their layout. */
export function imageCardHtml(value:ImageCardCopy,portrait=false,artDataUrl?:string):string {
  const card=validateImageCard(value);
  const points=imageCardDisplayPoints(card);
  if(!artDataUrl || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(artDataUrl))throw new Error('中文配图需要有效的插画，请重新生成');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>
  *{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;background:#fffaf3;color:#292333;font-family:"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif}
  main{height:100vh;padding:${portrait?'76px 64px 40px':'64px 76px 36px'};display:flex;flex-direction:column;gap:28px;overflow:hidden}
  header{flex:none}h1{margin:0;max-width:${portrait?'100%':'1300px'};font-size:${portrait?'68px':'72px'};font-weight:750;line-height:1.35;letter-spacing:-1px;overflow-wrap:anywhere}
  .takeaway{margin:20px 0 0;max-width:1300px;font-size:${portrait?'34px':'36px'};line-height:1.5;color:#5e456d;overflow-wrap:anywhere}
  .art{flex:1;min-height:0;width:100%;display:flex;align-items:center;justify-content:center;overflow:hidden}.art img{display:block;width:100%;height:100%;object-fit:contain;object-position:${points.length?'top':'center'}}
  .points{flex:none;display:grid;grid-template-columns:repeat(${points.length>3?'2':'1'},minmax(0,1fr));gap:12px 20px;padding:0;margin:0;list-style:none;font-size:${portrait?'38':'32'}px;line-height:1.5}.points li{display:flex;gap:14px;overflow-wrap:anywhere;padding:14px 18px;background:#f0eaf1;border-radius:10px}.points b{color:#5e456d;flex:none}.points span{min-width:0}
  </style><main><header><h1>${escape(card.heading)}</h1><p class="takeaway">${escape(card.takeaway)}</p></header>${points.length ? `<ol class="points">${points.map((point,index)=>`<li><b>${index+1}</b><span>${escape(point)}</span></li>`).join('')}</ol>` : ''}<div class="art"><img alt="" src="${artDataUrl}"></div></main></html>`;
}
export async function renderImageCard(card:ImageCardCopy,portrait=false,artDataUrl?:string):Promise<Uint8Array> {
 const html=imageCardHtml(card,portrait,artDataUrl),width=portrait?1080:1600,height=portrait?1920:1200;
 return renderCardDocument(html,width,height);
}
export async function renderCardDocument(html:string,width:number,height:number,note=false):Promise<Uint8Array>{
 const directory=await mkdtemp(join(tmpdir(),'gravity-image-card-'));
 let window:BrowserWindow|undefined;
 try {
  // Generated artwork can exceed Chromium's navigation URL limit. Keep the
  // embedded image in a private temporary document, never in the page URL.
  const documentPath=join(directory,'card.html');
  await writeFile(documentPath,html,{encoding:'utf8',mode:0o600});
  window=new BrowserWindow({show:false,width,height,...(note?{enableLargerThanScreen:true,frame:false}:{}),useContentSize:true,webPreferences:{...(note?{partition:"note-render"}:{}),offscreen:true,sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false}});
  if(note)window.setContentSize(width,height);
  await window.loadFile(documentPath);
  if(note){
    const viewport=await window.webContents.executeJavaScript('[innerWidth,innerHeight]');
    if(Math.abs(viewport[0]-width)>1||Math.abs(viewport[1]-height)>1)throw Error('图文视口尺寸异常 '+viewport);
  }
  await window.webContents.executeJavaScript("Promise.all([document.fonts.ready, ...Array.from(document.images).map(img => img.decode())]).then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))");
  if(!note)await window.webContents.executeJavaScript(`for(let size=72;size>=46;size-=2){const header=document.querySelector('header');if(header.clientHeight<innerHeight*.32)break;document.querySelector('h1').style.fontSize=size+'px';document.querySelector('.takeaway').style.fontSize=Math.max(26,size/2)+'px';}`);
  const overflow=await window.webContents.executeJavaScript(note?`Array.from(document.querySelectorAll('.quote')).some(el=>el.scrollHeight>el.clientHeight+1) || document.querySelector('main').scrollHeight>1441 || document.querySelector('main').scrollWidth>1081 || document.querySelector('.art').clientHeight<470 || document.querySelector('footer').getBoundingClientRect().bottom>1440`:`Array.from(document.querySelectorAll('main,h1,.takeaway,.points,.points li')).some(el=>el.scrollHeight>el.clientHeight+8 || el.scrollWidth>el.clientWidth+8) || document.querySelector('.art').clientHeight<innerHeight*.50`);
  if(overflow)throw new Error('标题或观点过长，请精简文字，让插画成为主体');
  const shot=await window.webContents.capturePage();
  if(note&&shot.isEmpty())throw Error('无法生成图片预览');
  if(!note)return shot.toPNG();
  const result=shot.resize({width,height,quality:'best'});
  return result.toPNG({scaleFactor:1});
 }finally{
  try {if(window && !window.isDestroyed())window.destroy();}
  finally {await rm(directory,{recursive:true,force:true});}
 }
}
