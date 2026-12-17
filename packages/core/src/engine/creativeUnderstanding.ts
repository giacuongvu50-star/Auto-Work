import type { LLMProvider } from '../providers/types';
import { parseCreativeUnderstanding, parseCreativeAlignment, type CreativeUnderstanding } from '../creative/planning/creative-understanding';
import { CREATIVE_UNDERSTANDING_SYSTEM, CREATIVE_ALIGNMENT_SYSTEM, creativeUnderstandingUser, type CreativeUnderstandingInput } from '../prompts/creativeUnderstanding';
export async function understandCreativeRequest(provider:LLMProvider,input:CreativeUnderstandingInput,signal?:AbortSignal):Promise<CreativeUnderstanding>{
  if(provider.name==='mock')throw Error('需要配置真实文本模型才能理解创作想法，请在设置中配置或登录账号');
  const result=await provider.complete({tier:'flash',maxTokens:2200,signal,messages:[{role:'system',content:CREATIVE_UNDERSTANDING_SYSTEM},{role:'user',content:creativeUnderstandingUser(input)}]});
  if(result.finishReason==='length')throw Error('创作想法理解结果不完整，请重新尝试');
  try{return parseCreativeUnderstanding(result.content);}catch{throw Error('未能可靠理解这次创作想法，请重试；未生成或替换原稿');}
}
/**
 * 核对候选是否完成创作目标。
 *
 * 2026-11-06 实机:**长视频脚本的候选 JSON 很大,模型输出被 1600 token 截断**
 * (`finishReason:'length'`),整次生成因此被丢掉 —— 用户看到「生成脚本」后既没有稿,
 * 错误也不显眼。这里提高输出预算 + 低温,并在格式/截断失败时重试一次;
 * 真正的「不匹配」仍然原样返回 issues,不重试。
 */
export async function checkCreativeAlignment(provider:LLMProvider,understanding:CreativeUnderstanding,variants:unknown,signal?:AbortSignal){
  const run=async(retry:boolean)=>{
    const result=await provider.complete({
      tier:'flash',maxTokens:4096,temperature:0,signal,
      messages:[
        {role:'system',content:retry?`${CREATIVE_ALIGNMENT_SYSTEM}\n上一次输出没有按要求给出 JSON。只输出一行 JSON,不要解释、不要 Markdown。`:CREATIVE_ALIGNMENT_SYSTEM},
        {role:'user',content:JSON.stringify({understanding,candidates:variants})},
      ],
    });
    if(result.finishReason==='length')throw Error('创作目标核对未完成，请重新尝试');
    return parseCreativeAlignment(result.content);
  };
  try{return await run(false);}
  catch(error){
    if(signal?.aborted)throw error;
    return run(true);
  }
}
