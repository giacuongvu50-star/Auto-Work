import { adoptedCreativeAssets, deriveWorkbenchGuide, guideTask, parseCreativeGuidance, type WorkbenchGuide } from '@gravity/core';
import { getWorkbenchSnapshot, getContent, listAssets, listMediaAccounts, listPublishJobs, listPublishRecordsForTask, type WorkbenchSnapshot } from '../../repo';
import { chatMemoryContext } from '../../chat/memory/chatMemory';
import type { MediaJob } from '../../media/usage/mediaQueue';
import {productionProgress,type ProductionWorkspace} from '@gravity/core';
import {productionRequest} from '../../production/workflow/productionApi';
import {getApiToken} from '../../apiClient';
let readCreative:(profileId:string)=>MediaJob[]=()=>[];
export function setGuideCreativeReader(reader:typeof readCreative){readCreative=reader;}
let readMedia:(profileId:string)=>MediaJob[]=()=>[];
export function setGuideMediaReader(reader:typeof readMedia){readMedia=reader;}
export async function readWorkbenchGuide(request:{taskId?:string;variantId?:string}={},snapshot?:WorkbenchSnapshot):Promise<WorkbenchGuide>{
 if(!request||typeof request!=='object'||Array.isArray(request)||[request.taskId,request.variantId].some(v=>v!==undefined&&(typeof v!=='string'||v.length>200)))throw new Error('引导任务参数无效');
 const context=chatMemoryContext();const check=()=>{if(context!==chatMemoryContext())throw new Error('工作空间已切换，请重新读取下一步');};
 const state=snapshot??await getWorkbenchSnapshot();check();
 const tasks=state.activePlan?.tasks??[];
 const base={line:state.line,profile:state.profile,diagnosis:state.diagnosis,strategy:state.strategy,tasks,taskId:request.taskId,variantId:request.variantId};
 const early=deriveWorkbenchGuide(base);
 if(['profile','direction','strategy','plan'].includes(early.stage))return early;
 const task=guideTask(tasks,request.taskId);
 if(!task||!state.profile)return early;
 const [content,assets,accounts,jobs,records]=await Promise.all([
  task.contentId?getContent(task.contentId):Promise.resolve(null),listAssets(),listMediaAccounts(),listPublishJobs(),listPublishRecordsForTask(task.id),
 ]);check();
 if(task.contentId&&!content)throw new Error('这篇任务的文案暂时无法读取，请重试或在任务页核对');
 const variant=content?.variants.find(v=>v.id===request.variantId)??content?.variants[0];
 const media=readMedia(state.profile.id).filter(j=>j.taskId===task.id&&j.variantId===variant?.id&&j.state!=='cancelled').sort((a,b)=>b.createdAt-a.createdAt)[0];check();
 const acceptedCreative=adoptedCreativeAssets(assets,task.id,variant).filter(a=>content?.usedAssetIds?.includes(a.id)).map(a=>a.id);
 const assetIds=new Set([...acceptedCreative,...(variant?.materialImages?.body===variant?.body?variant?.materialImages?.assetIds??[]:[]),variant?.coverAssetId,
 ...(media?.pages.filter(p=>p.state==='succeeded'&&p.result?.ok&&!p.result.placeholder).map(p=>p.result?.assetId)??[])]);
 const mediaCount=assets.filter(a=>assetIds.has(a.id)&&!a.deletedAt&&a.source!=='reference'&&a.filePath&&!a.tags?.includes('placeholder')).length;
 const publication=jobs.filter(j=>j.taskId===task.id&&!j.payload.extension?.deletionRetired&&(!j.publishRecordId||!records.some(r=>r.id===j.publishRecordId&&r.deletedAt))).sort((a,b)=>b.createdAt-a.createdAt)[0];
 const result=deriveWorkbenchGuide({...base,content,mediaCount,
  mediaState:media?(['queued','running'].includes(media.state)||media.pages.some(p=>p.state==='running')?'working':media.state==='succeeded'?'done':'attention'):undefined,
  published:records.some(r=>!r.deletedAt),publishing:!!publication&&['queued','uploading','platform_reviewing'].includes(publication.status),
  publishAttention:!!publication&&['waiting_user_action','failed_retry','failed_abandoned'].includes(publication.status),
  hasAccount:accounts.some(a=>a.channel===task.channel),
 });
 if((task.format==='video_script'||content?.format==='video_script')&&getApiToken()&&!['publish','published'].includes(result.stage)){
  const workspace=await productionRequest<ProductionWorkspace>('workspace?taskId='+encodeURIComponent(task.id)+'&progressOnly=1');check();
  if(workspace.preparation&&['xiangong-h3','h3-auto'].includes(workspace.preparation.executor??'')){
   const progress=productionProgress({...workspace,assets:assets.filter(a=>a.taskId===task.id)});
   return {...result,stage:progress.complete?'review':'media',title:progress.title,why:progress.detail,question:'',how:progress.detail,actions:[{kind:'navigate',page:'calendar',label:progress.complete?'核对文案与视频':'继续视频制作',taskId:task.id,taskStage:progress.complete?'copy':'media',variantId:variant?.id}]};
  }
 }
 const latestAsset=(tag:string)=>assets.filter(a=>a.taskId===task.id&&a.tags?.includes(tag)).sort((a,b)=>b.createdAt-a.createdAt)[0];
 const accountContext=latestAsset('account-task-context');
 if(accountContext){try{const c=JSON.parse(accountContext.body??'{}');if([15,30,45,60].includes(c.minutes)&&typeof c.resources==='string'&&typeof c.reason==='string')result.accountTask=c;}catch{/* Old or incomplete metadata does not replace actual task progress. */}}
 const accountGuide=latestAsset('creative-guidance');let hasCreativeDirection=false;
 if(accountGuide){try{const g=parseCreativeGuidance(JSON.parse(accountGuide.body??'{}'));hasCreativeDirection=true;if(g.purpose==='account')result.accountGuidance=g;}catch{/* Keep the persisted task usable if guidance needs repair. */}}
 result.reflection=latestAsset('creative-reflection')?.body;
 if(result.stage==='copy'&&result.accountTask&&result.accountGuidance){
  result.title='今天先把这一条做好';result.question='先看具体参考，再决定哪些表达适合自己的材料。';result.how='试做条件已保存。进入内容工坊推荐并查看参考，确认借鉴部分后再拆解和制作。';
  result.actions=[{kind:'navigate',page:'workshop',label:'继续找参考与制作',taskId:task.id,creativeKind:task.format==='video_script'?'video':'image'}];
 }
 if(result.stage==='copy'&&latestAsset('topic-discovery-evidence')&&hasCreativeDirection){
  result.stage='media';result.title='选题已确定，准备这条内容的制作方案';result.question='';
  result.why='已确认的方向、候选素材和选题依据都已保存。';result.how='在制作页核对素材，点击“帮我准备方案”。参考作品按需选择。';
  result.actions=[{kind:'navigate',page:'workshop',label:'准备图片或视频方案',taskId:task.id,creativeKind:task.format==='video_script'?'video':'image'}];
 }
 const creative=readCreative(state.profile.id).filter(j=>j.taskId===task.id&&j.state!=='cancelled').sort((a,b)=>b.createdAt-a.createdAt)[0];
 const draft=assets.filter(a=>a.taskId===task.id&&a.tags?.includes('creative-draft')).sort((a,b)=>b.createdAt-a.createdAt)[0];
 const output=draft?assets.find(a=>a.taskId===task.id&&a.tags?.includes('creative-output')&&a.tags.includes('brief:'+draft.id)):undefined;
 const accepted=output&&acceptedCreative.includes(output.id);
 if(!['publish','published'].includes(result.stage)&&((creative&&creative.state!=='succeeded')||(draft&&!accepted))){
  const working=creative&&['running','queued'].includes(creative.state),blocked=creative&&['failed','partial','paused','interrupted'].includes(creative.state);
  return {...result,stage:'media',title:working?'创作助手正在准备，可以稍后回来':blocked?'继续尚未完成的创作':output?'成品已保存，先看一遍再采用':'制作方案已准备好，请确认',why:'沿着已有结果继续，不必重新开始。',question:'',how:working?'可以去其他页面，完成后后台制作会提示。':blocked?'返回创作页查看原因，继续未完成的步骤；已保存的结果会保留。':output?'直接预览图片或视频，核对事实与表达后采用；不满意可以填写修改意见。':'核对参考、自有素材与开头，确认后再开始制作。',actions:[{kind:'navigate',page:'workshop',label:working?'查看创作进度':blocked?'继续这次创作':output?'查看并确认成品':'查看制作方案',taskId:task.id,creativeKind:task.format==='video_script'?'video':'image'}]};
 }
 if(result.stage==='media'&&!media)result.actions[0]={kind:'navigate',page:'workshop',label:'准备图片或视频方案',taskId:task.id,creativeKind:task.format==='video_script'?'video':'image'};
 return result;
}
