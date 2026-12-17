import type { ProductionBrief, ProductionScript, ReferenceEvidence, ProductionReview } from './production-video';
import type { Asset } from '../../types';

export interface ProductionPreparationView {
  id:string; status:string; version:string|null; errorCode:string|null;
  brief:ProductionBrief; reference:ReferenceEvidence|null; script:ProductionScript|null;
  scope?:'screenplay'|'storyboard';development?:Partial<import('./production-video').ProductionDevelopment>;hasArtReference?:boolean;sourceNotes?:string;inspirationOnly?:boolean;
  revisionOf?:string; startedAt?:number; updatedAt?:number; stage?:string; canResume?:boolean;
  executor?:'xiangong-h3'|'h3-auto'; referenceId?:string; failure?:string;
}
export interface ProductionJobView {
  createdAt?:number; updatedAt?:number;
  id:string; kind:string; status:string; version:string; workflowVersion:string;
  errorCode:string|null; approved:boolean; delivered:boolean; reviewStatus:string;
  parentId?:string|null; executor?:'xiangong-h3'|'minimax-api'|'pending';
  artifact:{filename:string;sha256:string;bytes:number;mime:string;duration?:number;audio?:boolean}|null;
  review?:{version:string;artifactHash:string;report:ProductionReview}|null;
}
export interface ProductionWorkspace {
  enabled:boolean; preparation:ProductionPreparationView|null; jobs:ProductionJobView[];
  assets?:Asset[];
  routing?:{policy:'compute-first';computeAvailable:boolean;apiConfigured:boolean;nextExecutor:'xiangong-h3'|'minimax-api'|null};
}
export interface ProductionPrepareInput { revisionOf?:string; scope?:'screenplay'|'storyboard'; referenceId?:string; brief:ProductionBrief; requestKey:string }
export interface ProductionServices {wan:{available:boolean;reason:string;checkedAt:number}}
export type ProductionStep='reference'|'plan'|'trial'|'final';
export function productionProgress(workspace:ProductionWorkspace):{step:ProductionStep;title:string;detail:string;complete:boolean}{
 const prep=workspace.preparation,jobs=workspace.jobs.filter(j=>j.version===prep?.version);
 const active=workspace.jobs.find(j=>['queued','submitting','running','collecting','uncertain'].includes(j.status));
 if(active)return {step:active.kind==='final'?'final':'trial',title:active.status==='uncertain'?'提交结果还需核对':active.kind==='final'?'完整片段正在制作':'试片正在制作',detail:active.status==='uncertain'?'继续查询已有任务，避免重复生成。':'可以离开此页，进度会保留。完成后先播放核对。',complete:false};
 const final=jobs.find(j=>j.kind==='final'),trial=jobs.find(j=>j.kind==='trial');
 if(final){const saved=final.status==='succeeded'&&final.delivered&&workspace.assets?.some(a=>!a.deletedAt&&a.filePath&&a.tags?.includes('production-job:'+final.id));return {step:'final',title:saved?'完整片段已保存，下一步核对作品':final.status==='succeeded'?'完整片段已生成，请接收并播放':'完整制作尚未完成',detail:saved?'核对视频与文案一致后，再准备发布。':final.status==='succeeded'?'接收会保存已有结果，不会重新生成。':'已完成的镜头会保留，先查看原因再继续。',complete:!!saved};}
 if(trial)return {step:'trial',title:trial.status==='succeeded'?'试片已生成，下一步播放确认':'试片尚未完成',detail:trial.status==='succeeded'?'满意后再生成其余镜头；不满意可在试片下方选择修改要求。':'先核对已有任务，避免重复提交。',complete:false};
 if(prep?.scope==='storyboard'&&prep.status==='ready')return {step:'plan',title:'剧本与分镜已就绪',detail:'确认此版后交给创作画布自动生图、生视频并合成成片。',complete:false};
 if(prep?.scope==='screenplay'&&prep.status==='ready')return {step:'plan',title:'剧本已完成',detail:'可查看创意和剧本，继续制作时沿用此版。',complete:false};
 if(prep?.status==='ready')return {step:'plan',title:'分镜已准备好，下一步生成试片',detail:`先核对分镜，再生成首镜 ${prep.script?.shots[0]?(prep.script.shots[0].end-prep.script.shots[0].start):''} 秒试片。你确认后才会制作其余镜头。`,complete:false};
 if(prep&&['reference','script','compiling'].includes(prep.status))return {step:'plan',title:prep.referenceId?'正在整理参考与分镜':'正在根据想法整理分镜',detail:'此时只准备文字方案，尚未启动视频生成。可以稍后回来继续。',complete:false};
 return {step:'reference',title:prep?'方案还需调整，先查看原因':'先说说想拍什么',detail:'直接描述想法即可；有参考视频时，也可以选择参考视频创作。',complete:false};
}
