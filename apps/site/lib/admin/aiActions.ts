"use server";
import {cookies} from 'next/headers';
import {SESSION_COOKIE} from '@/lib/adminAuth';
import {revalidatePath} from 'next/cache';
import {getConsoleSession} from './consoleSessions';
import {audited,consoleActor} from './audit';
import {AIConfigError,resolveAIServiceForTest,saveAIService,setMediaServicesEnabled} from '@/lib/ai/serviceConfig';
import {isAIService,type AIServiceBatchResult,type AIServiceSaveResult,type AIServiceTestResult} from '@/lib/ai/serviceCatalog';
import {probeAIService} from '@/lib/ai/serviceProbe';
const errors:Record<string,string>={input:'配置内容格式不正确，请核对后重新保存。',base_url:'接口地址未通过校验，请核对服务平台提供的官方 Base URL；Qwen 地址须以 /compatible-mode/v1 结尾。',key_format:'API Key 中含有空格、换行或控制字符，请重新复制完整密钥。',storage:'请检查服务器的密钥加密设置，或重新填写 API Key。',missing_key:'首次配置需要填写 API Key。',conflict:'配置已被其他管理员修改。请另开此页核对最新配置后再修改；当前输入已保留。',save:'暂时无法保存，请稍后重试。'};
export async function saveAIServiceAction(form:FormData):Promise<AIServiceSaveResult>{
 try{
  const session=await getConsoleSession((await cookies()).get(SESSION_COOKIE)?.value);
  if(!session)return {status:'signed_out'};
  if(!session.recent)return {status:'reauth'};
  const id=form.get('service');if(!isAIService(id))return {status:'error',message:errors.input};
  const result=await audited(consoleActor(),'ai.service',id,()=>saveAIService({id,key:String(form.get('apiKey')??''),baseUrl:String(form.get('baseUrl')??''),enabled:form.get('enabled')==='on',revision:Number(form.get('revision'))}));
  revalidatePath('/admin/production/services');return {status:'saved',service:result.service};
 }catch(e){return {status:'error',message:errors[e instanceof AIConfigError?e.code:'save']??errors.save};}
}
export async function testAIServiceAction(form:FormData):Promise<AIServiceTestResult>{
 try{
  const session=await getConsoleSession((await cookies()).get(SESSION_COOKIE)?.value);
  if(!session)return {status:'signed_out'};
  const id=form.get('service');if(!isAIService(id))return {status:'error',message:errors.input};
  const creds=await resolveAIServiceForTest({id,key:String(form.get('apiKey')??''),baseUrl:String(form.get('baseUrl')??'')});
  const outcome=await probeAIService(creds);
  return outcome.ok?{status:'ok',message:outcome.message}:{status:'error',message:outcome.message};
 }catch(e){return {status:'error',message:errors[e instanceof AIConfigError?e.code:'save']??'连接测试未能完成，请稍后重试。'};}
}
export async function toggleMediaCircuitBreakerAction(enabled:boolean):Promise<AIServiceBatchResult>{
 try{
  const session=await getConsoleSession((await cookies()).get(SESSION_COOKIE)?.value);
  if(!session)return {status:'signed_out'};
  if(!session.recent)return {status:'reauth'};
  const services=await audited(consoleActor(),'ai.media_circuit_breaker',enabled?'resume':'pause',()=>setMediaServicesEnabled(Boolean(enabled)));
  revalidatePath('/admin/production/services');
  return {status:'updated',services,enabled:Boolean(enabled)};
 }catch{return {status:'error',message:'切换高成本媒体服务熔断状态失败，请稍后重试。'};}
}
