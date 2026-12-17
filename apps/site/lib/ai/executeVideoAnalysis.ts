import {resolveAIService} from '@/lib/ai/serviceConfig';
import {sharedRateLimitGate} from '@/lib/api/sharedRateLimit';
import {consumeQuota,settleQuota,recordUsage,QuotaExceededError,type ConsumeQuotaResult,type ConsumeQuotaInput} from '@/lib/billing/quota';
import {recordOpsEvent} from '@/lib/opsEvents';
import {genId} from '@gravity/core';
import {DEFAULT_VIDEO_ANALYSIS_MODEL,requestVideoAnalysis,type VideoUsage} from '@/lib/ai/qwenVideo';
import {MAX_VIDEO_REQUEST_BYTES,parseVideoAnalysisRequest} from '@/lib/ai/replicaVideoInput';
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
async function configuration(){try{return await resolveAIService('qwen');}catch{return null;}}
export async function executeVideoAnalysis(req:Request,userId:string,editor?:{system:string;prompt:string;video:string}){
 const denied=await sharedRateLimitGate('video-analysis:'+userId,4,60_000);if(denied)return denied;
 const config=await configuration();if(!config)return json({error:'音视频分析服务暂不可用，请稍后再试。'},503);
 let input:ReturnType<typeof parseVideoAnalysisRequest>;
 try{
  if(editor){
   input={videos:[editor.video],system:editor.system,prompt:editor.prompt,mode:'production-review'};
  }else{
   const reader=req.body?.getReader();if(!reader)return json({error:'缺少参考视频'},400);
   let size=0;const chunks:Uint8Array[]=[];
   try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_VIDEO_REQUEST_BYTES){await reader.cancel();return json({error:'参考视频过大，请缩短后重试。'},413);}chunks.push(value);}}finally{reader.releaseLock();}
   input=parseVideoAnalysisRequest(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  }
 }catch{return json({error:'参考视频或分析参数无效。'},400);}
 if(req.signal.aborted)return json({error:'分析已取消'},499);
 const requestId=genId('video_analysis'),model=DEFAULT_VIDEO_ANALYSIS_MODEL,quotaKind='llm_flash' as const;
 // Media token count is not derivable from encoded bytes. Reserve a server-owned
 // conservative estimate, then settle actual multimodal usage; missing usage stays estimated.
 const fastReview=input.mode==='production-review';
 const fastObservation=input.mode==='production-analyze';
 const outputLimit=fastReview?4096:fastObservation?16384:32768;
 const promptTokens=input.videos.length*131072+Buffer.byteLength(input.prompt+input.system),completionTokens=outputLimit;
 const accounting:ConsumeQuotaInput={userId:userId,tenantId:userId,quotaKind,model,requestDedupeKey:requestId,estimatedTokens:promptTokens+completionTokens,promptTokens,completionTokens};
 let reservation:ConsumeQuotaResult;
 try{reservation=await consumeQuota(accounting);}catch(e){return json({error:e instanceof QuotaExceededError?'当前分析额度不足，请稍后再试。':'分析服务暂不可用，请稍后再试。'},e instanceof QuotaExceededError?402:503);}
 const controller=new AbortController(),abort=()=>controller.abort();req.signal.addEventListener('abort',abort,{once:true});if(req.signal.aborted)abort();
 const timer=setTimeout(abort,fastReview?60000:fastObservation?90000:180000);let usage:VideoUsage|undefined,accepted=false;
 let result:Response;
 try{
  const output=await requestVideoAnalysis(config.key,model,input.videos,input.prompt,input.system,config.baseUrl,controller.signal,u=>{usage=u;},()=>{accepted=true;},()=>{accepted=false;},(fastReview||fastObservation)?{reasoningEffort:'none',maxTokens:outputLimit}:{});
  result=json({result:output,model});
 }catch{result=json({error:'音视频分析未完成，请稍后重试；已有制作单已保留。'},controller.signal.aborted?504:502);}
 finally{clearTimeout(timer);req.signal.removeEventListener('abort',abort);}
 const measured=usage??{promptTokens:accepted?promptTokens:0,completionTokens:accepted?completionTokens:0};
 try{
  await settleQuota({tenantId:userId,quotaKind,reservationId:reservation.reservationId,periodStart:reservation.periodStart,actualTokens:measured.promptTokens+measured.completionTokens});
  if(measured.promptTokens+measured.completionTokens>0)await recordUsage({...accounting,...measured,estimatedTokens:measured.promptTokens+measured.completionTokens,estimated:!usage,requestId});
 }catch{await recordOpsEvent('recordUsage_failed',{user:userId,model,kind:quotaKind,requestId});}
 return result;
}
