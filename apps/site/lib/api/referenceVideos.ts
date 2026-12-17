import { NextResponse } from 'next/server';
import {ReferenceVideoError,searchReferenceVideos,resolveReferenceVideo} from '@gravity/core';
import {requireAuth} from './requireAuth';
import {sharedRateLimitGate} from './sharedRateLimit';

export async function referenceVideosRequest(req:Request,operation:'search'|'resolve') {
 const auth=await requireAuth(req);if('response' in auth)return auth.response;
 const denied=await sharedRateLimitGate('reference-video:'+auth.user.id,12,60000);if(denied)return denied;
 try{
  const reader=req.body?.getReader();if(!reader)throw new ReferenceVideoError('invalid_request','请求体无效。',400);
  const chunks:Uint8Array[]=[];let size=0;for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4096){await reader.cancel();throw new ReferenceVideoError('invalid_request','请求过大。',413);}chunks.push(value);}
  let body:Record<string,unknown>;try{body=JSON.parse(Buffer.concat(chunks).toString());}catch{throw new ReferenceVideoError('invalid_request','请求体无效。',400);}
  if(!body||typeof body!=='object'||body.platform!=='douyin')throw new ReferenceVideoError('reference_platform_unsupported','此平台的视频检索尚未接入，可导入参考视频。',400);
  const config={clientKey:process.env.DOUYIN_CLIENT_KEY??'',clientSecret:process.env.DOUYIN_CLIENT_SECRET??'',deviceId:process.env.DOUYIN_SEARCH_DEVICE_ID??''};
  let result:unknown;
  if(operation==='search'){
   if(typeof body.query!=='string')throw new ReferenceVideoError('invalid_request','缺少搜索词。',400);
   result={items:await searchReferenceVideos(config,body.query)};
  }else{
   if(typeof body.id!=='string')throw new ReferenceVideoError('invalid_request','缺少视频编号。',400);
   result=await resolveReferenceVideo(body.id);
  }
  return NextResponse.json(result,{headers:{'Cache-Control':'no-store'}});
 }catch(error){
  const known=error instanceof ReferenceVideoError;
  return NextResponse.json({error:known?error.message:'视频参考服务连接失败，请稍后重试。',code:known?error.code:'reference_provider_unavailable'},{status:known?error.status:502,headers:{'Cache-Control':'no-store'}});
 }
}
