import {createHash} from 'node:crypto';
import {resolveWanService,type WanService} from './wanService';
export interface WanReadiness {available:boolean;reason:string;checkedAt:number}
let cached:{key:string;value:Promise<WanReadiness>;expires:number}|undefined;
/** Official compatible-mode models omit video models; this verifies connectivity, not video entitlement. */
export async function wanReadiness(resolved?:WanService):Promise<WanReadiness>{
 const checkedAt=Date.now();
 let config;try{config=resolved??await resolveWanService();}catch{return {available:false,reason:'视频服务配置暂时无法读取，请联系管理员检查。',checkedAt};}
 if(!config)return {available:false,reason:'Wan 尚未配置，请管理员检查 AI 服务中的 Qwen 官方连接（UniRouter 模式下检查 UniRouter）。',checkedAt};
 const key=createHash('sha256').update(config.provider+'\0'+config.modelsUrl+'\0'+config.key).digest('hex');
 if(cached?.key===key&&cached.expires>checkedAt)return cached.value;
 const value=(async()=>{
  try{
   const response=await fetch(config.modelsUrl,{headers:{Authorization:'Bearer '+config.key},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});
   if(!response.ok)return {available:false,reason:'暂时无法确认 Wan 通道，请检查服务连接后重新检测。',checkedAt};
   const result=await response.json();
   if(config.provider==='qwen'){
    const available=Array.isArray(result?.data)&&result.data.length>0;
    return {available,reason:available?'已连接千问官方服务。Wan 生成权限、余额与额度以提交结果为准。':'千问官方服务未返回有效模型列表，请检查连接后重新检测。',checkedAt};
   }
   const available=Array.isArray(result?.data)&&result.data.some((model:any)=>model?.id==='wan3.0-video');
   return {available,reason:available?'已检测到 Wan 3.0 通道。实际生成仍受服务余额和额度限制。':'当前密钥的模型列表未提供 Wan 3.0。请管理员核对视频通道或更换有权限的密钥，再重新检测。',checkedAt};
  }catch{return {available:false,reason:'Wan 通道检测未完成。请稍后重新检测；本次没有提交生成。',checkedAt};}
 })();
 cached={key,value,expires:checkedAt+15000};return value;
}
