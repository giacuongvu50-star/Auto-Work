import type {VideoGenerateRequest,VideoGenerateResult,VideoProvider} from '@gravity/core';
import {WAN_CREATE_PATH,WAN_QUERY_PATH,wanInput} from '../../../../../packages/core/src/providers/wan';
import {platformMediaRequest} from '../media/providers/minimaxTransport';
import {videoBillingScope} from '../media/usage/videoBilling';
import {pollVideoTask} from './pollVideoTask';
import type {MinimaxH3Options} from './minimaxH3';

export function createWanVideoProvider(opts:MinimaxH3Options={}):VideoProvider {
  return {name:'wan',async generate(req:VideoGenerateRequest):Promise<VideoGenerateResult>{
    const resolution=req.resolution??'720P',duration=req.duration??6;
    const body=wanInput({model:'wan3.0-video',input:{prompt:req.prompt,media:[
      ...(req.referenceVideoDataUrl?[{type:'reference_video',url:req.referenceVideoDataUrl}]:[]),
      ...(req.referenceImageDataUrls??[]).map(url=>({type:'reference_image',url})),
    ]},parameters:{resolution,duration,ratio:req.ratio??'16:9',audio:req.audio}});
    let taskId=opts.resumeTaskId;
    const context=videoBillingScope.getStore();
    const request=async(path:string,method:'GET'|'POST')=>{
      const response=await platformMediaRequest({path,method,...(method==='POST'?{body,requestKey:context?.requestKey}:{}),...(context?{videoUnit:{key:context.key,phase:context.phase}}:{})},'POST','',undefined,'wan');
      return response.json();
    };
    if(taskId&&!/^[A-Za-z0-9_-]{1,200}$/.test(taskId))throw Error('保存的 Wan 任务编号无效');
    if(!taskId){
      const created=await request(WAN_CREATE_PATH,'POST');
      if(typeof created.task_id!=='string'||!/^[A-Za-z0-9_-]{1,200}$/.test(created.task_id))throw Error('Wan 未返回有效任务编号，请勿重复提交');
      taskId=created.task_id;opts.onSubmitted?.(taskId!);
    }
    const savedTaskId=taskId!;
    const result=await pollVideoTask<{url:string;durationSec:number;resolution:string}>({intervalMs:opts.pollIntervalMs??10000,timeoutMs:opts.timeoutMs??30*60_000,onProgress:req.onProgress,
      describeGiveUp:()=>`Wan 查询暂时失败，请恢复原任务（${savedTaskId}），不会重复生成。`,
      describeTimeout:()=>`Wan 仍未完成，请恢复原任务（${savedTaskId}）查看结果。`,
      query:async()=>{
        const {task}=await request(WAN_QUERY_PATH+savedTaskId,'GET');
        if(task?.status==='succeeded'){
          if(typeof task.content?.url!=='string')throw Error('Wan 成品地址缺失');
          return {kind:'done',payload:{url:task.content.url,durationSec:typeof task.duration==='number'?task.duration:duration,resolution:task.resolution??resolution}};
        }
        if(['failed','cancelled'].includes(task?.status))return {kind:'failed',confirmed:true,reason:'Wan 视频生成失败，请检查视频服务任务日志。'};
        if(!['queued','running'].includes(task?.status))throw Error('Wan 任务状态未知，请保留原任务');
        return {kind:'pending',status:task.status};
      }});
    const url=new URL(result.url);if(url.protocol!=='https:'||url.username||url.password)throw Error('Wan 成品地址无效');
    const response=await fetch(url,{signal:AbortSignal.timeout(180000)});
    if(!response.ok)throw Error('Wan 成品下载失败，请恢复原任务重试下载');
    const reader=response.body?.getReader();if(!reader)throw Error('Wan 成品为空');
    const chunks:Uint8Array[]=[];let bytes=0;
    try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>512*1024*1024)throw Error('Wan 成品过大');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    const buffer=Buffer.concat(chunks);if(buffer.length<12||buffer.toString('ascii',4,8)!=='ftyp')throw Error('Wan 下载结果不是有效 MP4，请恢复原任务');
    return {buffer,mimeType:'video/mp4',prompt:req.prompt,taskId:savedTaskId,durationSec:result.durationSec,resolution:result.resolution};
  }};
}
