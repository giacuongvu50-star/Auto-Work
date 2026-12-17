import {prepareReferenceRegion,videoEffectHash} from '../../media/video/videoEffectMedia';
import {sameReferenceRegion,REFERENCE_REGION_AUDIO_NOTICE} from '@gravity/core';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { assertVideoFrameCoverage, creativeVisionPrompt, DEFAULT_REPLICA_OPTIONS, summarizeVideoReference, type Asset, type CreativeAnalysis, type VideoEffectSelection, type VideoReferenceBrief } from '@gravity/core';
import { checkedAssetPath } from '../../assets/library/assetOpen';
import { sampleReaVideo } from '../../media/video/reaVideo';
import type { ReaVideoEvidence } from '../../media/video/reaVideoCapture';
import { REFERENCE_ANALYSIS_VERSION } from '../../media/video/videoShotSampling';
import { vision } from '../../media/reference/referenceCreative';
import { currentProvider } from '../../llmProvider';
import { analyzeReplicaVideo, videoAnalysisAvailability } from '../../media/reference/replicaAnalysis';
import { analysisReplicaMedia, probeReplicaVideo } from '../../media/reference/replicaMedia';

export const GUIDED_REFERENCE_VERSION='reference-brief-2';
export interface GuidedReferenceRecord {
  version: typeof GUIDED_REFERENCE_VERSION; referenceId:string; fingerprint:string;
  selection:VideoEffectSelection; analysis:CreativeAnalysis;
  frames:{time:number;path:string}[]; referenceEvidence:ReaVideoEvidence; brief:VideoReferenceBrief;
}
interface Input {
  referenceId:string; path:string; hash:string; selection:VideoEffectSelection; root:string; dir:string;
  assets:Asset[]; key:string; check:()=>void; report:(message:string)=>void; refresh?:boolean;
}
/** Only source observations are cached; user intent and adaptations are planned separately. */
export async function inspectGuidedReference(input:Input):Promise<GuidedReferenceRecord> {
  const {referenceId,path,hash,selection,root,dir,assets,key,check,report}=input;
  const source=selection.region?await prepareReferenceRegion(path,dir,selection.region):path;check();
  const sourceHash=selection.region?videoEffectHash(source):hash;
  let cached:Pick<GuidedReferenceRecord,'analysis'|'frames'|'referenceEvidence'>|undefined;
  for(const asset of [...assets].sort((a,b)=>b.createdAt-a.createdAt)) {
    if(!asset.tags?.some(t=>t==='guided-reference-analysis'||t==='guided-video-plan'))continue;
    try {
      const record=JSON.parse(asset.body!);
      if(record.fingerprint!==hash||!sameReferenceRegion(record.selection?.region,selection.region)||record.selection?.start!==selection.start||record.selection?.end!==selection.end||record.referenceEvidence?.analysisVersion!==REFERENCE_ANALYSIS_VERSION||record.referenceEvidence.sourceSha256!==sourceHash)continue;
      assertVideoFrameCoverage(record.analysis,record.frames.map((f:{time:number})=>f.time));
      for(const frame of record.frames)await checkedAssetPath(root,frame.path);
      await checkedAssetPath(root,record.referenceEvidence.recordPath);
      if(dirname(record.referenceEvidence.recordPath)!==dirname(record.frames[0].path)||!existsSync(record.referenceEvidence.recordPath))continue;
      check();
      if(!input.refresh&&record.version===GUIDED_REFERENCE_VERSION&&record.brief)return {...record,referenceId,selection};
      cached??=record;
    }catch { check(); /* Missing, stale or out-of-workspace records are not evidence. */ }
  }
  let analysis=cached?.analysis,frames=cached?.frames,referenceEvidence=cached?.referenceEvidence;
  if(!analysis||!frames||!referenceEvidence) {
    const sample=await sampleReaVideo(source,dir,sourceHash,report,selection);check();
    report('正在核对参考画面的构图与时间点');
    const times=sample.frames.map(f=>f.time),prompt=creativeVisionPrompt('video',false,times);
    analysis=await vision(key,sample.data,prompt,{check});check();
    try {assertVideoFrameCoverage(analysis,times);}
    catch {analysis=await vision(key,sample.data,prompt+'逐项核对frameEvidence，不能遗漏或改写时间。',{check});check();assertVideoFrameCoverage(analysis,times);}
    frames=sample.frames;referenceEvidence=sample.evidence;
  }
  let observations:Omit<VideoReferenceBrief,'points'>={mode:'frames',notice:'仅分析采样画面；声音和连续动作尚未核对。',evidence:analysis.frameEvidence!.map((f,i)=>({id:`frame-${i+1}`,start:f.time,end:f.time,picture:f.facts,action:'',camera:'',speech:'',sound:'',uncertainty:f.uncertainty}))};
  const availability=await videoAnalysisAvailability();check();
  if(availability.available) {
    report('正在对齐这段参考的画面、动作和声音');
    try {
      // This input preserves audio. The separate generation reference intentionally stays silent.
      const clip=await analysisReplicaMedia(source,dir,selection.start,selection.end);check();
      const meta=await probeReplicaVideo(clip);check();
      if(Math.abs(meta.duration-(selection.end-selection.start))>.15)throw Error('片段时长不一致');
      const result=await analyzeReplicaVideo({path:clip,...meta,options:{...DEFAULT_REPLICA_OPTIONS,audio:meta.hasAudio?'original':'mute'},topic:'参考片段观察',intent:(selection.region?REFERENCE_REGION_AUDIO_NOTICE:'')+'只观察此片段。不推断人物身份、上下班、时间或目的地。不为用户创作新台词。'});check();
      observations={mode:'audio-video',model:result.model,hasAudio:meta.hasAudio,notice:meta.hasAudio?'已分析所选片段的声画与动作；转写和判断仍需核对。':'所选片段没有音轨；已分析画面与动作。',evidence:result.outline.shots.map((s,i)=>({id:`segment-${i+1}`,start:selection.start+s.start,end:Math.min(selection.end,selection.start+s.end),...s.observed,...(!meta.hasAudio?{speech:'',sound:'无音轨'}:{})}))};
    }catch {
      check(); // Never swallow a profile/session change as a provider fallback.
      observations.notice='声画分析未完成，本次仅使用采样画面；可重新分析。';
    }
  }
  if(selection.region)observations.notice+=' '+REFERENCE_REGION_AUDIO_NOTICE;
  report('正在提炼值得借鉴的表达方式');
  const brief=await summarizeVideoReference(currentProvider(),analysis,observations);check();
  return {version:GUIDED_REFERENCE_VERSION,referenceId,fingerprint:hash,selection,analysis,frames,referenceEvidence,brief};
}
