import { parseVideoScript, videoScriptMessages, type LLMProvider, type PlanTask, type VideoScriptRequest } from '@gravity/core';
export async function generateVideoScript(provider:LLMProvider,task:PlanTask,source:string|undefined,request:VideoScriptRequest,creativeContext?:string){
 const response=await provider.complete({tier:'flash',temperature:0.4,maxTokens:6000,messages:videoScriptMessages(task,source,request,creativeContext)});
 if(response.finishReason==='length')throw Error('脚本生成未完整返回，请重试；原草稿已保留');
 return parseVideoScript(response.content,request);
}
