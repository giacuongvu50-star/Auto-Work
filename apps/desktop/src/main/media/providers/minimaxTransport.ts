/** 仅用于路由，不是服务商密钥。 */
export class MediaServiceError extends Error {}
import {MEDIA_SERVICE_MESSAGES as serviceMessages} from '../../../../../../packages/core/src/providers/mediaServiceErrors';
export const PLATFORM_MINIMAX='gravity-platform-minimax';
export async function platformMediaRequest(body?:unknown,method='POST',query='',signal?:AbortSignal|null,service:'minimax'|'wan'='minimax'):Promise<Response>{
 const {apiBaseUrl,getApiToken}=await import('../../apiClient');const {validateApiBaseUrl}=await import('../../apiTransport');const {assertSessionWork}=await import('../../sessionWork');
 assertSessionWork();const base=validateApiBaseUrl(apiBaseUrl()??''),token=getApiToken();if(!base||!token)throw Error('请先登录，再使用媒体服务。');
 const response=await fetch(base+'/api/v1/proxy/'+service+query,{method,redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(210000)]):AbortSignal.timeout(210000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
 assertSessionWork();if(getApiToken()!==token||apiBaseUrl()!==base){await response.body?.cancel();throw Error('登录状态已改变，请重新载入。');}
 if(!response.ok){const detail=await response.json().catch(()=>null);const known=typeof detail?.code==='string'?serviceMessages[detail.code]:undefined;if(known)throw new MediaServiceError(known);if(service==='wan'&&typeof detail?.error==='string')throw new MediaServiceError(detail.error);throw new MediaServiceError(response.status===402?'今日媒体额度已用完，请明天再试。':response.status===409?'已有媒体任务正在处理或等待结果确认，请先恢复原任务；未成功返回不计使用次数。':response.status===401?'登录已过期，请重新登录。':response.status===429?'媒体请求较多，请稍后再试。':'媒体服务暂不可用；如已提交生成，请先查看已有任务，避免重复提交。');}
 return response;
}
export async function minimaxFetch(key:string,url:string,init:RequestInit={}):Promise<Response>{
 if(key!==PLATFORM_MINIMAX)return fetch(url,init);
 const endpoint=new URL(url);if(endpoint.origin!=='https://api.minimaxi.com')throw Error('不支持的媒体接口');
 let body:unknown;try{body=init.body?JSON.parse(String(init.body)):undefined;}catch{throw Error('媒体参数无效');}
 const {videoBillingScope}=await import('../usage/videoBilling');
 const context=videoBillingScope.getStore();
 return platformMediaRequest({path:endpoint.pathname+endpoint.search,method:init.method??'GET',body,...(context?{videoUnit:{key:context.key,phase:context.phase},...(init.method==='POST'&&context.requestKey?{requestKey:context.requestKey}:{})}: {})},'POST','',init.signal);
}

/** 只读预检，不提交媒体请求，也不占用计数。配置保存后无需重启。 */
export async function checkPlatformMediaService(key:string|null,modelId?:string){if(key!==PLATFORM_MINIMAX)return;const result=await (await platformMediaRequest(undefined,'GET','',undefined,modelId==='wan3.0-video'?'wan':'minimax')).json();if(result.available!==true)throw new MediaServiceError(modelId==='wan3.0-video'?(typeof result.reason==='string'?result.reason:'Wan 服务尚未就绪，请在管理后台检查视频服务连接。'):serviceMessages.MEDIA_SERVICE_NOT_READY);}
