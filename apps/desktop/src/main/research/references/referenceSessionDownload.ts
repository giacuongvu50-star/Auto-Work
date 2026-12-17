import type { Session } from 'electron';
import type { Channel } from '@gravity/core';
import { referenceUrl, publicReferenceAddresses } from './creativeReferenceDownload';
const mediaDomains:Record<Channel,string[]>={
 douyin:['douyin.com','douyinvod.com','douyincdn.com','byteimg.com','ibyteimg.com','bytecdn.cn','bytecdn.com','bytedance.net'],
 xiaohongshu:['xiaohongshu.com','xhscdn.com'],
 bilibili:['bilibili.com','bilivideo.com','bilivideo.cn','hdslb.com'],
 zhihu:['zhihu.com','zhimg.com'],
};
/** 浏览器会话只用于平台官方媒体域；任意外部链接仍走固定公网IP下载器。 */
export function sessionMediaUrl(raw:string,platform:Channel):string|undefined {
 try{const u=referenceUrl(raw);if(!mediaDomains[platform].some(d=>u.hostname===d||u.hostname.endsWith('.'+d)))return;u.protocol='https:';return u.href;}catch{return;}
}
export async function readSessionMedia(session:Session,raw:string,platform:Channel,page:string,maxBytes:number,signal:AbortSignal,redirects=0):Promise<{bytes:Buffer;url:string;type:string}> {
 const url=sessionMediaUrl(raw,platform);if(!url||redirects>5)throw Error('媒体地址已离开原平台或跳转过多');
 await publicReferenceAddresses(url);signal.throwIfAborted();
 const response=await session.fetch(url,{method:'GET',credentials:'include',redirect:'manual',signal,cache:'no-store',headers:{Referer:referenceUrl(page).origin+'/',Range:'bytes=0-'},bypassCustomProtocolHandlers:true});
 if([301,302,303,307,308].includes(response.status)){
  const location=response.headers.get('location');await response.body?.cancel();if(!location)throw Error('媒体跳转缺少地址');
  return readSessionMedia(session,new URL(location,url).href,platform,page,maxBytes,signal,redirects+1);
 }
 const range=response.headers.get('content-range')?.match(/^bytes 0-(\d+)\/(\d+)$/);
 const completeRange=response.status===206&&!!range&&Number(range[1])+1===Number(range[2]);
 if(response.status!==200&&!completeRange){await response.body?.cancel();throw Error(`平台未提供完整媒体文件（${response.status}）`);}
 if(Number(response.headers.get('content-length'))>maxBytes){await response.body?.cancel();throw Error('参考文件超过200MB');}
 const reader=response.body?.getReader();if(!reader)throw Error('平台返回了空文件');
 const chunks:Buffer[]=[];let size=0;
 try{while(true){signal.throwIfAborted();const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes)throw Error('参考文件超过200MB');chunks.push(Buffer.from(value));}}
 catch(error){await reader.cancel().catch(()=>{});throw error;}
 finally{reader.releaseLock();}
 if(completeRange&&size!==Number(range![2]))throw Error('平台只返回了部分视频，不能作为完整参考');
 return {bytes:Buffer.concat(chunks),url,type:response.headers.get('content-type')??''};
}
