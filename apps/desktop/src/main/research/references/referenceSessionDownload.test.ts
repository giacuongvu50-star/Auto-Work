import {expect,it,vi} from 'vitest';
vi.mock('./creativeReferenceDownload',async()=>({...await vi.importActual('./creativeReferenceDownload'),publicReferenceAddresses:vi.fn(async()=>[{address:'8.8.8.8',family:4}])}));
import {sessionMediaUrl,readSessionMedia} from './referenceSessionDownload';
it.each([['douyin','https://v3.douyinvod.com/a'],['xiaohongshu','https://sns-video-bd.xhscdn.com/a'],['bilibili','https://upos-sz-mirror.bilivideo.com/a'],['zhihu','https://pic1.zhimg.com/a']])('%s 仅对原平台媒体域使用浏览器会话',(p,url)=>{expect(sessionMediaUrl(url,p as any)).toBe(url);expect(sessionMediaUrl(url.replace(new URL(url).hostname,new URL(url).hostname+'.evil.test'),p as any)).toBeUndefined();});
it('拒绝凭据、内网、外部域和跨平台媒体',()=>{
 for(const url of ['file:///etc/passwd','http://127.0.0.1/v.mp4','https://x@v3.douyinvod.com/a','https://douyinvod.com.evil.test/a','https://cdn.test/a'])expect(sessionMediaUrl(url,'douyin')).toBeUndefined();
 expect(sessionMediaUrl('https://pic1.zhimg.com/a','douyin')).toBeUndefined();
});
it('逐跳检查媒体域，禁止把已登录会话发送到任意跳转目标',async()=>{
 const fetch=vi.fn().mockResolvedValue(new Response('',{status:302,headers:{Location:'http://127.0.0.1/private'}}));
 await expect(readSessionMedia({fetch} as any,'https://v3.douyinvod.com/a','douyin','https://www.douyin.com/video/1',100,AbortSignal.timeout(1000))).rejects.toThrow('离开原平台');expect(fetch).toHaveBeenCalledTimes(1);
});
it('限制流式下载大小，正常媒体带来源信息并使用当前会话',async()=>{
 const fetch=vi.fn().mockImplementation(()=>Promise.resolve(new Response(new Uint8Array([1,2,3]))));
 const session={fetch} as any;const url='https://sns-video-bd.xhscdn.com/a',page='https://www.xiaohongshu.com/explore/1';
 expect((await readSessionMedia(session,url,'xiaohongshu',page,10,AbortSignal.timeout(1000))).bytes).toEqual(Buffer.from([1,2,3]));
 expect(fetch.mock.calls[0][1]).toMatchObject({redirect:'manual',credentials:'include',headers:{Referer:'https://www.xiaohongshu.com/'}});
 await expect(readSessionMedia(session,url,'xiaohongshu',page,2,AbortSignal.timeout(1000))).rejects.toThrow('200MB');
});
it('接收明确覆盖整个文件的206，拒绝部分范围或截断响应',async()=>{
 const fetch=vi.fn(),session={fetch} as any,url='https://v3.douyinvod.com/a',page='https://www.douyin.com/video/1';
 fetch.mockResolvedValueOnce(new Response(new Uint8Array([1,2,3]),{status:206,headers:{'content-range':'bytes 0-2/3'}}));
 expect((await readSessionMedia(session,url,'douyin',page,10,AbortSignal.timeout(1000))).bytes.length).toBe(3);
 fetch.mockResolvedValueOnce(new Response(new Uint8Array([1,2,3]),{status:206,headers:{'content-range':'bytes 0-2/100'}}));
 await expect(readSessionMedia(session,url,'douyin',page,200,AbortSignal.timeout(1000))).rejects.toThrow('完整');
 fetch.mockResolvedValueOnce(new Response(new Uint8Array([1,2]),{status:206,headers:{'content-range':'bytes 0-2/3'}}));
 await expect(readSessionMedia(session,url,'douyin',page,10,AbortSignal.timeout(1000))).rejects.toThrow('部分视频');
});
