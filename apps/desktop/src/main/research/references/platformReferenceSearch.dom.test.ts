// @vitest-environment jsdom
import {expect,it,vi} from 'vitest';
vi.mock('electron',()=>({BrowserWindow:class{}}));
vi.mock('../../sessionWork',()=>({onSessionInvalidated:vi.fn()}));
import {referenceSearchSnapshotScript,parsePlatformReferenceLinks,referenceNavigationAllowed} from './platformReferenceSearch';
it('从四渠道实际卡片结构提取作品，忽略页面尾部视频与作者链接',()=>{
 document.body.innerHTML=`<div class="bili-video-card"><a href="https://www.bilibili.com/video/BV11M4y1s7Xn/">小程序价格</a></div>
 <div class="SearchResult-Card"><a href="https://www.zhihu.com/question/123/answer/456">费用回答</a><a href="https://zhuanlan.zhihu.com/p/123">预算文章</a></div>
 <section class="note-item"><a href="https://www.xiaohongshu.com/search_result/6979ce6f000000000b00bce4?xsec_token=test">费用笔记</a></section>
 <div id="waterfall_item_7454585681990421779"><img>02:25 报价视频</div>
 <footer><a href="https://www.bilibili.com/video/BV1B7411m7LV">无关页脚视频</a></footer>`;
 const rect=vi.spyOn(Element.prototype,'getClientRects').mockReturnValue([{}] as any);
 Object.defineProperty(HTMLElement.prototype,'innerText',{configurable:true,get(){return this.textContent;}});
 try{const state=window.eval(referenceSearchSnapshotScript);
 expect(parsePlatformReferenceLinks('bilibili',state.rows)).toHaveLength(1);
 expect(parsePlatformReferenceLinks('zhihu',state.rows)).toHaveLength(2);
 expect(parsePlatformReferenceLinks('xiaohongshu',state.rows)[0].url).toContain('/search_result/6979ce6f');
 expect(parsePlatformReferenceLinks('douyin',state.rows)[0].url).toBe('https://www.douyin.com/video/7454585681990421779');
 }finally{rect.mockRestore();delete (HTMLElement.prototype as any).innerText;document.body.innerHTML='';}
});
it('预览导航只接受当前平台HTTPS页面',()=>{
 expect(referenceNavigationAllowed('zhihu','https://zhuanlan.zhihu.com/p/123')).toBe(true);
 for(const url of ['file:///tmp/private','https://www.zhihu.com.evil.test','https://user@www.zhihu.com','https://www.zhihu.com:123','https://www.bilibili.com'])expect(referenceNavigationAllowed('zhihu',url)).toBe(false);
});
