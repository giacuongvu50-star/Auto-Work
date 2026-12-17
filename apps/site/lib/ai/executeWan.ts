import {WAN_CREATE_PATH,WAN_QUERY_PATH,wanInput} from '../../../../packages/core/src/providers/wan';
import {resolveWanService,WanEndpointChanged,type WanService} from './wanService';
import {wanReadiness} from './wanReadiness';
import {boundedJson} from './mediaInput';
import {sharedRateLimitGate} from '@/lib/api/sharedRateLimit';
import {parseVideoUnit,VideoQuotaError,VideoPendingError} from './videoUsage';
import {reserveMedia,markMedia,ownedMedia,previousMediaRequest,releaseRejectedRequestKey,MediaQuotaError,MediaUnitConflictError} from './mediaUsage';
const json=(v:unknown,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
/** The client protocol stays stable; only the server chooses the credential and upstream path. */
export async function executeWan(req:Request,user:{id:string}) {
  const denied=await sharedRateLimitGate('wan:'+user.id,40,60_000);if(denied)return denied;
  let config:WanService|null=null;
  let input:any;
  try{input=await boundedJson(req.body,45*1024*1024);}catch{return json({error:'视频参数或素材大小无效。'},400);}
  let body:Record<string,any>|undefined,requestId:string|undefined;
  let owned:Awaited<ReturnType<typeof ownedMedia>>|undefined=undefined;
  const querying=input?.method==='GET', path=input?.path;
  try {
    if(querying){
      const taskId=typeof path==='string'&&path.startsWith(WAN_QUERY_PATH)?path.slice(WAN_QUERY_PATH.length):null;
      if(!id(taskId))return json({error:'视频任务编号无效。'},400);
      owned=await ownedMedia(user.id,taskId,undefined);
      if(!owned||owned.api_path!==WAN_CREATE_PATH)return json({error:'找不到此账号的 Wan 任务。'},404);
      config=await resolveWanService(owned.base_url);
    }else{
      if(input?.method!=='POST'||path!==WAN_CREATE_PATH)return json({error:'不支持的视频操作。'},400);
      let unit;
      try{body=wanInput(input.body);unit=parseVideoUnit(input.videoUnit);if(!id(input.requestKey))throw Error();}catch{return json({error:'Wan 视频参数或计量标识无效。'},400);}
      const previous=await previousMediaRequest(user.id,input.requestKey);
      if(previous?.status==='rejected')await releaseRejectedRequestKey(user.id,input.requestKey);
      else if(previous){
        if(previous.video_unit_key!==unit.key)return json({error:'原请求的计量阶段不一致。'},409);
        if(previous.task_id){
          const saved=await ownedMedia(user.id,previous.task_id,undefined);
          if(saved?.api_path!==WAN_CREATE_PATH)return json({error:'请求标识已用于其他视频服务。'},409);
          return json({task_id:previous.task_id});
        }
        return json({code:'MEDIA_SUBMISSION_UNKNOWN',error:'原请求结果尚未确认，请恢复原任务，不会重复提交。'},409);
      }
      config=await resolveWanService();
      if(!config)return json({error:'Wan 尚未配置，请管理员检查 AI 服务中的 Qwen 官方连接（UniRouter 模式下检查 UniRouter）。'},503);
      const readiness=await wanReadiness(config);
      if(!readiness.available)return json({code:'WAN_CHANNEL_UNAVAILABLE',error:readiness.reason},503);
      requestId=await reserveMedia(user.id,'video',path,config.baseUrl,unit,input.requestKey);
    }
  }catch(e){return json({error:e instanceof WanEndpointChanged?'任务接入地址已改变，请恢复原配置后查询。':e instanceof VideoPendingError||e instanceof MediaUnitConflictError?'已有视频任务正在处理，请先恢复原任务。':e instanceof VideoQuotaError||e instanceof MediaQuotaError?'今日视频额度已用完。':'视频服务暂不可用，请管理员检查 Wan 配置。'},e instanceof WanEndpointChanged||e instanceof VideoPendingError||e instanceof MediaUnitConflictError?409:e instanceof VideoQuotaError||e instanceof MediaQuotaError?402:503);}
  if(!config)return json({error:'原任务的视频服务未启用，请管理员恢复对应的 Qwen 或 UniRouter 配置。'},503);
  try{
    const upstreamPath=querying?config.queryPath+path.slice(WAN_QUERY_PATH.length):config.createPath;
    const response=await fetch(config.baseUrl+upstreamPath,{method:querying?'GET':'POST',redirect:'error',signal:AbortSignal.any([req.signal,AbortSignal.timeout(180000)]),headers:{Authorization:'Bearer '+config.key,...(!querying?{'Content-Type':'application/json','X-DashScope-Async':'enable'}:{})},...(body?{body:JSON.stringify(body)}:{})});
    if(!response.ok){
      const detail=await boundedJson(response.body,64*1024).catch(()=>null);
      // UniRouter 用 HTTP 503 + model_not_found 表示没有路由，属于明确未提交。
      const noChannel=(detail?.code??detail?.error?.code)==='model_not_found';
      if(requestId&&(noChannel||response.status>=400&&response.status<500&&response.status!==408))await markMedia(requestId,'rejected');
      const vendorCode=detail?.code??detail?.error?.code;
      if(response.status===402||['insufficient_user_quota','insufficient_quota','InsufficientBalance','Arrearage'].includes(vendorCode))return json({code:'WAN_PROVIDER_BALANCE',error:'Wan 服务账户余额不足，请在当前服务商账户充值后再继续；本次没有创建视频任务。'},502);
      if(noChannel)return json({code:'WAN_CHANNEL_UNAVAILABLE',error:'当前服务没有 Wan 3.0 可用通道，请管理员核对模型权限。本次没有创建视频任务。'},502);
      return json({error:response.status===401||response.status===403?'Wan 密钥不可用或没有模型权限，请检查平台配置。':response.status===402?'Wan 服务余额不足，请在平台检查余额。':response.status===429?'Wan 请求过多或额度不足，请稍后重试。':querying?'Wan 查询失败，请恢复原任务重试。':'Wan 未接受请求或结果尚未确认，请先查看已有任务。'},502);
    }
    const result=await boundedJson(response.body,128*1024),output=result?.output;
    if(requestId){
      if(!id(output?.task_id))throw Error('MISSING_TASK');
      await markMedia(requestId,'submitted',output.task_id);
      return json({task_id:output.task_id});
    }
    if(!owned||!output||output.task_id!==path.slice(WAN_QUERY_PATH.length))throw Error('INVALID_TASK');
    const statuses:Record<string,string>={PENDING:'queued',RUNNING:'running',SUCCEEDED:'succeeded',FAILED:'failed',CANCELED:'cancelled'};
    const status=statuses[output.task_status];if(!status)throw Error('UNKNOWN_TASK');
    if(status==='succeeded'){
      const url=new URL(output.video_url);
      if(url.protocol!=='https:'||url.username||url.password)throw Error('INVALID_VIDEO_URL');
      await markMedia(owned.id,'ready');
    }
    if(status==='failed'||status==='cancelled')await markMedia(owned.id,'rejected');
    return json({task:{id:output.task_id,status,content:status==='succeeded'?{url:output.video_url}:{},duration:result.usage?.output_video_duration??result.usage?.duration,resolution:result.usage?.SR?`${result.usage.SR}P`:undefined,...(status==='failed'||status==='cancelled'?{error:{message:'Wan 视频生成未完成，请检查平台任务日志。'}}:{})}});
  }catch{return json({code:requestId?'MEDIA_SUBMISSION_UNKNOWN':'MEDIA_QUERY_FAILED',error:requestId?'Wan 提交结果尚未确认，请保留原任务，避免重复提交。':'Wan 查询未完成，请恢复原任务。'},502);}
}
