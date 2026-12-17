import {beforeEach,expect,it,vi} from 'vitest';
const h=vi.hoisted(()=>({state:{text:'',rows:[] as any[],hasResults:false},windows:[] as any[],failNext:false}));
vi.mock('../../sessionWork',()=>({onSessionInvalidated:vi.fn()}));
vi.mock('electron',()=>({BrowserWindow:class{
 webContents:any;url='';destroyed=false;destroy(){this.destroyed=true;}show=vi.fn();hide=vi.fn();on=vi.fn();
 constructor(public options:any){this.webContents={getURL:()=>this.url,executeJavaScript:vi.fn(async()=>h.state),setWindowOpenHandler:vi.fn(),on:vi.fn(),session:{setDisplayMediaRequestHandler:vi.fn(),setPermissionRequestHandler:vi.fn(),setPermissionCheckHandler:vi.fn(),on:vi.fn()}};h.windows.push(this);}
 isDestroyed(){return this.destroyed;}loadURL=vi.fn(async(url:string)=>{this.url=url;if(h.failNext){h.failNext=false;throw Error("ERR_FAILED (-2) loading 'https://www.xiaohongshu.com/search_result?keyword=private'");}});
}}));
import {searchPlatformReferences} from './platformReferenceSearch';
beforeEach(()=>{h.state={text:'',rows:[],hasResults:false};h.failNext=false;});
it('页面返回作品后隐藏窗口，保留沙箱与网页安全设置',async()=>{
 h.state.rows=[{url:'https://www.douyin.com/video/7694973828481487779',title:'小程序报价'}];
 const result=await searchPlatformReferences('test-success','douyin','小程序 报价');
 expect(result).toHaveLength(1);const window=h.windows.at(-1);expect(window.url).toContain('https://www.douyin.com/search/');expect(window.hide).toHaveBeenCalled();expect(window.options.webPreferences).toMatchObject({sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true});
});
it('验证页明确提示并显示窗口，手动完成后同次查询复用窗口读取',async()=>{
 h.state.text='验证码';await expect(searchPlatformReferences('test-challenge','douyin','报价')).rejects.toThrow('手动完成');
 const window=h.windows.at(-1);expect(window.show).toHaveBeenCalled();
 h.state={text:'结果',hasResults:true,rows:[{url:'https://www.douyin.com/video/7694973828481487779',title:'报价拆解'}]};
 expect(await searchPlatformReferences('test-challenge','douyin','报价')).toHaveLength(1);expect(h.windows.at(-1)).toBe(window);
});

it('正常页面只有文章时返回空候选而不抛来源错误或弹窗',async()=>{
 h.state={text:'没有找到相关作品',hasResults:true,rows:[{url:'https://blog.csdn.net/article',title:'小程序报价差10倍'}]};
 expect(await searchPlatformReferences('article-only','douyin','报价')).toEqual([]);
 expect(h.windows.at(-1).show).not.toHaveBeenCalled();
});
it('窗口打开后工作空间切换会中断读取，不返回旧数据',async()=>{
 let calls=0;const check=()=>{if(++calls>2)throw Error('工作空间已切换');};
 h.state.rows=[{url:'https://www.bilibili.com/video/BV11M4y1s7Xn',title:'报价'}];
 await expect(searchPlatformReferences('stale','bilibili','报价',check)).rejects.toThrow('工作空间已切换');
 expect(h.windows.at(-1).destroyed).toBe(true);
});

it('失败导航下次真正重载，而不是因为网址相同复用失败页面',async()=>{
 h.failNext=true;
 await expect(searchPlatformReferences('retry-failed','xiaohongshu','PPT')).rejects.toThrow('页面暂时未能打开');
 const win=h.windows.at(-1);expect(win.show).toHaveBeenCalled();
 h.state={text:'没有找到相关作品',rows:[],hasResults:false};
 expect(await searchPlatformReferences('retry-failed','xiaohongshu','PPT')).toEqual([]);
 expect(win.loadURL).toHaveBeenCalledTimes(2);
});
it('平台规范化网址后保留登录窗口，不因斜杠和空格编码不同反复重载',async()=>{
 h.state.text='登录后查看搜索结果 小红书 微信扫码 手机号登录 获取验证码';
 await expect(searchPlatformReferences('xhs-login','xiaohongshu','路演 PPT')).rejects.toThrow('手动登录');
 const win=h.windows.at(-1);win.url='https://www.xiaohongshu.com/search_result?keyword='+encodeURIComponent('路演 PPT').replace('%20','+')+'&source=web_search_result_notes&type=51';
 h.state={text:'结果',rows:[{url:'https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12?xsec_token=example',title:'路演参考'}],hasResults:true};
 expect(await searchPlatformReferences('xhs-login','xiaohongshu','路演 PPT')).toHaveLength(1);
 expect(win.loadURL).toHaveBeenCalledTimes(1);
});
it('工作空间在等待加载时切换，优先报告空间变化并销毁旧窗口',async()=>{
 h.failNext=true;let calls=0;
 await expect(searchPlatformReferences('owner-load','xiaohongshu','PPT',()=>{if(++calls>1)throw Error('工作空间已切换');})).rejects.toThrow('工作空间已切换');
 expect(h.windows.at(-1).destroyed).toBe(true);
});
