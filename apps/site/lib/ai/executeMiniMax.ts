import {parseVideoUnit,completeVideoUnit,videoUsage,VideoQuotaError,VideoPendingError} from '@/lib/ai/videoUsage';
import {sharedRateLimitGate} from '@/lib/api/sharedRateLimit';
import {resolveAIService} from '@/lib/ai/serviceConfig';
import {boundedJson,mediaInput} from '@/lib/ai/mediaInput';
import {mediaFailure} from '@/lib/ai/mediaFailure';
import {MEDIA_SERVICE_MESSAGES} from '../../../../packages/core/src/providers/mediaServiceErrors';
import {reserveMedia,markMedia,ownedMedia,recordMediaFile,previousMediaRequest,releaseRejectedRequestKey,adoptVideoUnit,MediaQuotaError,MediaUnitConflictError} from '@/lib/ai/mediaUsage';
import {recordOpsEvent} from '@/lib/opsEvents';
const OPS_REPORTED_CODES = new Set([
  'MEDIA_PROVIDER_BALANCE',
  'MEDIA_PROVIDER_AUTH',
  'MEDIA_PROVIDER_MODEL',
  'MEDIA_PROVIDER_BUSY',
  'MEDIA_PROVIDER_ERROR',
  'MEDIA_PROVIDER_PAYMENT',
  'MEDIA_PROVIDER_USAGE_LIMIT',
]);
const json=(v:unknown,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const unavailable=()=>json({code:'MEDIA_SERVICE_UNAVAILABLE',error:'媒体服务暂不可用，请稍后重试。'},503);
const notReady=()=>json({code:'MEDIA_SERVICE_NOT_READY',error:'平台 MiniMax 服务尚未配置或启用，请在管理后台的 AI 服务中完成配置。本次未提交生成，也未扣额度。'},503);
const configFailure=(e:unknown)=>e&&typeof e==='object'&&'code' in e&&e.code==='storage'?json({code:'MEDIA_SERVICE_CONFIG_ERROR',error:'平台 MiniMax 配置暂时无法读取，请管理员检查密钥加密配置。本次未提交生成，也未扣额度。'},503):unavailable();
const identifier=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
/** Fixed vendor operations, bounded payloads, server-owned credentials and per-user jobs. */
export async function executeMiniMax(req:Request, user:{id:string}){
 const auth={user};
 const denied=await sharedRateLimitGate('minimax:'+auth.user.id,40,60_000);if(denied)return denied;
 let input:any;try{input=await boundedJson(req.body,45*1024*1024);}catch{return json({error:'媒体参数无效或文件过大。'},400);}
 if(input?.action==='delivered'){
  try{await completeVideoUnit(auth.user.id,parseVideoUnit(input.unit),input.taskIds);return json({ok:true});}catch{return json({error:'视频交付尚未确认，请保留已保存结果后重试同步。'},409);}
 }
 let config:Awaited<ReturnType<typeof resolveAIService>>;try{config=await resolveAIService('minimax');}catch(e){return configFailure(e);}if(!config)return notReady();
 if(!input||typeof input.path!=='string')return json({error:'媒体参数无效。'},400);
 let path=input.path,body:Record<string,unknown>|undefined,requestId:string|undefined,owned:{id:string;base_url:string;api_path:string;video_unit_key?:string|null}|undefined;
 const querying=input.method==='GET';
 if(querying){
  let taskId:string|undefined,fileId:string|undefined;
  const v2=/^\/v2\/query\/video_generation\/([A-Za-z0-9_-]{1,200})$/.exec(path);
  const v1=/^\/v1\/query\/video_generation\?task_id=([A-Za-z0-9_-]{1,200})$/.exec(path);
  const file=/^\/v1\/files\/retrieve\?file_id=([A-Za-z0-9_-]{1,200})$/.exec(path);
  if(v2||v1)taskId=(v2??v1)![1];else if(file)fileId=file[1];else return json({error:'不支持的查询。'},400);
  try{owned=await ownedMedia(auth.user.id,taskId,fileId);}catch{return unavailable();}
  if(!owned||taskId&&owned.api_path!==(v2?'/v2/video_generation':'/v1/video_generation'))return json({error:'找不到此账号的视频任务。'},404);
  if(input.videoUnit && !owned.video_unit_key){try{await adoptVideoUnit(auth.user.id,owned.id,parseVideoUnit(input.videoUnit));}catch{return json({error:'暂时无法恢复视频计数阶段。'},409);}}
  if(owned.base_url!==config.baseUrl)return json({error:'任务服务地域已改变，请联系管理员恢复原地域后查询。'},409);
 }else{
  let checked;try{if(input.method!=='POST'||path.startsWith('/v1/wan/'))throw Error();checked=mediaInput(path,input.body);if(input.videoUnit!==undefined)parseVideoUnit(input.videoUnit);}catch{return json({error:'媒体参数无效。'},400);}
  body=checked.body;
  if(input.requestKey!==undefined){
   if(!identifier(input.requestKey))return json({error:'视频请求标识无效。'},400);
   const previous=await previousMediaRequest(auth.user.id,input.requestKey);
   if(previous?.status==='rejected'){await releaseRejectedRequestKey(auth.user.id,input.requestKey);}else if(previous){if(previous.video_unit_key!==input.videoUnit?.key)return json({error:'视频请求阶段已改变。'},409);if(previous.task_id)return json({task_id:previous.task_id,base_resp:{status_code:0}});return json({error:'原请求结果尚未确认，请保留任务，不会重复提交。'},409);}
  }
  try{requestId=await reserveMedia(auth.user.id,checked.kind,path,config.baseUrl,...(input.videoUnit?[parseVideoUnit(input.videoUnit),input.requestKey] as const:[]));}catch(e){return json({error:e instanceof MediaUnitConflictError?'这版视频已有生成记录，请恢复已有任务；重新生成须使用新的计量标识。':e instanceof VideoPendingError?'剩余额度有任务正在处理，请先查看已有任务；尚未计入成功用量。':e instanceof MediaQuotaError||e instanceof VideoQuotaError?'今日媒体额度已用完，请明天再试。':'媒体服务暂不可用，请稍后重试。'},e instanceof VideoPendingError||e instanceof MediaUnitConflictError?409:e instanceof MediaQuotaError||e instanceof VideoQuotaError?402:503);}
 }
 const signal=AbortSignal.any([req.signal,AbortSignal.timeout(180000)]);
 try{
  const upstream=await fetch(config.baseUrl+path,{method:querying?'GET':'POST',headers:{Authorization:'Bearer '+config.key,'Content-Type':'application/json'},redirect:'error',signal,...(body?{body:JSON.stringify(body)}:{})});
  const failure=(payload:unknown)=>{
   const result=mediaFailure(upstream.status,payload,querying);
   // Operational evidence only: no credentials, prompts, raw vendor text, or signed URLs.
   console.warn('media_provider_failure',{requestId:requestId??owned?.id,operation:querying?'query':'submit',httpStatus:upstream.status,vendorCode:result.vendorCode,code:result.code});
   if(OPS_REPORTED_CODES.has(result.code)){
    void recordOpsEvent(`ai_media_${result.code.toLowerCase()}`,{service:'minimax',code:result.code,vendorCode:result.vendorCode??null,operation:querying?'query':'submit'});
   }
   return json(result,502);
  };
  if(!upstream.ok){const detail=await boundedJson(upstream.body,64*1024).catch(()=>null);if(requestId&&upstream.status<500)await markMedia(requestId,'rejected');return failure(detail);}
  const result=await boundedJson(upstream.body,50*1024*1024);
  if(!result||typeof result!=='object'||Array.isArray(result))throw Error();
  if(result.base_resp?.status_code){if(requestId)await markMedia(requestId,'rejected');return failure(result);}
  if(requestId){
   if(path.endsWith('/video_generation')){if(!identifier(result.task_id))throw Error();await markMedia(requestId,'submitted',result.task_id);return json({task_id:result.task_id,base_resp:{status_code:0}});}
   await markMedia(requestId,'completed');
  }
  if(owned&&path.startsWith('/v1/query/')&&result.status==='Success'){if(!identifier(result.file_id))throw Error();await recordMediaFile(owned.id,result.file_id);}
  if(owned&&path.startsWith('/v2/query/')){
   if(result.task?.status==='succeeded' && typeof result.task?.content?.url==='string' && result.task.content.url)await markMedia(owned.id,'ready');
   if(['failed','cancelled'].includes(result.task?.status))await markMedia(owned.id,'rejected');
  }
  if(owned&&path.startsWith('/v1/files/')&&typeof result.file?.download_url==='string'&&result.file.download_url)await markMedia(owned.id,'ready');
  if(owned&&path.startsWith('/v1/query/')&&result.status==='Fail')await markMedia(owned.id,'rejected');
  // Only response fields consumed by the client are forwarded; no raw provider errors or echoes.
  if(path.startsWith('/v2/query/'))return json({task:{id:result.task?.id,status:result.task?.status,content:{url:result.task?.content?.url},resolution:result.task?.resolution,duration:result.task?.duration,...(['failed','cancelled'].includes(result.task?.status)?{error:{message:'视频生成未完成'}}:{})}});
  if(path.startsWith('/v1/query/'))return json({status:result.status,file_id:result.file_id,base_resp:{status_code:0}});
  if(path.startsWith('/v1/files/'))return json({file:{download_url:result.file?.download_url},base_resp:{status_code:0}});
  if(path==='/v1/image_generation')return json({data:{image_base64:result.data?.image_base64,image_urls:result.data?.image_urls},metadata:{failed_count:result.metadata?.failed_count},base_resp:{status_code:0}});
  if(path==='/v1/t2a_v2')return json({data:{audio:result.data?.audio},extra_info:{audio_length:result.extra_info?.audio_length},base_resp:{status_code:0}});
  if(path==='/v1/coding_plan/vlm')return json({content:result.content,base_resp:{status_code:0}});
  return json({organic:Array.isArray(result.organic)?result.organic.slice(0,8).map((r:any)=>({title:r.title,link:r.link,snippet:r.snippet})):[],base_resp:{status_code:0}});
 }catch{const code=requestId?'MEDIA_SUBMISSION_UNKNOWN':'MEDIA_QUERY_FAILED';console.warn('media_provider_failure',{requestId:requestId??owned?.id,operation:querying?'query':'submit',code});return json({code,error:MEDIA_SERVICE_MESSAGES[code]},502);}
}
