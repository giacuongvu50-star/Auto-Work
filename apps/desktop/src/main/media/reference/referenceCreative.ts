import {nameIndependentCreationFromIntent} from '../../repo';
import {getMiniMaxAccess as getMiniMaxKey} from '../providers/minimaxAccess';
import {minimaxFetch} from '../providers/minimaxTransport';
import { captureReferencePlayback } from './referencePlaybackCapture';
import { recordReferencePlayback } from './referencePlaybackRecording';
import { playbackReference, playbackReferenceVisionPrompt } from '@gravity/core';
import { referenceVideoPreview } from './referenceVideoPreview';
import { CREATIVE_INTENT_TAG, readCreativeIntent, creativeIntentContext, growthExperimentContext } from '@gravity/core';
import {creativeImageBrief,assertCreativeImageDelivery,type CreativeImageBrief,type PlanTask} from '@gravity/core';
import { creativeRepairPrompt, recoverCreativeResult, type CreativeRecoveryHooks } from '@gravity/core';
import { CREATIVE_MATERIAL_POOL_LIMIT } from '@gravity/core';
import { creativeDocument, readDocumentSelection, validateDocumentSelection, documentSelectionTag, documentEvidence } from '../../creative/materials/creativeDocuments';
import { renderDocumentPages } from '../../assets/library/documentPages';
import { readMaterialSelection, validateMaterialSelection, materialSelectionTag, selectableMaterial } from '../../creative/materials/creativeMaterialSelection';
import {searchPlatformReferences,openPlatformReferenceSearch,openPlatformReference} from '../../research/references/platformReferenceSearch';
import { registerCreativeConversationIpc } from '../../creative/assistant/creativeConversation';
import { registerCreativeWorksIpc, readCreativeWorkChoice } from '../../creative/drafts/creativeWorks';
import { accountKnowledge, retrieveAccountKnowledge } from '@gravity/core';
import { registerCreativeHotlistIpc, readCreativeHotEvidence } from '../../research/topics/creativeHotlists';
import type { CreativeHotEvidence, CreativeWorkChoice } from '@gravity/core';
import { parseCreativeGuidance, type CreativeGuidance } from '@gravity/core';
import { fitCreativePlan } from '../../creative/drafts/creativeLayout';
import { previewCreativeDraft } from '../../creative/drafts/creativeDraftPreview';
import { app, dialog, nativeImage } from 'electron';
import { copyFileSync, mkdirSync, statSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { genId, creativeWorkspace, creativeVisionPrompt, parseCreativeAnalysis, planReferenceCreative, parseCreativePlan, type Asset, type CreativeKind, type CreativeAnalysis, type CreativePlan } from '@gravity/core';
import { secureHandle } from '../../ipcSecurity';
import { getActiveProfile, getActiveProfileId, getPlanTask, listAssets, addAsset, getContent, updateContent, saveContent, setTaskStatus } from '../../repo';
import { draftTaskError } from '../../agent/draftTaskGuard';
import { checkedAssetPath } from '../../assets/library/assetOpen';
import { trackGeneration } from '../usage/generationActivity';
import { assertSessionWork, runSessionWork } from '../../sessionWork';
import { currentProvider, hasRealProvider, NO_PROVIDER_MSG } from '../../llmProvider';

import { emitToRenderer } from '../../events';
import { sampleCreativeMedia, renderReferenceCreative, videoDuration, creativeImageData } from './referenceCreativeRender';
import { loadVideoQuota, VIDEO_QUOTA_SPEC } from '../usage/videoQuota';
import { videosUsedToday, recordVideoUsage } from '../video/videoSettings';
import { quotaExceededMessage } from '../usage/dailyQuota';
import { sharedReferenceUrl } from '../../research/references/creativeReferenceDownload';
import { downloadTaskReference } from '../../research/references/creativeReferenceBrowser';

export interface CreativeDraft {
  creativeContext?: string;
  imageBrief?: CreativeImageBrief; documentSelection?: string[]; materialSelection?: string[]; id: string; taskId: string; kind: CreativeKind; topic: string; mode?: 'original' | 'reference'; referenceId?: string;
  workChoice?: CreativeWorkChoice; hotEvidence?: CreativeHotEvidence; guidance?: CreativeGuidance; recommendationReason?: string; analysis?: CreativeAnalysis; automationNotes?:string[]; materialIds: string[]; fingerprints: Record<string,string>; plan: CreativePlan;
}
export interface CreativeState {
  workspace?:ReturnType<typeof creativeWorkspace>;
  intent?:string;
  imageBrief?: CreativeImageBrief; topicEvidence?: import('@gravity/core').TopicDiscoveryEvidence; legacyHotEvidence?: CreativeHotEvidence; legacyHotError?:string;
  documents?: Asset[]; selectedDocumentIds?: string[]; selectedMaterialIds?: string[]; reflection?: string; accountGuidance?: CreativeGuidance; guidance?: CreativeGuidance; references: Asset[]; materials: Asset[]; drafts: CreativeDraft[];
  outputs: Asset[]; reviews: Asset[];
}
const locks = new Set<string>();
const root = (profileId: string) => join(app.getPath('userData'),'assets',profileId);
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const media = (a: Asset) => ['image','screenshot','video'].includes(a.type) && !!a.filePath && !a.tags?.includes('placeholder');
async function context(taskId: string, kind: CreativeKind) {
  if (!['image','video'].includes(kind) || typeof taskId !== 'string') throw new Error('请选择图片或视频任务');
  const profileId = getActiveProfileId(), task = await getPlanTask(taskId);
  if (!profileId || !task || (kind==='video') !== (task.format==='video_script')) throw new Error('请选择当前工作空间内对应类型的任务');
  const error = await draftTaskError(task); if (error) throw new Error(error);
  const check = () => { assertSessionWork(); if (getActiveProfileId()!==profileId) throw new Error('工作空间已切换，请返回原任务查看'); };
  check(); return { profileId, task, check };
}
async function scoped<T>(taskId: string, kind: CreativeKind, work: (c: Awaited<ReturnType<typeof context>>) => Promise<T>) {
  const c = await context(taskId,kind), key = c.profileId+':'+taskId;
  if (locks.has(key)) throw new Error('此任务正在处理，请等待当前步骤完成');
  locks.add(key); try { return await work(c); } finally { locks.delete(key); }
}
export async function visionJson(key: string, data: string, prompt: string): Promise<string> {
  const r = await minimaxFetch(key,'https://api.minimaxi.com/v1/coding_plan/vlm',{method:'POST',signal:AbortSignal.timeout(90000),headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify({image_url:data,prompt})});
  if (!r.ok) throw new Error('参考视觉分析服务不可用，请检查 MiniMax 图片理解权限或稍后重试');
  const body = await r.json() as { content?: string; base_resp?: {status_code?: number} };
  if (body.base_resp?.status_code || !body.content) throw new Error('视觉分析未返回有效结果，不能跳过拆解生成');
  return body.content;
}
export async function vision(key:string,data:string,prompt:string,hooks:CreativeRecoveryHooks={}):Promise<CreativeAnalysis> {
  return recoverCreativeResult('analysis',async repair=>({content:await visionJson(key,data,prompt+(repair?'\n'+creativeRepairPrompt(repair):''))}),parseCreativeAnalysis,hooks);
}
function draftFrom(asset: Asset): CreativeDraft {
  try { const d = JSON.parse(asset.body ?? ''); if(d.id!==asset.id||d.taskId!==asset.taskId||!Array.isArray(d.materialIds))throw new Error(); return d; }
  catch { throw new Error('制作单损坏，请重新拆解'); }
}
async function resolveDraft(id: string, taskId: string, kind: CreativeKind, assets: Asset[]) {
  if(!/^[a-zA-Z0-9_-]+$/.test(id))throw new Error('制作单编号无效');
  const a = assets.find(a=>a.id===id&&a.taskId===taskId&&a.tags?.includes('creative-draft'));
  if (!a) throw new Error('制作单不存在，请重新拆解');
  const d = draftFrom(a); if (d.kind!==kind) throw new Error('制作单类型不匹配');
  parseCreativePlan(JSON.stringify(d.plan),kind,d.materialIds); return d;
}
async function saveMaterialSelection(taskId: string, kind: CreativeKind, ids: string[], assets: Asset[], documentIds?: string[]) {
  const selected = validateMaterialSelection(ids, assets);
  const documents = validateDocumentSelection(documentIds??readDocumentSelection(assets,taskId,kind),assets);
  const createdAt = Math.max(Date.now(), ...assets.filter(a => a.taskId === taskId && (a.tags?.includes(materialSelectionTag(kind))||a.tags?.includes(documentSelectionTag(kind)))).map(a => a.createdAt + 1));
  await addAsset({ id: genId('selection'), taskId, kind: 'real', type: 'text', title: '本次创作的素材关联',
    body: JSON.stringify({media:selected,documents}), tags: [materialSelectionTag(kind)], createdAt });
}
export async function taskImageBrief(task:PlanTask):Promise<CreativeImageBrief|undefined>{
  return creativeImageBrief(task,task.contentId?await getContent(task.contentId):undefined);
}
async function verifiedOutputPages(output:Asset,draft:CreativeDraft,assets:Asset[],profileId:string):Promise<Asset[]>{
  const meta=JSON.parse(output.body??'{}');
  const entries=meta.pages??[{assetId:output.id,sha256:meta.sha256}];
  const count=draft.plan.imageDelivery?.count??1;
  if(!Array.isArray(entries)||entries.length!==count||new Set(entries.map((p:any)=>p.assetId)).size!==count||entries[0]?.assetId!==output.id)throw Error('成品张数不完整，请重新制作全部图片');
  const pages:Asset[]=[];
  for(const entry of entries){
    const page=assets.find(a=>a.id===entry.assetId&&a.taskId===draft.taskId&&a.type===draft.kind&&a.tags?.includes('creative-output'));
    if(!page)throw Error('成品页面缺失，请重新制作');
    const path=await checkedAssetPath(root(profileId),page.filePath);
    if(hash(path)!==entry.sha256)throw Error('成品文件已改变，请重新生成后验收');
    pages.push(page);
  }
  return pages;
}
export function registerReferenceCreativeIpc() {
  registerCreativeHotlistIpc();
  registerCreativeWorksIpc(readCreativeGuidance, fetchReferenceCreative);
  registerCreativeConversationIpc(readCreativeGuidance, (taskId, kind, value, expected) => scoped(taskId, kind, async c => {
    const assets = await listAssets(); c.check();
    if (JSON.stringify(readCreativeGuidance(assets, taskId, kind)) !== JSON.stringify(expected)) throw Error('创作方向已改变，请重新载入对话');
    const guidance = parseCreativeGuidance(value);
    if (guidance.platform !== c.task.channel) throw Error('创作平台与任务不一致');
    const createdAt = Math.max(Date.now(), ...assets.filter(a => a.taskId === taskId && a.tags?.includes('creative-guidance')).map(a => a.createdAt + 1));
    await addAsset({ id: genId('guide'), taskId, kind: 'real', type: 'text', title: '对话确认的创作方向', body: JSON.stringify(guidance), profileId: c.profileId, tags: ['creative-guidance', kind], createdAt });
    c.check(); return guidance;
  }));
  secureHandle('creative:saveReflection',(_e,taskId:string,kind:CreativeKind,note:unknown)=>scoped(taskId,kind,async c=>{
    if(typeof note!=='string'||!note.trim()||note.length>2000)throw Error('请填写2000字以内的复盘');
    await addAsset({id:genId('reflection'),taskId,kind:'real',type:'text',title:'用户填写的创作复盘',body:note.trim(),profileId:c.profileId,tags:['creative-reflection',kind],createdAt:Date.now()});c.check();
  }));
  secureHandle('creative:saveGuidance',(_e,taskId:string,kind:CreativeKind,value:unknown)=>scoped(taskId,kind,async c=>{
    const guidance=parseCreativeGuidance(value);
    if(guidance.platform!==c.task.channel)throw Error('创作平台需与任务平台一致，请先在任务中调整平台');
    await addAsset({id:genId('guide'),taskId,kind:'real',type:'text',title:'已确认创作方向',body:JSON.stringify(guidance),profileId:c.profileId,tags:['creative-guidance',kind],createdAt:Date.now()});
    c.check();return guidance;
  }));
  secureHandle('creative:selectDocuments', (_e, taskId:string, kind:CreativeKind, ids:string[]) => trackGeneration(()=>scoped(taskId,kind,async c=>{
    const assets=await listAssets();c.check();const selected=validateDocumentSelection(ids,assets);
    const createdAt=Math.max(Date.now(),...assets.filter(a=>a.taskId===taskId&&a.tags?.includes(documentSelectionTag(kind))).map(a=>a.createdAt+1));
    await addAsset({id:genId('docselection'),taskId,kind:'real',type:'text',title:'本次创作的文档依据',body:JSON.stringify(selected),tags:[documentSelectionTag(kind)],createdAt});
  }))());
  secureHandle('creative:documentPages',(_e,taskId:string,kind:CreativeKind,documentId:string)=>trackGeneration(()=>scoped(taskId,kind,async c=>{
    const assets=await listAssets();c.check();const source=assets.find(a=>a.id===documentId&&creativeDocument(a));
    if(!source)throw Error('文档已不可用，请从素材库重新选择。');
    const path=await checkedAssetPath(root(c.profileId),source.filePath,'document');
    const digest=hash(path),tag='document-pages:'+source.id+':'+digest;
    const candidates=assets.filter(a=>a.tags?.includes(tag)).sort((a,b)=>b.createdAt-a.createdAt);
    let cached:Asset[]=[];
    try{const batch=JSON.parse(candidates[0]?.body??'{}').batch;cached=candidates.filter(a=>JSON.parse(a.body!).batch===batch).sort((a,b)=>Number(JSON.parse(a.body!).page)-Number(JSON.parse(b.body!).page));}catch{/* 无效缓存不复用 */}
    if(cached.length){try{for(const a of cached)await checkedAssetPath(root(c.profileId),a.filePath);if(cached.length===JSON.parse(cached[0].body!).pageCount)return cached;}catch{/* 缓存缺损时重新渲染 */}}
    const dir=join(root(c.profileId),genId('docpages'));
    const pages=await renderDocumentPages(path,dir,join(__dirname,'document-pages-worker.cjs'));c.check();
    if(hash(path)!==digest)throw Error('原文档已变化，请重新生成页面预览。');
    const output:Asset[]=[];
    for(const page of pages){
      const asset:Asset={id:genId('asset'),kind:'real',type:'screenshot',source:'user',title:`${source.title} · 第 ${page.number} 页`,filePath:page.filePath,
        body:JSON.stringify({documentId:source.id,sourceHash:digest,batch:basename(dir),page:page.number,pageCount:pages.length}),tags:['document-page',tag,'原稿静态页面，字体可能替换，不包含动画'],createdAt:Date.now()};
      c.check();await addAsset(asset);output.push(asset);
    }
    return output;
  }))());
  secureHandle('creative:selectMaterials', (_e, taskId: string, kind: CreativeKind, ids: string[], documentIds?: string[]) => trackGeneration(() => scoped(taskId, kind, async c => {
    const assets = await listAssets(); c.check();
    const selected = validateMaterialSelection(ids, assets);
    for (const id of selected) await checkedAssetPath(root(c.profileId), assets.find(a => a.id === id)!.filePath);
    c.check(); await saveMaterialSelection(taskId, kind, selected, assets, documentIds);
  }))());
  secureHandle('creative:importOwn',(_e,taskId:string,kind:CreativeKind)=>trackGeneration(()=>scoped(taskId,kind,async c=>{
    const picked=await dialog.showOpenDialog({title:'添加自己的照片、截图或视频',properties:['openFile','multiSelections'],filters:[{name:'图片或视频',extensions:['png','jpg','jpeg','webp','mp4','mov','webm']}]});
    c.check();if(picked.canceled)return [];
    const assets = await listAssets(); c.check();
    const existing = readMaterialSelection(assets, taskId, kind) ?? assets.filter(a => a.taskId === taskId && selectableMaterial(a)).map(a => a.id).slice(0, CREATIVE_MATERIAL_POOL_LIMIT);
    const retained = existing.filter(id => assets.some(a => a.id === id && selectableMaterial(a)));
    if (retained.length + picked.filePaths.length > CREATIVE_MATERIAL_POOL_LIMIT) throw Error(`本次素材池最多关联 ${CREATIVE_MATERIAL_POOL_LIMIT} 份素材，还可添加 ${Math.max(0, CREATIVE_MATERIAL_POOL_LIMIT - retained.length)} 份。请减少上传数量或取消部分关联。`);
    const ids:string[]=[];
    for(const source of picked.filePaths){
      const stat=statSync(source);if(!stat.isFile()||stat.size>200*1024*1024)throw Error('请选择不超过200MB的图片或视频');
      const type=/\.(mp4|mov|webm)$/i.test(source)?'video':'image';
      if(type==='video')await videoDuration(source);else creativeImageData(source);
      c.check();const id=genId('asset'),dir=root(c.profileId);mkdirSync(dir,{recursive:true});const path=join(dir,id+extname(source).toLowerCase());copyFileSync(source,path);
      await addAsset({id,taskId,kind:'real',type,title:basename(source),filePath:path,source:'user',profileId:c.profileId,tags:['creative-material'],createdAt:Date.now()});ids.push(id);
    }
    const updated = await listAssets(); c.check();
    await saveMaterialSelection(taskId, kind, [...retained, ...ids], updated);
    return ids;
  }))());
  secureHandle('creative:state',(_e, taskId: string, kind: CreativeKind) => trackGeneration(async()=>{
    const c = await context(taskId,kind), assets = await listAssets(); c.check();
    const accountAsset=assets.filter(a=>a.tags?.includes('creative-guidance')).sort((a,b)=>b.createdAt-a.createdAt).find(a=>{try{return JSON.parse(a.body??'{}').purpose==='account';}catch{return false;}});
    let topicEvidence:CreativeState['topicEvidence'],legacyHotEvidence:CreativeHotEvidence|undefined,legacyHotError:string|undefined;
    const inspiration=assets.filter(a=>a.taskId===taskId&&a.tags?.includes('topic-discovery-evidence')).sort((a,b)=>b.createdAt-a.createdAt)[0];
    try{const value=JSON.parse(inspiration?.body??'null');if(value&&typeof value.reason==='string')topicEvidence=value;}catch{}
    try{legacyHotEvidence=readCreativeHotEvidence(assets,taskId,kind,0);}catch{legacyHotError='原榜单依据不可读，可以取消后继续制作。';}
    if(legacyHotEvidence&&legacyHotEvidence.snapshot.expiresAt<=Date.now())legacyHotError='原榜单已过期；取消本次榜单关联即可继续制作，旧方案的历史来源仍保留。';
    const workspace=creativeWorkspace(await getActiveProfile());c.check();
    return { workspace,intent:readCreativeIntent(assets,c.profileId,taskId),imageBrief:kind==='image'?await taskImageBrief(c.task):undefined,topicEvidence,legacyHotEvidence,legacyHotError,documents:assets.filter(creativeDocument),selectedDocumentIds:readDocumentSelection(assets,taskId,kind),selectedMaterialIds:readMaterialSelection(assets,taskId,kind), reflection:assets.filter(a=>a.taskId===taskId&&a.tags?.includes('creative-reflection')).sort((a,b)=>b.createdAt-a.createdAt)[0]?.body, accountGuidance:accountAsset?parseCreativeGuidance(JSON.parse(accountAsset.body!)):undefined, guidance:readCreativeGuidance(assets,taskId,kind), references:assets.filter(a=>a.source==='reference'&&a.type===kind),materials:assets.filter(selectableMaterial),
      drafts:assets.filter(a=>a.taskId===taskId&&a.tags?.includes('creative-draft')).sort((a,b)=>a.createdAt-b.createdAt).map(draftFrom).filter(d=>d.kind===kind),
      outputs:assets.filter(a=>a.taskId===taskId&&a.tags?.includes('creative-output')&&a.type===kind),reviews:assets.filter(a=>a.taskId===taskId&&a.tags?.includes('creative-review')) } satisfies CreativeState;
  })());
  secureHandle('creative:discover',(_e, taskId:string, kind:CreativeKind, query:string) => trackGeneration(()=>scoped(taskId,kind,async c=>{
    if(typeof query!=='string'||!query.trim()||query.length>150)throw new Error('请输入150字以内的参考关键词');
    const results=await searchPlatformReferences(c.profileId,c.task.channel,query.trim(),c.check);c.check();return results;
  }))());
  secureHandle('creative:openReference',(_e,taskId:string,kind:CreativeKind,url:string)=>scoped(taskId,kind,async c=>{
    await openPlatformReference(c.profileId,c.task.channel,url,c.check);c.check();
  }));
  secureHandle('creative:recordPlayback',(_e,taskId:string,url:string)=>trackGeneration(()=>scoped(taskId,'video',async c=>{
    return saveRecordedReference(taskId,sharedReferenceUrl(url),c);
  }))());
  secureHandle('creative:capturePlayback',(_e,taskId:string,url:string)=>trackGeneration(()=>scoped(taskId,'video',async c=>{
    const source=sharedReferenceUrl(url),id=genId('asset'),dir=join(root(c.profileId),id);
    const captured=await captureReferencePlayback(c.profileId,source,dir,c.check);c.check();
    const key=getMiniMaxKey();let styleHint='已采样网页播放画面，尚未进行视觉分析；没有读取声音和连续动作。';
    if(key){
      try{const result=await vision(key,creativeImageData(captured.sheetPath),playbackReferenceVisionPrompt(captured.frames.map(f=>f.time)));c.check();
      captured.analysis=JSON.stringify(result);styleHint='网页实际播放画面的视觉分析（离散采样，不含声音、未核验连续动作）：'+captured.analysis;}catch{c.check();}
    }
    await addAsset({id,taskId,profileId:c.profileId,kind:'real',type:'video',title:'参考视频 · 网页播放画面',body:JSON.stringify(captured),source:'reference',tags:['creative-reference','reference-playback-frames'],sourceMeta:{platformNoteId:id,platformUrl:source,collectedAt:Date.now(),styleHint},createdAt:Date.now()});c.check();
    return id;
  }))());
  secureHandle('creative:referencePreview',async(_e,taskId:string,assetId:string)=>{
    const c=await context(taskId,'video'),assets=await listAssets();c.check();
    const asset=assets.find(a=>a.id===assetId&&a.source==='reference'&&a.type==='video'&&a.filePath);
    if(!asset)throw Error('参考视频不存在，请重新导入');
    return referenceVideoPreview(root(c.profileId),asset.filePath!,c.check);
  });
  secureHandle('creative:saveIntent',(_e,taskId:string,kind:CreativeKind,text:string)=>scoped(taskId,kind,async c=>{
    if(typeof text!=='string'||text.length>4000)throw Error('创作想法请控制在4000字以内');
    const assets=await listAssets();c.check();
    await nameIndependentCreationFromIntent(taskId,text);c.check();
    if(readCreativeIntent(assets,c.profileId,taskId)===text.trim())return;
    const latest=assets.filter(a=>a.taskId===taskId&&a.tags?.includes(CREATIVE_INTENT_TAG)).reduce((n,a)=>Math.max(n,a.createdAt),0);
    await addAsset({id:genId('intent'),taskId,profileId:c.profileId,kind:'real',type:'text',title:'我的创作想法',body:text.trim(),tags:[CREATIVE_INTENT_TAG],createdAt:Math.max(Date.now(),latest+1)});c.check();
    emitToRenderer('creative:changed',{});
  }));
  secureHandle('creative:fetchReference',(_e,taskId:string,kind:CreativeKind,url:string,title:string) => fetchReferenceCreative(taskId, kind, url, title));
  secureHandle('creative:search',(_e, taskId: string, kind: CreativeKind, query: string) => trackGeneration(async()=>{
    const c = await context(taskId,kind);
    if(typeof query!=='string'||!query.trim()||query.length>150)throw new Error('请输入150字以内的参考关键词');
    c.check();
    await openPlatformReferenceSearch(c.profileId,c.task.channel,query,c.check);
  })());
  secureHandle('creative:import',(_e,taskId:string,kind:CreativeKind,sourceUrl:string) => trackGeneration(()=>scoped(taskId,kind,async c=>{
    if(typeof sourceUrl!=='string'||sourceUrl.length>2000)throw new Error('请输入有效的来源链接');
    if(sourceUrl.trim()){const u=new URL(sourceUrl);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw new Error('来源链接必须为公开HTTP网址');}
    const result=await dialog.showOpenDialog({title:kind==='video'?'导入参考视频文件':'导入参考图片文件',properties:['openFile'],filters:[{name:'参考素材',extensions:kind==='video'?['mp4','mov','webm']:['png','jpg','jpeg','webp']}]});
    c.check(); if(result.canceled||!result.filePaths[0])return null;
    const path=result.filePaths[0],stat=statSync(path); if(!stat.isFile()||stat.size>200*1024*1024)throw new Error('请选择不超过200MB的媒体文件');
    const id=genId('asset'),dir=root(c.profileId);mkdirSync(dir,{recursive:true});
    const target=join(dir,id+extname(path).toLowerCase());copyFileSync(path,target);await checkedAssetPath(dir,target);c.check();
    await addAsset({id,kind:'real',type:kind,title:basename(path),filePath:target,source:'reference',taskId,profileId:c.profileId,tags:['creative-reference'],sourceMeta:{platformNoteId:id,platformUrl:sourceUrl.trim(),collectedAt:Date.now()},createdAt:Date.now()});
    return id;
  }))());
  secureHandle('creative:analyze',(_e,taskId:string,kind:CreativeKind,referenceId:string,materialIds:string[]) => analyzeCreative(taskId, kind, referenceId, materialIds));
  secureHandle('creative:revise',(_e,taskId:string,kind:CreativeKind,draftId:string,plan:unknown) => trackGeneration(()=>scoped(taskId,kind,async c=>{
    const assets=await listAssets(),draft=await resolveDraft(draftId,taskId,kind,assets);
    if(draft.topic!==c.task.topic)throw new Error('任务主题已改变，请重新拆解');
    const guidance=readCreativeGuidance(assets,taskId,kind);
    if(guidance&&guidance.platform!==c.task.channel||draft.guidance&&draft.guidance.platform!==c.task.channel)throw Error('任务平台已改变，请调整并重新确认创作方向');
    if(guidance&&JSON.stringify(guidance)!==JSON.stringify(draft.guidance))throw Error('创作方向已更新，请重新准备方案');
    if((draft.creativeContext??'')!==creativeIntentContext(assets,c.profileId,taskId))throw Error('创作想法已更新，请先按最新要求重新准备方案');
    const validated=parseCreativePlan(JSON.stringify(plan),kind,draft.materialIds);
    const imageBrief=kind==='image'?await taskImageBrief(c.task):undefined;assertCreativeImageDelivery(validated,imageBrief);
    const next:CreativeDraft={...draft,id:genId('brief'),plan:validated,imageBrief,automationNotes:[]};c.check();
    await addAsset({id:next.id,taskId,kind:'generated',type:'text',title:c.task.topic+' · 修订制作单',body:JSON.stringify(next),profileId:c.profileId,tags:['creative-draft'],createdAt:Date.now()});return next;
  }))());
  secureHandle('creative:render',(_e,taskId:string,kind:CreativeKind,draftId:string) => renderCreative(taskId, kind, draftId));
  secureHandle('creative:preview',(_e,taskId:string,draftId:string) => runSessionWork(async () => {
    const c=await context(taskId,'image');
    const assets=await listAssets(),draft=await resolveDraft(draftId,taskId,'image',assets);
    c.check();
    return previewCreativeDraft(draft,assets,root(c.profileId),c.check);
  }));
  secureHandle('creative:review',(_e,taskId:string,kind:CreativeKind,outputId:string,accepted:boolean,note:string,checks:string[]) => trackGeneration(()=>scoped(taskId,kind,async c=>{
    if(typeof accepted!=='boolean'||typeof note!=='string'||note.length>2000||!Array.isArray(checks))throw new Error('请填写有效验收记录');
    const required=['facts','visual','text'];
    if(accepted&&!required.every(k=>checks.includes(k)))throw new Error('请完成参考、事实、画面与文字的检查');
    if(!accepted&&!note.trim())throw new Error('请写明需要修改的镜头或图片问题');
    const assets=await listAssets(),output=assets.find(a=>a.id===outputId&&a.taskId===taskId&&a.type===kind&&a.tags?.includes('creative-output'));
    if(!output)throw new Error('作品不存在');
    const outputPath=await checkedAssetPath(root(c.profileId),output.filePath);
    if(JSON.parse(output.body??'{}').sha256!==hash(outputPath))throw new Error('成品文件已改变，请重新生成后验收');
    const previousReview=assets.filter(a=>a.taskId===taskId&&a.tags?.includes('creative-review')).sort((a,b)=>b.createdAt-a.createdAt).find(a=>{try{return JSON.parse(a.body??'{}').outputId===outputId;}catch{return false;}});

    const draftId=output.tags?.find(t=>t.startsWith('brief:'))?.slice(6)??'',draft=await resolveDraft(draftId,taskId,kind,assets);
    if(accepted&&(draft.creativeContext??'')!==creativeIntentContext(assets,c.profileId,taskId))throw Error('创作想法已更新，请先按最新要求重新准备作品，旧成品未被采用');
    if(accepted&&previousReview&&JSON.parse(previousReview.body!).accepted)return;
    if(accepted&&draft.mode!=='original'&&!checks.includes('reference'))throw Error('请完成参考借鉴检查');
    if(draft.topic!==c.task.topic)throw new Error('任务主题已变化，请重新生成作品');
    if(draft.guidance&&draft.guidance.platform!==c.task.channel)throw Error('任务平台已改变，请重新准备作品');
    if(accepted){
      if(kind==='image')assertCreativeImageDelivery(draft.plan,await taskImageBrief(c.task));
      const outputPages=await verifiedOutputPages(output,draft,assets,c.profileId),outputIds=outputPages.map(a=>a.id);
      const before=c.task.contentId?await getContent(c.task.contentId):null;
      if(c.task.contentId&&!before)throw new Error('任务内容已变化，请重新打开');
      const variant={id:genId('creative'),title:draft.plan.title,body:draft.plan.body,hashtags:[],...(draft.plan.imageDelivery?{mediaPlan:draft.plan.shots.map(s=>(s.role==='cover'?'封面：':'')+s.heading+'；'+s.caption),...(draft.plan.imageDelivery.cover?{coverAssetId:output.id,coverIdea:draft.plan.shots[0].heading}: {})}:{}),mediaKind:kind==='video'?'video' as const:'images' as const,notes:(draft.mode==='original'?'自主创作方案：':'参考制作单：')+draftId};
      const next=before?{...before,variants:[variant,...before.variants],usedAssetIds:[...new Set([...before.usedAssetIds,...outputIds])]}:{id:genId('cont'),taskId,channel:c.task.channel,format:c.task.format,variants:[variant],usedAssetIds:outputIds,createdAt:Date.now()};
      const fresh=await context(taskId,kind);c.check();if(fresh.task.contentId!==c.task.contentId)throw new Error('任务内容已变化，请重新验收');
      if(before)await updateContent(next.id,{variants:next.variants,usedAssetIds:next.usedAssetIds,expectedRevision:before.revision});else await saveContent(next);
      await setTaskStatus(taskId,'review',next.id);emitToRenderer('plan:event',{type:'changed'});
    }
    c.check();await addAsset({id:genId('review'),taskId,kind:'generated',type:'text',title:accepted?'素材验收通过':'素材需要修改',body:JSON.stringify({outputId,draftId,accepted,note,checks}),profileId:c.profileId,tags:['creative-review'],createdAt:Date.now()});
  }))());
}

async function saveRecordedReference(taskId:string,source:string,c:Awaited<ReturnType<typeof context>>) {
    const id=genId('asset'),dir=join(root(c.profileId),id);
    const recording=await recordReferencePlayback(c.profileId,source,dir,c.check);
    try {
      c.check();
      await addAsset({id,taskId,profileId:c.profileId,kind:'real',type:'video',title:'参考视频 · 完整播放录制',filePath:recording.filePath,body:JSON.stringify(recording),source:'reference',tags:['creative-reference','reference-playback-recording'],sourceMeta:{platformNoteId:id,platformUrl:source,collectedAt:Date.now(),styleHint:'已保存网页正常播放的连续视频及参考页音轨，尚未完成音视频联合分析。不得依据旧截图分析推断对白、音乐或连续动作。'},createdAt:Date.now()});
    } catch(error) { try { unlinkSync(recording.filePath); } catch {} throw error; }
    c.check();
    emitToRenderer('creative:changed',{});
    return id;
}

export async function fetchReferenceCreative(taskId:string,kind:CreativeKind,url:string,title:string,resolvedMediaUrl?:string) {
  return trackGeneration(()=>scoped(taskId,kind,async c=>{
    const source=sharedReferenceUrl(url);
    if(typeof title!=='string'||title.length>200)throw new Error('参考标题无效');
    const matches=(await listAssets()).filter(a=>!a.deletedAt&&(!a.profileId||a.profileId===c.profileId)&&a.source==='reference'&&a.type===kind&&a.filePath&&a.sourceMeta?.platformUrl===source).sort((a,b)=>Number(b.taskId===taskId)-Number(a.taskId===taskId));
    for(const existing of matches){
      let existingPath:string;
      try{existingPath=await checkedAssetPath(root(c.profileId),existing.filePath);if(!statSync(existingPath).isFile())continue;}catch{continue;}
      c.check();if(existing.taskId===taskId)return existing.id;
      // 每条任务有自己的资产记录和文件，删除或替换另一任务的参考不会影响本任务。
      const id=genId('asset'),dir=root(c.profileId);mkdirSync(dir,{recursive:true});
      const path=join(dir,id+extname(existingPath));copyFileSync(existingPath,path);
      try{c.check();await addAsset({...existing,id,taskId,profileId:c.profileId,filePath:path,title:title.trim()||existing.title,createdAt:Date.now()});c.check();return id;}
      catch(error){unlinkSync(path);throw error;}
    }
    const media=await downloadTaskReference(c.profileId,resolvedMediaUrl??source,kind,c.check);
    c.check();
    const id=genId('asset'),dir=root(c.profileId);mkdirSync(dir,{recursive:true});
    const path=join(dir,id+media.ext);writeFileSync(path,media.bytes,{mode:0o600});
    try {
      await checkedAssetPath(dir,path);
      if(kind==='video')await videoDuration(path);else creativeImageData(path);
      c.check();await addAsset({id,kind:'real',type:kind,title:title.trim()||media.title||new URL(source).hostname+' · 参考'+(kind==='video'?'视频':'图片'),filePath:path,source:'reference',taskId,profileId:c.profileId,tags:['creative-reference','web-reference'],sourceMeta:{platformNoteId:id,platformUrl:source,collectedAt:Date.now()},createdAt:Date.now()});
      return id;
    }catch(error){unlinkSync(path);throw error;}
  }))();
}

export async function analyzeCreative(taskId:string,kind:CreativeKind,referenceId:string|undefined,materialIds:string[],confirmedGuidance?:CreativeGuidance,recommendationReason?:string,selectedHotEvidence?:CreativeHotEvidence|null,workChoice?:CreativeWorkChoice,onProgress?:(message:string)=>void) {
  return trackGeneration(()=>scoped(taskId,kind,async c=>{
    if(!Array.isArray(materialIds)||!materialIds.length||materialIds.length>CREATIVE_MATERIAL_POOL_LIMIT||new Set(materialIds).size!==materialIds.length||materialIds.some(id=>typeof id!=='string'))throw new Error(`请选择 1 至 ${CREATIVE_MATERIAL_POOL_LIMIT} 份不重复的自有素材，素材份数不代表成品张数。`);
    const key=getMiniMaxKey(); if(!key)throw new Error('图片理解服务暂不可用，请登录后重试');
    if(!hasRealProvider())throw new Error(NO_PROVIDER_MSG);
    const assets=await listAssets(),ref=assets.find(a=>a.id===referenceId&&a.source==='reference'&&a.type===kind&&(media(a)||!!playbackReference(a)));
    const contentReferences=documentEvidence(assets,taskId,kind);
    const hotEvidence=selectedHotEvidence===undefined?readCreativeHotEvidence(assets,taskId,kind):selectedHotEvidence??undefined;
    if(hotEvidence&&hotEvidence.snapshot.expiresAt<=Date.now())throw Error('榜单依据已过期，请刷新并重新选择');
    if(hotEvidence&&hotEvidence.snapshot.platform!==c.task.channel)throw Error('榜单平台已改变，请重新选择');
    const guidance=confirmedGuidance??readCreativeGuidance(assets,taskId,kind);
    if(guidance&&guidance.platform!==c.task.channel)throw Error('任务平台已改变，请调整并重新确认创作方向');
    if(workChoice&&(workChoice.topic!==c.task.topic||JSON.stringify(workChoice.guidance)!==JSON.stringify(guidance)))throw Error('作品推荐条件已改变，请重新选择');
    if(workChoice&&workChoice.advice.work.referenceId!==referenceId&&workChoice.advice.work.url!==ref?.sourceMeta?.platformUrl)throw Error('实际参考与用户选择的作品不一致');
    if(referenceId!==undefined&&!ref)throw new Error('参考只有链接或文件不可用，请导入实际参考图片或视频');
    const own=materialIds.map(id=>assets.find(a=>a.id===id&&a.source!=='reference'&&media(a)));
    if(own.some(a=>!a))throw new Error('自有素材已移除或包含参考作品，请重新选择');
    const id=genId('brief'),dir=join(root(c.profileId),id);mkdirSync(dir,{recursive:true});
    const fingerprints:Record<string,string>={};
    const inspect=async(a:Asset,isOwn:boolean)=>{
      if(!/^[a-zA-Z0-9_-]+$/.test(a.id))throw new Error('素材编号无效');
      const playback=!isOwn?playbackReference(a):undefined;
      const path=await checkedAssetPath(root(c.profileId),playback?.sheetPath??a.filePath); if(statSync(path).size>200*1024*1024)throw new Error('素材超过200MB，请先压缩');
      fingerprints[a.id]=hash(path);c.check();
      const cacheTag='vision-v1:'+a.id+':'+fingerprints[a.id]+':'+(isOwn?'own':'reference');
      if(playback?.analysis){try{return parseCreativeAnalysis(playback.analysis);}catch{}}
      const cached=assets.find(v=>v.tags?.includes(cacheTag));
      if(cached){try{return parseCreativeAnalysis(cached.body??'');}catch{/* 旧缓存无效则重新分析 */}}
      const sample=playback?{data:creativeImageData(path),times:playback.frames.map(f=>f.time)}:await sampleCreativeMedia(path,a.type==='video'?'video':'image',dir,a.id);
      const label=isOwn?`第${materialIds.indexOf(a.id)+1}份自有素材`:'参考作品';
      onProgress?.(`正在分析${label}，已完成的分析会保留`);
      let result:CreativeAnalysis;
      try {
        result=await vision(key,sample.data,creativeVisionPrompt(a.type==='video'?'video':'image',isOwn)+(sample.times.length?'\n采样时间（秒）：'+sample.times.join(','):''),{check:c.check,onRepair:()=>onProgress?.(`${label}的分析内容未通过检查，正在自动修正（1/1）`)});
      } catch(error) { c.check();throw new Error(`${label} · ${error instanceof Error?error.message:'素材分析未完成'}`); }
      c.check();
      await addAsset({id:genId('analysis'),kind:'generated',type:'text',title:a.title+' · 视觉拆解',body:JSON.stringify(result),profileId:c.profileId,tags:['creative-analysis',cacheTag],createdAt:Date.now()});
      c.check();return result;
    };
    const analysis=ref?await inspect(ref,false):undefined,materials: {id:string;title:string;analysis:CreativeAnalysis}[]=[];
    for(const a of own as Asset[])materials.push({id:a.id,title:a.title,analysis:await inspect(a,true)});
    const revision=readCreativeRevision(assets,taskId,kind,guidance);
    const revisionNotes=revision?.note,previousPlan=revision?.plan;

    const directNotes=assets.filter(a=>a.taskId===taskId&&a.tags?.includes('creative-reflection')).sort((a,b)=>b.createdAt-a.createdAt).slice(0,3).map(a=>a.body).join('；');
    const learned=guidance?.purpose==='account'?retrieveAccountKnowledge(accountKnowledge(assets,c.profileId),c.task.topic+' '+guidance.audience,3):[];
    const inspiration=assets.filter(a=>a.taskId===taskId&&a.tags.includes('account-task-inspiration')).slice(0,1).map(a=>`本任务选题时的依据，仅作创作参考（不能当作已读取的原片或效果证据）：${a.body?.slice(0,12000)}`);
    const creativeContext=creativeIntentContext(assets,c.profileId,c.task.id);
    const reflectionNotes=[creativeContext,directNotes,growthExperimentContext(assets,c.profileId,c.task.id),...inspiration,...learned.map(n=>`用户保存的经验（不是已证实效果），来源 ${n.id}「${n.title}」：${n.body}`)].filter(Boolean).join('\n');
    onProgress?.('素材分析已完成，正在整理制作方案');
    const profile=guidance?.purpose==='product'?await getActiveProfile():undefined;c.check();
    if(guidance?.purpose==='product'&&(!profile||profile.id!==c.profileId))throw Error('工作空间已切换，请重新准备方案');
    const workspace=creativeWorkspace(profile);
    const imageBrief=kind==='image'?await taskImageBrief(c.task):undefined;c.check();
    const originalPlan=await planReferenceCreative(currentProvider(),{imageBrief,workspace,taskGoal:c.task.goal,taskAngle:c.task.angle,workChoice,hotEvidence,guidance,reflectionNotes,kind,topic:c.task.topic,revisionNotes,previousPlan,reference:analysis,materials,contentReferences},{check:c.check,onRepair:()=>onProgress?.('制作方案未通过检查，正在自动修正（1/1）；素材分析会复用')});c.check();
    if(!originalPlan.imageDelivery&&!previousPlan&&own.some(a=>a?.tags?.includes('document-page')))originalPlan.shots.sort((a,b)=>materialIds.indexOf(a.assetId)-materialIds.indexOf(b.assetId));
    const sizes=new Map<string,{width:number;height:number;textHeavy:boolean}>();
    for(const a of own as Asset[])if(a.type!=='video'){
      const image=nativeImage.createFromBuffer(readFileSync(await checkedAssetPath(root(c.profileId),a.filePath)));
      if(!image.isEmpty())sizes.set(a.id,{...image.getSize(),textHeavy:a.type==='screenshot'||/截图|聊天|文档|界面/.test(JSON.stringify(materials.find(m=>m.id===a.id)?.analysis))});
    }
    const {plan,notes:automationNotes}=fitCreativePlan(originalPlan,sizes,kind);
    const now=await context(taskId,kind);if(now.task.topic!==c.task.topic)throw new Error('任务主题已改变，请重新拆解');
    if(creativeIntentContext(await listAssets(),c.profileId,taskId)!==creativeContext)throw Error('创作想法已更新，未保存旧要求下的制作方案，请重新准备方案');
    const draft:CreativeDraft={creativeContext,imageBrief,documentSelection:readDocumentSelection(assets,taskId,kind),materialSelection:readMaterialSelection(assets,taskId,kind),id,taskId,kind,mode:ref?'reference':'original',workChoice,hotEvidence,guidance,recommendationReason,topic:c.task.topic,referenceId,analysis,materialIds,fingerprints,plan,automationNotes};
    await addAsset({id,taskId,kind:'generated',type:'text',title:c.task.topic+(ref?' · 参考拆解与制作单':' · 自主创作方案'),body:JSON.stringify(draft),profileId:c.profileId,tags:['creative-draft'],createdAt:Date.now()});
    return draft;
  }))();
}

export async function renderCreative(taskId:string,kind:CreativeKind,draftId:string) {
  return trackGeneration(()=>scoped(taskId,kind,async c=>{
    const assets=await listAssets(),draft=await resolveDraft(draftId,taskId,kind,assets);
    documentEvidence(assets,taskId,kind);
    if(JSON.stringify(readDocumentSelection(assets,taskId,kind))!==JSON.stringify(draft.documentSelection??[]))throw Error('文档依据已更新，请重新准备方案再制作');
    if(JSON.stringify(readMaterialSelection(assets,taskId,kind))!==JSON.stringify(draft.materialSelection))throw Error('关联素材已更新，请重新准备方案再制作');
    if(draft.topic!==c.task.topic)throw new Error('任务主题已改变，请重新拆解');
    const guidance=readCreativeGuidance(assets,taskId,kind);
    if(guidance&&guidance.platform!==c.task.channel||draft.guidance&&draft.guidance.platform!==c.task.channel)throw Error('任务平台已改变，请调整并重新确认创作方向');
    if(guidance&&JSON.stringify(guidance)!==JSON.stringify(draft.guidance))throw Error('创作方向已更新，请重新准备方案');
    const currentContext=creativeIntentContext(assets,c.profileId,taskId);
    if((draft.creativeContext??'')!==currentContext)throw Error('创作想法已更新，请按最新要求重新准备方案；已有素材会保留');
    const currentChoice=readCreativeWorkChoice(assets,taskId,kind,guidance,c.task.topic);
    if(JSON.stringify(currentChoice)!==JSON.stringify(draft.workChoice))throw Error('参考作品或借鉴部分已更新，请重新准备方案后制作');
    if(kind==='image')assertCreativeImageDelivery(draft.plan,await taskImageBrief(c.task));c.check();
    const previous=assets.find(a=>a.tags?.includes('creative-output')&&a.tags.includes('brief:'+draftId));
    if(previous){await verifiedOutputPages(previous,draft,assets,c.profileId);return previous;}
    const materials=new Map<string,{path:string;type:CreativeKind}>();
    for(const id of [...(draft.referenceId?[draft.referenceId]:[]),...draft.materialIds]){
      const a=assets.find(a=>a.id===id&&(media(a)||(id===draft.referenceId&&!!playbackReference(a))));if(!a||(id!==draft.referenceId&&a.source==='reference'))throw new Error('素材已失效，请重新拆解');
      const path=await checkedAssetPath(root(c.profileId),playbackReference(a)?.sheetPath??a.filePath);
      if(hash(path)!==draft.fingerprints[id])throw new Error('参考或自有素材已改变，请重新拆解');
      if(id!==draft.referenceId)materials.set(id,{path,type:a.type==='video'?'video':'image'});
    }
    const silent=draft.guidance?.presence==='hands';
    const key=kind==='video'&&!silent?getMiniMaxKey():''; if(kind==='video'&&!silent&&!key)throw new Error('请配置 MiniMax 配音服务');
    if(kind==='video'){const quota=await loadVideoQuota(),used=videosUsedToday();if(used>=quota.dailyQuota)throw new Error(quotaExceededMessage(quota,VIDEO_QUOTA_SPEC,used));}
    const id=genId('asset'),dir=join(root(c.profileId),'render-'+draftId);mkdirSync(dir,{recursive:true});
    const result=await renderReferenceCreative(draft.plan,materials,kind,dir,key??'',c.check,undefined,silent);c.check();
    if(creativeIntentContext(await listAssets(),c.profileId,taskId)!==currentContext)throw Error('制作期间创作想法已更新，未将旧要求的成品标记为可用，请重新准备方案');
    const paths: string[]= ('filePaths' in result?result.filePaths:undefined)??[result.filePath];
    if(paths.length!==(kind==='image'?draft.plan.imageDelivery?.count??1:1))throw Error('成品张数不完整，不能标记制作成功');
    const pageIds=paths.map((_,i)=>i?genId('asset'):id),pages=paths.map((filePath,i)=>({assetId:pageIds[i],filePath,sha256:hash(filePath),role:draft.plan.imageDelivery?draft.plan.shots[i].role:undefined}));
    const outputs:Asset[]=pages.map((page,i)=>({id:page.assetId,taskId,kind:'generated',type:kind,title:draft.plan.title+(paths.length>1?` · ${i===0&&draft.plan.imageDelivery?.cover?'封面':'第'+(i+1)+'张'}`:' · 待验收'),filePath:page.filePath,profileId:c.profileId,
      tags:['creative-output',i?'series:'+draftId:'brief:'+draftId],body:JSON.stringify({durationSec:result.durationSec,review:'pending',previewPath:'previewPath' in result?result.previewPath:undefined,sha256:page.sha256,...(i===0&&draft.plan.imageDelivery?{pages}: {})}),createdAt:Date.now()+i}));
    // The first asset is the complete-series marker; failed persistence cannot expose a partial set as ready.
    for(const output of [...outputs.slice(1),outputs[0]]){c.check();await addAsset(output);}
    if(kind==='video')recordVideoUsage('explainer');return outputs[0];
  }))();
}

/** 最新验收意见只对照其关联版本，避免把多轮互相冲突的意见拼成一个要求。 */
export function readCreativeRevision(assets:Asset[],taskId:string,kind:CreativeKind,guidance?:CreativeGuidance):{note:string;plan?:CreativePlan}|undefined {
  const reviews=assets.filter(a=>a.taskId===taskId&&a.tags?.includes('creative-review')).sort((a,b)=>b.createdAt-a.createdAt);
  for(const a of reviews){
    try {
      const r=JSON.parse(a.body??'{}');
      const source=assets.find(v=>v.id===r.draftId&&v.taskId===taskId&&v.tags?.includes('creative-draft'));
      if(!source)continue;
      const draft=draftFrom(source);if(draft.kind!==kind)continue;
      if(guidance&&draft.guidance&&guidance.purpose!==draft.guidance.purpose)return undefined;
      if(r.accepted)return undefined;
      if(typeof r.note!=='string'||!r.note.trim())continue;
      const plan=parseCreativePlan(JSON.stringify(draft.plan),kind,draft.materialIds);
      return {note:r.note.slice(0,2000),plan};
    } catch { /* 历史损坏记录不能影响当前方案，继续查找有效验收 */ }
  }
  return undefined;
}

export function readCreativeGuidance(assets:Asset[],taskId:string,kind:CreativeKind):CreativeGuidance|undefined {
  const a=assets.filter(a=>a.taskId===taskId&&a.tags?.includes('creative-guidance')&&a.tags.includes(kind)).sort((a,b)=>b.createdAt-a.createdAt)[0];
  if(!a)return undefined;
  return parseCreativeGuidance(JSON.parse(a.body??'{}'));
}
