// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {referencePlatform,referenceReadNavigationAllowed,referenceMediaSnapshotScript} from './referenceBrowserMedia';
import {sharedReferenceUrl} from './creativeReferenceDownload';
afterEach(()=>{document.body.innerHTML='';document.head.innerHTML='';delete (window as any).__playinfo__;delete (window as any).__INITIAL_STATE__;vi.restoreAllMocks();});
it.each([['douyin','https://v.douyin.com/abcd/'],['xiaohongshu','http://xhslink.com/a/abcd'],['bilibili','https://b23.tv/abcd'],['zhihu','https://zhuanlan.zhihu.com/p/123']])('识别 %s 原链接及分享链接',(platform,url)=>{
 expect(referencePlatform(url)).toBe(platform);expect(sharedReferenceUrl('分享作品 '+url+'， 复制打开')).toBe(url);
});
it('不放行伪域名、凭据、内网或跨平台跳转，保留小红书签名参数',()=>{
 for(const url of ['https://douyin.com.evil.test/video/123','https://user@www.douyin.com/video/123','http://127.0.0.1/a'])expect(referencePlatform(url)).toBeUndefined();
 expect(referenceReadNavigationAllowed('douyin','https://www.zhihu.com')).toBe(false);
 const url='https://www.xiaohongshu.com/explore/abc?xsec_token=foo%2Bbar&xsec_source=pc_share';expect(sharedReferenceUrl('【作品】 '+url)).toBe(url);
});
it('播放器读取真实视频地址，不读取封面',()=>{
 document.body.innerHTML='<video src="https://cdn.test/real.mp4" poster="https://cdn.test/cover.jpg"></video>';vi.spyOn(Element.prototype,'getClientRects').mockReturnValue([{}] as any);
 const state=window.eval(referenceMediaSnapshotScript('douyin','video'));expect(state.candidates).toEqual([{url:'https://cdn.test/real.mp4'}]);
});
it('B站DASH音画配对，blob地址不能冒充文件',()=>{
 (window as any).__playinfo__={data:{dash:{video:[{baseUrl:'https://cdn.test/v.m4s',codecs:'avc1'}],audio:[{baseUrl:'https://cdn.test/a.m4s'}]}}};
 document.body.innerHTML='<video src="blob:https://www.bilibili.com/abc"></video>';vi.spyOn(Element.prototype,'getClientRects').mockReturnValue([{}] as any);
 expect(window.eval(referenceMediaSnapshotScript('bilibili','video'))).toMatchObject({candidates:[{url:'https://cdn.test/v.m4s',audioUrl:'https://cdn.test/a.m4s'}],segmented:true});
});
it.each([['xiaohongshu','<div id="noteContainer"><div class="swiper-slide"><img src="https://cdn.test/photo.jpg"></div></div>'],['zhihu','<div class="Post-RichTextContainer"><img src="https://cdn.test/photo.jpg"></div>'],['bilibili','<div class="opus-module-content"><img src="https://cdn.test/photo.jpg"></div>'],['douyin','<div class="note-detail"><img src="https://cdn.test/photo.jpg"></div>']])('%s 图片只来自正文，不拿头像或推荐卡片',(platform,html)=>{
 document.body.innerHTML='<img src="https://cdn.test/avatar.jpg">'+html;vi.spyOn(Element.prototype,'getClientRects').mockReturnValue([{}] as any);vi.spyOn(HTMLImageElement.prototype,'naturalWidth','get').mockReturnValue(800);vi.spyOn(HTMLImageElement.prototype,'naturalHeight','get').mockReturnValue(600);
 expect(window.eval(referenceMediaSnapshotScript(platform as any,'image')).candidates).toEqual([{url:'https://cdn.test/photo.jpg'}]);
});

it('抖音同一作品使用官方公开播放器，话题页不会当成作品',async()=>{
 const {publicDouyinPlayer}=await import('./referenceBrowserMedia');
 expect(publicDouyinPlayer('https://www.douyin.com/video/7710776723284970788?previous_page=app_code_link')).toBe('https://open.douyin.com/player/video?vid=7710776723284970788');
 expect(publicDouyinPlayer('https://www.douyin.com/search/技能')).toBeUndefined();
});
