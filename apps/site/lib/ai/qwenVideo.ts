export const DEFAULT_VIDEO_ANALYSIS_MODEL='qwen3.8-omni-flash';
export function checkAnalysisModel(value:unknown):string {
  if(typeof value!=='string'||!/^qwen3\.8-omni-flash(?:-\d{4}-\d{2}-\d{2})?$/.test(value))throw Error('请使用 qwen3.8-omni-flash 音视频分析模型');
  return value;
}
/** Keep credentials and private video on the configured official Qwen / Bailian endpoint. */
export function checkAnalysisBaseUrl(value:unknown):string {
  const invalid=()=>Error('请填写千问或百炼官方 Base URL（以 /compatible-mode/v1 结尾）');
  if(typeof value!=='string'||value.length>300)throw invalid();
  let url:URL;try{url=new URL(value.trim());}catch{throw invalid();}
  // Qwen platform documentation: /docs/developer-guides/speech/multimodal-speech
  const official=['maas.qianwenaiapi.com','dashscope.aliyuncs.com','dashscope-intl.aliyuncs.com','dashscope-us.aliyuncs.com'];
  const workspace=/^[a-z0-9][a-z0-9-]*\.(cn-beijing|ap-southeast-1|cn-hongkong|ap-northeast-1|eu-central-1|us-east-1)\.maas\.aliyuncs\.com$/;
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash||(!official.includes(url.hostname)&&!workspace.test(url.hostname))||!/^\/compatible-mode\/v1\/?$/.test(url.pathname))throw invalid();
  return url.origin+'/compatible-mode/v1';
}
export interface VideoUsage {promptTokens:number;completionTokens:number}
interface QwenChunk {usage?:{prompt_tokens?:number;completion_tokens?:number};error?:unknown;choices?:{index?:number;finish_reason?:string|null;delta?:{content?:string;refusal?:string};message?:{content?:string}}[]}
async function readAnalysisStream(response:Response,onUsage:(usage:VideoUsage)=>void):Promise<string> {
  if(!response.body)throw Error('音视频分析未返回数据');
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let buffer='',text='',bytes=0,finished=false,doneMarker=false;
  function event(block:string){
    const data=block.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n').trim();
    if(!data)return;if(data==='[DONE]'){doneMarker=true;return;}
    if(doneMarker)throw Error('音视频分析流格式无效');
    let chunk:QwenChunk;try{chunk=JSON.parse(data);}catch{throw Error('音视频分析返回格式无效');}
    if(chunk.usage){const p=chunk.usage.prompt_tokens,c=chunk.usage.completion_tokens;if(Number.isSafeInteger(p)&&Number.isSafeInteger(c)&&p!>=0&&c!>=0&&p!+c!>0&&p!+c!<=2_000_000)onUsage({promptTokens:p!,completionTokens:c!});}
    if(chunk.error)throw Error('音视频分析服务未完成请求');
    const choice=chunk.choices?.find(c=>c.index===0||c.index===undefined);if(!choice)return;
    if(choice.delta?.refusal)throw Error('音视频分析未返回可用结果');
    if(choice.delta?.content){if(finished||typeof choice.delta.content!=='string')throw Error('音视频分析返回格式无效');text+=choice.delta.content;}
    if(text.length>180000)throw Error('音视频分析结果过大');
    if(choice.finish_reason){if(choice.finish_reason!=='stop')throw Error('音视频分析未完整返回，未保存为成功结果');finished=true;}
  }
  try{
    while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>4*1024*1024)throw Error('音视频分析响应过大');buffer+=decoder.decode(value,{stream:true}).replace(/\r/g,'');let end:number;while((end=buffer.indexOf('\n\n'))>=0){event(buffer.slice(0,end));buffer=buffer.slice(end+2);}}
    buffer+=decoder.decode();if(buffer.trim())event(buffer);
    if(!finished||!text.trim())throw Error('音视频分析未完整返回，未保存为成功结果');return text;
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export async function requestVideoAnalysis(key:string,model:string,videos:string[],prompt:string,system:string,baseUrl:string,signal:AbortSignal,onUsage:(usage:VideoUsage)=>void,onAttempt:()=>void,onRejected:()=>void,options:{reasoningEffort?:'none'|'medium';maxTokens?:number}={}):Promise<string> {
  checkAnalysisModel(model);const endpoint=checkAnalysisBaseUrl(baseUrl);
  const media=videos.map(url=>({type:'video_url',video_url:{url}}));
  let response:Response;
  onAttempt();
  try{response=await fetch(endpoint+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key,Accept:'text/event-stream'},redirect:'error',signal,body:JSON.stringify({model,messages:[{role:'system',content:system},{role:'user',content:[...media,{type:'text',text:prompt}]}],modalities:['text'],stream:true,stream_options:{include_usage:true},reasoning_effort:options.reasoningEffort??'medium',max_tokens:options.maxTokens??32768})});}
  catch{throw Error('Qwen 音视频分析连接失败或超时，请检查百炼服务地址与网络后重试');}
  if(!response.ok){onRejected();throw Error(response.status===401||response.status===403?'百炼密钥不可用、地域不匹配或无模型权限':response.status===429?'Qwen 分析额度不足或请求过于频繁，请稍后重试':`Qwen 音视频分析未完成（HTTP ${response.status}），请检查服务地址与模型`);}
  try{return await readAnalysisStream(response,onUsage);}catch{throw Error('Qwen 音视频分析未完整返回或格式无效，已有制作单未改动，请重试');}
}
