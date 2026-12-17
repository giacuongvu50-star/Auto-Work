import { POST as llmPost } from '@/app/api/v1/proxy/llm/route';
import { createProxyProvider } from '@gravity/core';
import { productionLLMRequest } from '@/lib/ai/llmDeadline';

/** Keep production writing on the authenticated, metered Gravity text service. */
export function productionTextProvider(req:Request,token:string){
  return createProxyProvider({getApiKey:async()=>null,getApiBaseUrl:()=>new URL(req.url).origin,getSessionToken:()=>token,idleTimeoutMs:180_000,
      fetchImpl:async(url,init)=>{
        if(new URL(String(url)).pathname!=='/api/v1/proxy/llm')throw Error('INVALID_INTERNAL_ROUTE');
        const headers=new Headers(req.headers);headers.set('content-type','application/json');headers.delete('content-length');
        return llmPost(productionLLMRequest(new Request(String(url),{...init,headers})));
      }});
}
