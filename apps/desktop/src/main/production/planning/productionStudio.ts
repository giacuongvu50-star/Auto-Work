import {app} from 'electron';
import {randomUUID} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import sharp from 'sharp';
import {latestDirecting,parseProductionDirecting,parseProductionCharacter,draftProductionDirecting,directingFramePrompt,directingFrameSignature,type Asset,type DirectingRecord} from '@gravity/core';
import {getActiveProfileId,getPlanTask,listAssets,addAsset} from '../../repo';
import {checkedAssetPath} from '../../assets/library/assetOpen';
import {secureHandle} from '../../ipcSecurity';
import {runSessionWork,assertSessionWork} from '../../sessionWork';
import {draftTaskError} from '../../agent/draftTaskGuard';
import {currentProvider,hasRealProvider,NO_PROVIDER_MSG} from '../../llmProvider';
import {productionRequest} from '../workflow/productionApi';
export type FrameGenerator=(input:{taskId:string;prompt:string;aspectRatio:'9:16'|'16:9'},referenceDataUrl?:string)=>Promise<{ok:boolean;assetId?:string;placeholder?:boolean;error?:string}>;
const locks=new Set<string>();
async function context(taskId:string){
 assertSessionWork();const profileId=getActiveProfileId(),task=await getPlanTask(taskId);
 if(!profileId||!task||task.profileId&&task.profileId!==profileId||task.format!=='video_script')throw Error('请选择当前工作空间的视频任务');
 const issue=await draftTaskError(task);if(issue)throw Error(issue);
 const check=()=>{assertSessionWork();if(profileId!==getActiveProfileId())throw Error('工作空间已切换，未保存');};
 const assets=await listAssets();check();return {profileId,task,assets,check};
}
function images(assets:Asset[],profileId:string){return assets.filter(a=>a.profileId===profileId&&!a.deletedAt&&a.type==='image'&&a.filePath&&!a.tags.includes('placeholder'));}
export async function productionCharacterImage(taskId:string,assetId:string):Promise<string>{
 const c=await context(taskId),asset=images(c.assets,c.profileId).find(a=>a.id===assetId);if(!asset)throw Error('人物参考图不可用，请重新选择');
 const path=await checkedAssetPath(join(app.getPath('userData'),'assets',c.profileId),asset.filePath);
 if((await stat(path)).size>20*1024*1024)throw Error("人物参考图请控制在20MB以内");
 const data=await sharp(await readFile(path),{limitInputPixels:40000000}).rotate().resize({width:1280,height:1280,fit:'inside',withoutEnlargement:true}).jpeg({quality:85}).toBuffer();c.check();
 return 'data:image/jpeg;base64,'+data.toString('base64');
}
async function write(c:Awaited<ReturnType<typeof context>>,record:Omit<DirectingRecord,'revision'>){
 c.check();const id='directing_'+randomUUID(),previous=latestDirecting(c.assets,c.profileId,c.task.id);
 const previousAsset=c.assets.find(a=>a.id===previous?.revision);
 await addAsset({id,profileId:c.profileId,taskId:c.task.id,kind:'real',type:'text',title:'人物与剧本',body:JSON.stringify(record),tags:['production-directing'],createdAt:Math.max(Date.now(),(previousAsset?.createdAt??0)+1)});c.check();return {...record,revision:id};
}
export function registerProductionStudioIpc(generateFrame:FrameGenerator){
 const run=(taskId:string,fn:()=>Promise<unknown>)=>runSessionWork(async()=>{const key=getActiveProfileId()+':'+taskId;if(locks.has(key))throw Error('正在处理人物与剧本，请稍候');locks.add(key);try{return await fn();}finally{locks.delete(key);}});
 secureHandle('production-studio:state',(_e,taskId:string)=>run(taskId,async()=>{
  const c=await context(taskId);const library=c.assets.filter(a=>a.profileId===c.profileId&&!a.deletedAt&&a.tags.includes('production-character')).flatMap(a=>{try{return [parseProductionCharacter(JSON.parse(a.body??''))];}catch{return [];}});
  return {record:latestDirecting(c.assets,c.profileId,taskId),characters:library,images:images(c.assets,c.profileId).map(a=>({id:a.id,title:a.title,filePath:a.filePath}))};
 }));
 secureHandle('production-studio:save',(_e,taskId:string,revision:string|null,input:unknown)=>run(taskId,async()=>{
  const c=await context(taskId),old=latestDirecting(c.assets,c.profileId,taskId);if((old?.revision??null)!==revision)throw Error('剧本已更新，请重新读取后再保存');
  const plan=parseProductionDirecting(input),ids=new Set(images(c.assets,c.profileId).map(a=>a.id));
  if(plan.characters.some(ch=>ch.referenceAssetId&&!ids.has(ch.referenceAssetId)))throw Error('人物参考图已删除或不属于当前工作空间');
  return write(c,{plan,previews:old?.previews??{}});
 }));
 secureHandle('production-studio:character',(_e,taskId:string,input:unknown)=>run(taskId,async()=>{
  const c=await context(taskId),character=parseProductionCharacter(input);if(character.referenceAssetId&&!images(c.assets,c.profileId).some(a=>a.id===character.referenceAssetId))throw Error('人物参考图不可用');
  const saved={...character,id:'character_'+randomUUID()};
  await addAsset({id:saved.id,profileId:c.profileId,kind:'real',type:'text',title:saved.name,body:JSON.stringify(saved),tags:['production-character'],createdAt:Date.now()});c.check();return saved;
 }));
 secureHandle('production-studio:draft',(_e,taskId:string,intent:string,input:unknown,scriptType?:'story'|'demo')=>run(taskId,async()=>{
  const c=await context(taskId);
  if(scriptType==='story'){
    const result=await productionRequest('story-directing',{taskId,intent,plan:parseProductionDirecting(input)});
    c.check();return parseProductionDirecting(result);
  }
  if(!hasRealProvider())throw Error(NO_PROVIDER_MSG);
  const result=await draftProductionDirecting(currentProvider(),intent,parseProductionDirecting(input),AbortSignal.timeout(150000));c.check();return result;
 }));
 secureHandle('production-studio:frame',(_e,taskId:string,revision:string,shotId:string,ratio:'9:16'|'16:9')=>run(taskId,async()=>{
  if(!['9:16','16:9'].includes(ratio))throw Error('画幅无效');
  const c=await context(taskId),record=latestDirecting(c.assets,c.profileId,taskId);if(!record||record.revision!==revision)throw Error('请先保存最新分镜');
  const shot=record.plan.shots.find(s=>s.id===shotId);if(!shot)throw Error('分镜不存在，请重新读取');
  const signature=directingFrameSignature(record.plan,shot,ratio),ref=record.plan.characters.find(ch=>ch.referenceAssetId)?.referenceAssetId;
  const referenceData=ref?await productionCharacterImage(taskId,ref):undefined;c.check();
  const result=await generateFrame({taskId,prompt:directingFramePrompt(record.plan,shot),aspectRatio:ratio},referenceData);c.check();
  if(!result.ok||!result.assetId||result.placeholder)throw Error(result.error??'图片服务未返回真实预览，请检查图片服务设置');
  const latest=await context(taskId);if(latestDirecting(latest.assets,c.profileId,taskId)?.revision!==revision)throw Error('分镜已变更，生成图保留在素材库，未替换当前预览');
  const next=await write(latest,{plan:record.plan,previews:{...record.previews,[shot.id]:{assetId:result.assetId,signature}}});return next;
 }));
}
