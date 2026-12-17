import {referenceSearchErrorMessage} from "./platformReferenceErrors";
import {expect,it,vi} from 'vitest';
vi.mock('../../sessionWork',()=>({onSessionInvalidated:vi.fn()}));
vi.mock('electron',()=>({BrowserWindow:class{}}));
import {parsePlatformReferenceLinks,platformReferenceSearchUrl,sameReferenceSearch,referenceNavigationAllowed} from './platformReferenceSearch';
it('只接收平台作品卡片，支持抖音搜索弹层链接，不把文章与搜索页当作品',()=>{
 const rows=[{url:'https://www.douyin.com/video/7694973828481487779',title:'聊聊小程序开发报价'},{url:'https://www.douyin.com/search/报价?modal_id=7694973828481487779',title:'重复作品'},{url:'https://www.douyin.com/search/报价?modal_id=7680415132636690850',title:'做小程序，千万别问多少钱'},{url:'https://example.com/article',title:'报价文章'},{url:'https://www.douyin.com/search/报价',title:'搜索页'},{url:'https://www.douyin.com.evil.test/video/123',title:'伪域名'}];
 expect(parsePlatformReferenceLinks('douyin',rows).map(r=>r.url)).toEqual(['https://www.douyin.com/video/7694973828481487779','https://www.douyin.com/video/7680415132636690850']);
});
it('小红书保留作品访问参数，未知内容不伪造播放指标',()=>{
 const url='https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12?xsec_token=example';
 const result=parsePlatformReferenceLinks('xiaohongshu',[{url,title:'整理演示'},null]);
 expect(result[0].url).toBe(url);expect(result[0].snippet).toContain('尚未分析');expect(result[0]).not.toHaveProperty('metrics');
 expect(platformReferenceSearchUrl('douyin','价格 对比')).toContain('%E4%BB%B7%E6%A0%BC%20%E5%AF%B9%E6%AF%94');
});

it('四个平台使用站内搜索地址，只接受具体回答文章或视频',()=>{
 for(const platform of ['douyin','xiaohongshu','bilibili','zhihu'] as const)expect(platformReferenceSearchUrl(platform,'测试')).not.toContain('google');
 expect(parsePlatformReferenceLinks('bilibili',[{url:'https://www.bilibili.com/video/BV1B7411m7LV',title:'视频'},{url:'https://space.bilibili.com/123',title:'用户'}])).toHaveLength(1);
 expect(parsePlatformReferenceLinks('zhihu',[{url:'https://www.zhihu.com/question/123/answer/456',title:'回答'},{url:'https://zhuanlan.zhihu.com/p/12345',title:'文章'},{url:'https://www.zhihu.com/question/123',title:'问题'}])).toHaveLength(2);
});

it('小红书搜索从HTTPS规范入口加载，仍拒绝HTTP和未知站点',()=>{
 const url=platformReferenceSearchUrl('xiaohongshu','路演 PPT');
 expect(new URL(url).pathname).toBe('/search_result/');
 expect(referenceNavigationAllowed('xiaohongshu',url.replace('https:','http:'))).toBe(false);
 expect(referenceNavigationAllowed('xiaohongshu','https://www.xiaohongshu.com.evil.test/search_result/')).toBe(false);
 expect(sameReferenceSearch('xiaohongshu','https://www.xiaohongshu.com/search_result?keyword='+encodeURIComponent('路演 PPT').replace('%20','+')+'&type=51',url)).toBe(true);
 expect(sameReferenceSearch('xiaohongshu','https://www.xiaohongshu.com/search_result?keyword=其他',url)).toBe(false);
});
it('历史错误和新错误不向用户暴露Chromium错误与搜索URL',()=>{
 for(const error of ["ERR_FAILED (-2) loading 'https://www.xiaohongshu.com/search_result?keyword=private'",new Error('net::ERR_CONNECTION_RESET')]){
  const message=referenceSearchErrorMessage(error,'xiaohongshu');expect(message).toContain('重新推荐具体作品');expect(message).not.toMatch(/ERR_|https:|private/);
 }
 expect(referenceSearchErrorMessage(Error('平台需要登录，请在 Gravity 参考窗口手动登录后重试'),'xiaohongshu')).toContain('手动登录');
});
