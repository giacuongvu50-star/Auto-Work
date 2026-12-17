import { apiBaseUrl, getApiToken, ApiError } from '../../apiClient';
import { validateApiBaseUrl } from '../../apiTransport';
import { assertSessionWork } from '../../sessionWork';
import { workspaceHeaders } from '../../workspace/profiles/workspaceIdentity';

/** Session credentials never cross IPC. Writes are never retried on transport failure. */
export async function productionRequest<T>(route:string,body?:unknown,binary=false):Promise<T> {
  assertSessionWork();
  const base=validateApiBaseUrl(apiBaseUrl()??''),token=getApiToken();
  if(!base||!token)throw Error('请先连接服务端并登录');
  const response=await fetch(base+'/api/v1/production/'+route,{
    method:body===undefined?'GET':'POST',redirect:'error',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...workspaceHeaders()},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(route==='prepare'?660_000:120_000),
  });
  const check=()=>{assertSessionWork();if(base!==apiBaseUrl()||token!==getApiToken())throw Error('登录会话已变化，请重新打开任务');};
  check();
  if(!response.ok){const error=await response.json().catch(()=>null);throw new ApiError(response.status,error?.error??'制作服务暂时不可用，请刷新核对任务状态');}
  if(!binary){const result=await response.json();check();return result as T;}
  const reader=response.body?.getReader();if(!reader)throw Error('视频下载没有返回内容');
  const chunks:Uint8Array[]=[];let bytes=0;
  try {while(true){const part=await reader.read();check();if(part.done)break;bytes+=part.value.length;if(bytes>256*1024*1024)throw Error('视频超过本地接收大小限制');chunks.push(part.value);}}
  finally {await reader.cancel();}
  return Buffer.concat(chunks) as T;
}
