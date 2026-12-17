import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {mkdtempSync,rmSync,existsSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const h=vi.hoisted(()=>({opened:false,window:{} as any,failSeek:false}));
vi.mock('../../research/references/creativeReferenceBrowser',()=>({referencePlaybackWindow:async()=>({window:h.window,opened:h.opened})}));
vi.mock('./referenceCreativeRender',()=>({creativeImageData:()=> 'data:image/png;base64,eA==',renderCreativeHtml:async(_html:string,dir:string)=>{const path=dir+'/sheet.png';writeFileSync(path,'sheet');return path;}}));
import {captureReferencePlayback} from './referencePlaybackCapture';
const roots:string[]=[];
beforeEach(()=>{
 h.opened=false;h.failSeek=false;
 h.window={show:vi.fn(),hide:vi.fn(),isDestroyed:()=>false,webContents:{getURL:()=> 'https://www.douyin.com/video/123',executeJavaScript:vi.fn(async(script:string)=>{
  if(script.includes('duration:Number.isFinite'))return {duration:30,time:3,paused:false};
  if(script.includes('未取得指定时间')){if(h.failSeek)throw Error('未缓冲');return {time:5,rect:{x:100,y:200,width:400,height:300}};}
 }),capturePage:vi.fn(async()=>({isEmpty:()=>false,resize:()=>({toPNG:()=>Buffer.from('frame')})}))}};
});
afterEach(()=>{for(const dir of roots)rmSync(dir,{recursive:true,force:true});});
function dir(){const d=mkdtempSync(join(tmpdir(),'playback-capture-test-'));roots.push(d);return d;}
it('保存实际播放器区域的8幅采样图与时间，不产生伪视频文件',async()=>{
 const result=await captureReferencePlayback('p','https://v.douyin.com/abc',dir(),()=>{});
 expect(result.frames).toHaveLength(8);expect(result.duration).toBe(30);expect(existsSync(result.sheetPath)).toBe(true);expect(h.window.webContents.capturePage).toHaveBeenCalledWith({x:100,y:200,width:400,height:300});expect(result.frames.every(f=>f.filePath.endsWith('.png')&&f.time===5)).toBe(true);expect(h.window.hide).toHaveBeenCalled();
});
it('新来源先打开作品，让用户确认播放，不捕获旧窗口或尚未加载的页面',async()=>{
 h.opened=true;await expect(captureReferencePlayback('p','https://v.douyin.com/new',dir(),()=>{})).rejects.toThrow('先播放视频');expect(h.window.webContents.capturePage).not.toHaveBeenCalled();
});
it('无法定位实际画面时不得把页面截图当作参考视频',async()=>{
 h.failSeek=true;await expect(captureReferencePlayback('p','https://v.douyin.com/abc',dir(),()=>{})).rejects.toThrow('未能读取实际播放画面');expect(h.window.webContents.capturePage).not.toHaveBeenCalled();
});
