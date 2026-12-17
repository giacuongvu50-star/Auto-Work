import {applyVideoWatermarkRule} from '../../../../packages/core/src/prompts/videoVisualRules';
import {isVideoDurationValid} from '@gravity/core';
import {wanInput,WAN_CREATE_PATH} from '../../../../packages/core/src/providers/wan';
export type MediaKind='image'|'video'|'speech'|'vision'|'search';
const obj=(v:unknown):Record<string,any>=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('input');return v;};
const text=(v:unknown,max:number)=>{if(typeof v!=='string'||!v.trim()||v.length>max)throw Error('input');return v;};
function data(v:unknown,type:'image'|'video'|'audio',max:number){const value=text(v,max);if(!new RegExp('^data:'+type+'/(?:png|jpeg|webp|mp4|mp3|mpeg|wav);base64,[A-Za-z0-9+/]+={0,2}$').test(value))throw Error('input');return value;}
export function mediaInput(path:string,raw:unknown):{kind:MediaKind;body:Record<string,unknown>}{
 if(path===WAN_CREATE_PATH)return {kind:'video',body:wanInput(raw)};
 const b=obj(raw);
 if(path==='/v1/image_generation'){
  if(!['image-01','image-01-live'].includes(b.model)||!['1:1','3:4','4:3','16:9','9:16'].includes(b.aspect_ratio))throw Error('input');
  const body:Record<string,unknown>={model:b.model,prompt:text(b.prompt,6000),aspect_ratio:b.aspect_ratio,response_format:'base64',n:1};
  if(b.width!==undefined||b.height!==undefined){if(b.model!=='image-01'||![1152,1536,2048].includes(b.width)||![1152,1536,2048].includes(b.height))throw Error('input');body.width=b.width;body.height=b.height;}
  if(b.style!==undefined){const style=obj(b.style);if(b.model!=='image-01-live'||!['漫画','元气','中世纪','水彩'].includes(style.style_type))throw Error('input');body.style={style_type:style.style_type,style_weight:0.8};}
  if(b.subject_reference!==undefined){if(!Array.isArray(b.subject_reference)||b.subject_reference.length!==1)throw Error('input');const ref=obj(b.subject_reference[0]);body.subject_reference=[{type:'character',image_file:data(ref.image_file,'image',10_000_000)}];}
  return {kind:'image',body};
 }
 if(path==='/v1/video_generation'||path==='/v2/video_generation'){
  const model=path.startsWith('/v2')?(b.model==='MiniMax-H3-Lite'?'MiniMax-H3-Lite':'MiniMax-H3'):'MiniMax-Hailuo-2.3';if(b.model!==model||!isVideoDurationValid(model,b.resolution,b.duration))throw Error('input');
  const body:Record<string,unknown>={model,resolution:b.resolution,duration:b.duration};
  if(model==='MiniMax-Hailuo-2.3'){body.prompt=text(applyVideoWatermarkRule(text(b.prompt,12000)),12000);body.prompt_optimizer=false;}
  else{
   if(!['16:9','9:16'].includes(b.ratio)||!Array.isArray(b.content)||b.content.length<1||b.content.length>12)throw Error('input');
   let texts=0,images=0,videos=0,audios=0;
   body.content=b.content.map((v:unknown)=>{const c=obj(v);if(c.type==='text'){texts++;return {type:'text',text:text(applyVideoWatermarkRule(text(c.text,12000),true),12000)};}
    if(c.type==='image_url'&&c.role==='reference_image'){images++;return {type:c.type,role:c.role,image_url:{url:data(obj(c.image_url).url,'image',7*1024*1024)}};}
    if(c.type==='video_url'&&c.role==='reference_video'){videos++;return {type:c.type,role:c.role,video_url:{url:data(obj(c.video_url).url,'video',28*1024*1024)}};}
    if(c.type==='audio_url'&&c.role==='reference_audio'){audios++;return {type:c.type,role:c.role,audio_url:{url:data(obj(c.audio_url).url,'audio',10_000_000)}};}throw Error('input');});
   if(texts!==1||images>9||videos>1||audios>1)throw Error('input');body.ratio=b.ratio;
  }
  return {kind:'video',body};
 }
 if(path==='/v1/t2a_v2'){
  const voice=obj(b.voice_setting);if(b.model!=='speech-2.6-turbo'||!['Chinese (Mandarin)_Reliable_Executive','Chinese (Mandarin)_News_Anchor'].includes(voice.voice_id))throw Error('input');
  return {kind:'speech',body:{model:b.model,text:text(b.text,3000),stream:false,output_format:'hex',language_boost:'Chinese',voice_setting:{voice_id:voice.voice_id,speed:1,vol:1,pitch:0},audio_setting:{sample_rate:32000,bitrate:128000,format:'mp3',channel:1}}};
 }
 if(path==='/v1/coding_plan/vlm')return {kind:'vision',body:{image_url:data(b.image_url,'image',10_000_000),prompt:text(b.prompt,20000)}};
 if(path==='/v1/coding_plan/search')return {kind:'search',body:{q:text(b.q,1000)}};
 throw Error('input');
}
export async function boundedJson(body:ReadableStream<Uint8Array>|null,limit:number):Promise<any>{
 const reader=body?.getReader();if(!reader)throw Error('body');const chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw Error('size');chunks.push(value);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
