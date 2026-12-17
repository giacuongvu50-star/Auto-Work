import {beforeEach,expect,it,vi} from 'vitest';
const h=vi.hoisted(()=>({windows:new Map<string,any>(),state:{} as any,read:vi.fn(),plain:vi.fn(),encode:vi.fn()}));
vi.mock('./platformReferenceSearch',()=>({getReferenceWindow:(profile:string)=>{
 let w=h.windows.get(profile);if(w&&!w.destroyed)return w;
 w={url:'',destroyed:false,show:vi.fn(),hide:vi.fn(),destroy(){this.destroyed=true;},isDestroyed(){return this.destroyed;},loadURL:vi.fn(async(url:string)=>{w.url=url;}),webContents:{getURL:()=>w.url,stop:vi.fn(),executeJavaScript:vi.fn(async()=>({...h.state,url:w.url}))}};h.windows.set(profile,w);return w;
}}));
vi.mock('./creativeReferenceDownload',async()=>({...await vi.importActual('./creativeReferenceDownload'),readPublicReference:h.read,downloadCreativeReference:h.plain}));
vi.mock('./referenceSessionDownload',async()=>({...await vi.importActual('./referenceSessionDownload'),readSessionMedia:vi.fn()}));
vi.mock('../../media/video/explainerRender',()=>({runVideoEncoder:h.encode}));
import {ReferenceMediaUnavailable} from './referenceMediaUnavailable';
import {downloadTaskReference} from './creativeReferenceBrowser';
const bytes=Buffer.from([0,0,0,24,102,116,121,112,105,115,111,109]);
beforeEach(()=>{vi.clearAllMocks();h.windows.clear();h.state={title:'作品',text:'作品正文',candidates:[{url:'https://cdn.test/video.mp4'}],segmented:false};h.read.mockResolvedValue({bytes,url:'https://cdn.test/video.mp4',type:'video/mp4'});});
it.each(['https://v.douyin.com/abc/','https://xhslink.com/a/abc','https://b23.tv/abc','https://www.zhihu.com/zvideo/123'])('平台 %s 走浏览器并保留防盗链来源',async url=>{
 const result=await downloadTaskReference('p',url,'video',()=>{});expect(result.ext).toBe('.mp4');expect(h.plain).not.toHaveBeenCalled();expect(h.read).toHaveBeenCalledWith('https://cdn.test/video.mp4',200*1024*1024,0,url,30000);expect(h.windows.get('p').hide).toHaveBeenCalled();
});
it.each(['安全验证','扫码登录'])('平台显示 %s 时提示导入并保持窗口隐藏',async message=>{
 h.state={text:message,candidates:[]};await expect(downloadTaskReference('p','https://www.douyin.com/video/123','video',()=>{})).rejects.toThrow('导入');
 const w=h.windows.get('p');expect(w.show).not.toHaveBeenCalled();h.state={title:'作品',text:'作品',candidates:[{url:'https://cdn.test/v.mp4'}]};
 await downloadTaskReference('p','https://www.douyin.com/video/123','video',()=>{});expect(w.loadURL).toHaveBeenCalledTimes(1);
});
it('拒绝HTML冒充视频，保留恢复提示',async()=>{
 h.read.mockResolvedValue({bytes:Buffer.from('<html>登录</html>'),type:'text/html'});
 await expect(downloadTaskReference('p','https://www.douyin.com/video/123','video',()=>{})).rejects.toBeInstanceOf(ReferenceMediaUnavailable);
 expect(h.windows.get('p').show).not.toHaveBeenCalled();
});
it('工作空间变化不接受旧媒体',async()=>{
 let changed=false;h.read.mockImplementation(async()=>{changed=true;return {bytes};});
 await expect(downloadTaskReference('p','https://www.douyin.com/video/123','video',()=>{if(changed)throw Error('工作空间已切换');})).rejects.toThrow('工作空间已切换');expect(h.windows.get('p').destroyed).toBe(true);
});
it('B站音画下载后合并，禁止只保存视频轨道',async()=>{
 h.state.candidates=[{url:'https://cdn.test/video.m4s',audioUrl:'https://cdn.test/audio.m4s'}];
 h.encode.mockImplementation(async(_args,dir)=>{const fs=await import('node:fs');fs.writeFileSync(dir+'/reference.mp4',bytes);});
 expect((await downloadTaskReference('p','https://www.bilibili.com/video/BV123','video',()=>{})).bytes).toEqual(bytes);
 expect(h.read).toHaveBeenCalledTimes(2);expect(h.encode.mock.calls[0][0]).toEqual(expect.arrayContaining(['0:v:0','1:a:0']));
 const fs=await import('node:fs');expect(fs.existsSync(h.encode.mock.calls[0][1])).toBe(false);
});
it('普通公开网址仍使用公网校验读取器',async()=>{
 h.plain.mockResolvedValue({bytes,ext:'.mp4'});await downloadTaskReference('p','https://example.com/video.mp4','video',()=>{});expect(h.plain).toHaveBeenCalled();expect(h.windows.size).toBe(0);
});

it('浏览器会话下载失败后回退到独立公网下载，不把单条传输路径的失败当成不可下载',async()=>{
 const {readSessionMedia}=await import('./referenceSessionDownload');vi.mocked(readSessionMedia).mockRejectedValue(new Error('平台未提供完整媒体文件（206）'));
 h.state.candidates=[{url:'https://v3.douyinvod.com/original.mp4'}];
 expect((await downloadTaskReference('p','https://www.douyin.com/video/123','video',()=>{})).bytes).toEqual(bytes);
 expect(readSessionMedia).toHaveBeenCalled();expect(h.read).toHaveBeenCalledWith('https://v3.douyinvod.com/original.mp4',200*1024*1024,0,'https://www.douyin.com/video/123',30000);
});
it('播放采样切换短链接时必须重新打开作品，不能读到同平台上一个视频',async()=>{
 const {referencePlaybackWindow}=await import('./creativeReferenceBrowser');
 expect((await referencePlaybackWindow('p','https://v.douyin.com/one',()=>{})).opened).toBe(true);
 expect((await referencePlaybackWindow('p','https://v.douyin.com/one',()=>{})).opened).toBe(false);
 expect((await referencePlaybackWindow('p','https://v.douyin.com/two',()=>{})).opened).toBe(true);
 expect(h.windows.get('p').loadURL).toHaveBeenCalledTimes(2);
});
