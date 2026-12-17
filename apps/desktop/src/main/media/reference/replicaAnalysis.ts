import {readFileSync,statSync} from 'node:fs';
import {parseReplicaOutline,parseReplicaDifferences,type ReplicaOptions,type ReplicaShot} from '@gravity/core';
import {apiBaseUrl,getApiToken} from '../../apiClient';
import {validateApiBaseUrl} from '../../apiTransport';
import {assertSessionWork} from '../../sessionWork';
export const DEFAULT_VIDEO_ANALYSIS_MODEL='qwen3.8-omni-flash';
export interface VideoAnalysisAvailability {available:boolean;message?:string}
function connection(){
 assertSessionWork();const base=validateApiBaseUrl(apiBaseUrl()??''),token=getApiToken();
 if(!base||!token)throw Error('请先登录，再使用音视频分析。');
 return {base,token};
}
export async function videoAnalysisAvailability():Promise<VideoAnalysisAvailability>{
 try{
  const {base,token}=connection();const response=await fetch(base+'/api/v1/proxy/video-analysis',{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(10000)});
  if(response.status===401)return {available:false,message:'请先登录，再使用音视频分析。'};
  if(!response.ok)throw Error();const status=await response.json() as {available?:boolean};
  return status.available===true?{available:true}:{available:false,message:'音视频分析服务暂不可用，请稍后再试。'};
 }catch{return {available:false,message:!getApiToken()?'请先登录，再使用音视频分析。':'音视频分析服务暂不可用，请稍后再试。'};}
}
export async function requestVideoAnalysis(files:string[],payload:Record<string,unknown>):Promise<{result:string;model:string}>{
 const {base,token}=connection();
 if(!files.length||files.length>2||files.some(p=>4*Math.ceil(statSync(p).size/3)>=10_000_000))throw Error('参考视频过大，请缩短后重试。');
 const videos=files.map(p=>'data:video/mp4;base64,'+readFileSync(p).toString('base64'));
 let response:Response;
 try{response=await fetch(base+'/api/v1/proxy/video-analysis',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(210000),body:JSON.stringify({...payload,videos})});}
 catch{throw Error('音视频分析连接中断，请稍后重试；已有制作单已保留。');}
 if(!response.ok)throw Error(response.status===401?'登录已过期，请重新登录。':response.status===402?'当前分析额度不足，请稍后再试。':response.status===429?'分析请求较多，请稍后再试。':'音视频分析服务暂不可用，请稍后再试。');
 // Bound response bytes and suppress any raw server/upstream error details.
 let text='';const reader=response.body?.getReader();if(!reader)throw Error('音视频分析未完整返回，请重试。');
 const decoder=new TextDecoder();let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>800000)throw Error();text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}
 catch{throw Error('音视频分析未完整返回，请重试。');}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 let body:{result?:unknown;model?:unknown};try{body=JSON.parse(text);}catch{throw Error('音视频分析结果无效，请重试。');}
 if(typeof body.result!=='string'||!body.result||body.result.length>180000||typeof body.model!=='string'||!/^qwen3\.8-omni-flash(?:-\d{4}-\d{2}-\d{2})?$/.test(body.model))throw Error('音视频分析结果无效，请重试。');
 assertSessionWork();if(getApiToken()!==token||apiBaseUrl()!==base)throw Error('登录状态已改变，请重新载入。');
 return {result:body.result,model:body.model};
}
export async function analyzeReplicaVideo(input:{path:string;duration:number;hasAudio:boolean;options:ReplicaOptions;topic:string;intent:string}){
 const {path,...data}=input;const response=await requestVideoAnalysis([path],{operation:'analyze',...data});
 const outline=parseReplicaOutline(response.result,input.duration);
 if(!input.hasAudio&&outline.shots.some(s=>s.observed.speech))throw Error('无音轨视频返回了对白，分析结果未通过检查，请重试。');
 return {outline,model:response.model};
}
export async function reviewReplicaVideo(reference:string,result:string,shot:ReplicaShot,options:ReplicaOptions){
 const response=await requestVideoAnalysis([reference,result],{operation:'review',shot,options});
 return {items:parseReplicaDifferences(response.result,shot.end-shot.start),model:response.model};
}
