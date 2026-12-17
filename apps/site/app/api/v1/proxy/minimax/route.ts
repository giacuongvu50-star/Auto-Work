import {executeMiniMax} from '@/lib/ai/executeMiniMax';
import {videoUsage} from '@/lib/ai/videoUsage';
import {requireAuth} from '@/lib/api/requireAuth';
import {resolveAIService} from '@/lib/ai/serviceConfig';
export const runtime='nodejs';
export const maxDuration=240;
const json=(v:unknown,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const unavailable=()=>json({code:'MEDIA_SERVICE_UNAVAILABLE',error:'媒体服务暂不可用，请稍后重试。'},503);
const configFailure=(e:unknown)=>e&&typeof e==='object'&&'code' in e&&e.code==='storage'?json({code:'MEDIA_SERVICE_CONFIG_ERROR',error:'平台 MiniMax 配置暂时无法读取，请管理员检查密钥加密配置。本次未提交生成，也未扣额度。'},503):unavailable();
export async function GET(req:Request){
 const auth=await requireAuth(req);if('response'in auth)return auth.response;
 if(new URL(req.url).searchParams.get('usage')==='video'){
  const usage=await videoUsage(auth.user.id);let serviceNotice:string|undefined;
  try{if(!await resolveAIService('minimax'))serviceNotice='平台 MiniMax 尚未配置或启用，请在管理后台的 AI 服务中配置后重试。';}catch{serviceNotice='暂时无法读取平台 MiniMax 配置，请管理员检查服务。';}
  return json({...usage,...(serviceNotice?{serviceNotice}:{})});
 }
 try{return await resolveAIService('minimax')?json({available:true}):json({available:false,code:'MEDIA_SERVICE_NOT_READY'});}catch(e){return configFailure(e);}
}
export async function POST(req:Request){
 const auth=await requireAuth(req);if('response'in auth)return auth.response;
 return executeMiniMax(req,auth.user);
}
