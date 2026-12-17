import {h3TimingNote,productionShotPrompt,referenceBindingText,type ProductionBrief,type ProductionScript,type VideoReferenceBinding} from '@gravity/core';
import {WAN_CREATE_PATH} from '../../../../../packages/core/src/providers/wan';
import {mediaInput} from '@/lib/ai/mediaInput';
import type {MediaSpec} from '../contracts';
export type ContinuityFrame={data:string;purpose:Exclude<VideoReferenceBinding['purpose'],'source'>};
/** Build labels from the exact submitted order, for both providers. No model call or submission. */
export function attachContinuityInputs(spec:MediaSpec,frames:ContinuityFrame[],context?:{brief:ProductionBrief;script:ProductionScript;index:number;openingArtReference?:boolean},repair?:string):MediaSpec {
 const wan=spec.path===WAN_CREATE_PATH&&spec.body.model==='wan3.0-video';
 const h3=spec.path==='/v2/video_generation'&&(spec.body.model==='MiniMax-H3'||spec.body.model==='MiniMax-H3-Lite');
 if(!wan&&!h3)throw Error('CONTINUITY_MODEL_UNSUPPORTED');
 const body=structuredClone(spec.body) as any;
 const entries:any[]=wan?(body.input.media??=[]):body.content;
 // A plain appearance reference cannot pin an opening frame. With no source media
 // to preserve, use Wan's mutually exclusive first/last-frame mode for continuity.
 const previousEnd=frames.filter(f=>f.purpose==='previous-end'),nextStart=frames.filter(f=>f.purpose==='next-start');
 if(previousEnd.length>1||nextStart.length>1)throw Error('CONTINUITY_BOUNDARY_CONFLICT');
 const pinned=wan&&entries.length===0&&previousEnd.length===1;
 const boundaryNotes:string[]=[];
 if(pinned){
  entries.push({type:'first_frame',url:previousEnd[0].data});
  boundaryNotes.push('首帧为前一镜实际结束状态：从这一帧的人物、手、门和机位位置继续，不重演已完成动作。');
  if(nextStart.length){entries.push({type:'last_frame',url:nextStart[0].data});boundaryNotes.push('尾帧为后续保留镜头的开始状态：本镜动作结束须衔接这一帧。');}
 }
 const imageType=wan?'reference_image':'image_url',videoType=wan?'reference_video':'video_url';
 let images=0,videos=0;const bindings:VideoReferenceBinding[]=[];
 for(const entry of entries){
  if(entry.type===imageType)bindings.push({type:'image',index:++images,purpose:context?.openingArtReference&&context.index===0&&images===1?'art-direction':'identity'});
  if(entry.type===videoType)bindings.push({type:'video',index:++videos,purpose:'source'});
  if(wan&&!pinned&&entry.type==='first_frame')boundaryNotes.push('已绑定严格首帧：起始构图、人物、手与道具位置以该帧为准，直接继续后续动作，不重置为更早的状态。');
  if(wan&&!pinned&&entry.type==='last_frame')boundaryNotes.push('已绑定严格尾帧：动作结束时须衔接该帧状态。');
 }
 for(const frame of pinned?[]:frames){
  if(++images>(wan?2:9))throw Error('CONTINUITY_REFERENCE_LIMIT');
  entries.push(wan?{type:'reference_image',url:frame.data}:{type:'image_url',role:'reference_image',image_url:{url:frame.data}});
  bindings.push({type:'image',index:images,purpose:frame.purpose});
 }
 const model=wan?'wan3.0-video':spec.body.model==='MiniMax-H3-Lite'?'MiniMax-H3-Lite':'MiniMax-H3';
 const text=h3?entries.find(e=>e.type==='text'):undefined;
 let prompt=wan?body.input.prompt:text?.text;
 if(typeof prompt!=='string')throw Error('SHOT_PROMPT_MISSING');
 if(context?.script.shots[context.index]?.render){
  if((context.brief.modelId??'MiniMax-H3-Lite')!==model)throw Error('CONTINUITY_MODEL_MISMATCH');
  prompt=productionShotPrompt(context.brief,context.script,context.index,bindings);
  const shot=context.script.shots[context.index];
  if(model==='MiniMax-H3')prompt+=h3TimingNote(Number(body.duration),shot.end-shot.start);
 }else if(frames.length&&!pinned) {
  prompt+='\n'+bindings.filter(b=>b.type==='image').map(b=>referenceBindingText(model,b)).join('\n');
 }
 if(boundaryNotes.length)prompt+='\n'+boundaryNotes.join('\n');
 if(repair)prompt+=wan?`\n仅修正当前镜头：${repair}。保留已确认的动作方向、人物和场景，不新增剧情。`:`\nApply only this user-approved correction to the current shot: ${JSON.stringify(repair)}. Preserve the approved direction, identity and scene; add no new story.`;
 if(context?.script.shots[context.index]?.render&&h3&&prompt.length>7000)throw Error('模型适配提示词过长，请精简后再提交');
 if(wan)body.input.prompt=prompt;else text.text=prompt;
 return {path:spec.path,body:mediaInput(spec.path,body).body};
}
