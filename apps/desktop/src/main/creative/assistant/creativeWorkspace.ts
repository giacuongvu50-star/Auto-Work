import { researchProduct } from '../../research/product/productBrowserResearch';
import { app, shell } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { apiMode } from '../../apiClient';
import { captureChatMirror, assertChatMirror } from '../../chat/memory/chatMirror';
import { getActiveProfileId, listAssets } from '../../repo';
import { currentProvider, hasRealProvider, NO_PROVIDER_MSG } from '../../llmProvider';
import { checkedAssetPath } from '../../assets/library/assetOpen';
import { secureHandle } from '../../ipcSecurity';
import { assertSessionWork, runSessionWork, onSessionInvalidated } from '../../sessionWork';
import { CreativeWorkspaceService, type MediaResult } from './creativeWorkspaceService';
import type { CreativeWork, CreativeMedia } from '../../../shared/creativeWorkspace';
export function registerCreativeWorkspace(generate:(media:CreativeMedia,workflowStartedAt:number)=>Promise<MediaResult>){
 const services=new Map<string,CreativeWorkspaceService>(),controllers=new Map<string,AbortController>();
 onSessionInvalidated(()=>{for(const c of controllers.values())c.abort();controllers.clear();services.clear();});
 function context(profileId:string){
  const mirror=captureChatMirror(),remote=apiMode();
  const check=()=>{assertSessionWork();if(!profileId||profileId!==getActiveProfileId())throw Error('工作空间已切换');if(remote)assertChatMirror(mirror);};check();
  const key=createHash('sha256').update(JSON.stringify([remote?mirror!.account:'local',profileId])).digest('hex');
  return {key,check,root:join(app.getPath('userData'),'creative-works',key)};
 }
 function service(profileId:string){
  const c=context(profileId);let s=services.get(c.key);
  if(!s){
   s=new CreativeWorkspaceService({research:researchProduct,check:c.check,provider:()=>{if(!hasRealProvider())throw Error(NO_PROVIDER_MSG);return currentProvider();},generate,
    store:{async list(){await mkdir(c.root,{recursive:true,mode:0o700});const rows:CreativeWork[]=[];for(const file of await readdir(c.root)){if(!/^[a-f0-9-]+\.json$/.test(file))continue;const row=JSON.parse(await readFile(join(c.root,file),'utf8'));if(row.id+'.json'!==file||!Array.isArray(row.versions)||!Array.isArray(row.messages)||!Array.isArray(row.media))throw Error('作品文件损坏，请保留文件并联系支持');rows.push(row);}return rows;},
     async save(w){c.check();await mkdir(c.root,{recursive:true,mode:0o700});const temporary=join(c.root,randomUUID()+'.partial');await writeFile(temporary,JSON.stringify(w),{mode:0o600});c.check();await rename(temporary,join(c.root,w.id+'.json'));}
    }});services.set(c.key,s);
  }return {s,c};
 }
 secureHandle('creative-work:list',(_e,p:string)=>runSessionWork(()=>service(p).s.list()));
 secureHandle('creative-work:create',(_e,p:string)=>runSessionWork(()=>service(p).s.create()));
 secureHandle('creative-work:send',(_e,p:string,id:string,revision:number,message:string)=>runSessionWork(async()=>{
  const {s,c}=service(p),key=c.key+':'+id;if(controllers.has(key))throw Error('正在处理本作品');
  const controller=new AbortController();controllers.set(key,controller);const timer=setTimeout(()=>controller.abort('timeout'),120000);
  try{return await s.send(id,revision,message,controller.signal);}finally{clearTimeout(timer);controllers.delete(key);}
 }));
 secureHandle('creative-work:stop',(_e,p:string,id:string)=>{const {key}=context(p);controllers.get(key+':'+id)?.abort('user');});
 secureHandle('creative-work:restore',(_e,p:string,id:string,revision:number,versionId:string)=>runSessionWork(()=>service(p).s.restore(id,revision,versionId)));
 secureHandle('creative-work:generate',(_e,p:string,id:string,revision:number,mediaId:string)=>runSessionWork(()=>service(p).s.generate(id,revision,mediaId)));
 secureHandle('creative-work:open-media',(_e,p:string,id:string,mediaId:string)=>runSessionWork(async()=>{
  const {s,c}=service(p),work=(await s.list()).find(w=>w.id===id),media=work?.media.find(m=>m.id===mediaId&&m.state==='succeeded');
  if(!media?.assetId)throw Error('没有可查看的生成结果');const asset=(await listAssets()).find(a=>a.id===media.assetId&&a.profileId===p&&!a.deletedAt);c.check();
  if(!asset?.filePath)throw Error('素材不可用');const path=await checkedAssetPath(join(app.getPath('userData'),'assets',p),asset.filePath);c.check();const error=await shell.openPath(path);if(error)throw Error(error);
 }));
}
