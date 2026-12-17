import { afterEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const h=vi.hoisted(()=>({resize:vi.fn(()=>({toPNG:()=>Buffer.from('png')})),destroy:vi.fn(),spawn:vi.fn(),loadFile:vi.fn(),executeJavaScript:vi.fn(async()=>false)}));
vi.mock('electron',()=>({BrowserWindow:class{webContents={executeJavaScript:h.executeJavaScript,capturePage:async()=>({resize:h.resize})};loadFile=h.loadFile;destroy=h.destroy;},nativeImage:{createFromBuffer:()=>({isEmpty:()=>false,getSize:()=>({width:100,height:100}),resize:()=>({toDataURL:()=>'data:image/png;base64,dGVzdA=='})})}}));
vi.mock('../video/videoEncoderPath',()=>({videoEncoderPath:()=>String.raw`C:\用户\张 三\Gravity\ffmpeg.exe`}));
vi.mock('node:child_process',()=>({spawn:h.spawn}));
vi.mock('../video/explainerRender',()=>({runVideoEncoder:vi.fn()}));
vi.mock('../../creative/drafts/creativeMotionRender',()=>({renderCreativeMotionClip:vi.fn()}));
vi.mock('../video/explainerSpeech',()=>({synthesizeNarration:vi.fn()}));
import { renderCreativeHtml, videoDuration, renderReferenceCreative } from './referenceCreativeRender';
const roots:string[]=[];
afterEach(()=>{vi.clearAllMocks();roots.splice(0).forEach(root=>rmSync(root,{recursive:true,force:true}));});
it('高 DPI 截图归一化为指定成品尺寸，中文空格目录不通过 URL 拼接',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'创作 Windows 空格-'));roots.push(dir);
 const path=await renderCreativeHtml('<html>自己的素材</html>',dir,'画面 #1',720,1280);
 expect(h.loadFile).toHaveBeenCalledWith(join(dir,'画面 #1.html'));
 expect(h.resize).toHaveBeenCalledWith({width:720,height:1280,quality:'best'});
 expect(readFileSync(path).toString()).toBe('png');expect(h.destroy).toHaveBeenCalledOnce();
});
it('Windows 路径原样交给编码器参数，不启用 shell 或弹控制台',async()=>{
 const child=Object.assign(new EventEmitter(),{stderr:new EventEmitter(),kill:vi.fn()});
 h.spawn.mockImplementation(()=>{queueMicrotask(()=>{child.stderr.emit('data','Duration: 00:00:12.50');child.emit('close',1);});return child;});
 const path=String.raw`C:\用户\张 三\素材 #1%\视频.mp4`;
 expect(await videoDuration(path)).toBe(12.5);
 expect(h.spawn).toHaveBeenCalledWith(String.raw`C:\用户\张 三\Gravity\ffmpeg.exe`,['-hide_banner','-i',path],{windowsHide:true});
});

it('选择无配音时不调用语音服务，编码器使用静音轨保留合成结构',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'creative-silent-'));roots.push(dir);const path=join(dir,'own.png');writeFileSync(path,'test');
 const speech=vi.fn(),motion=await import('../../creative/drafts/creativeMotionRender');
 const plan={title:'自己的记录',body:'过程',palette:'light' as const,layout:'hero' as const,shots:[{assetId:'own',durationSec:4,heading:'结果',caption:'真实过程',narration:'不应生成这段配音',reason:'真实素材'}]};
 await renderReferenceCreative(plan,new Map([['own',{path,type:'image' as const}]]),'video',dir,'',()=>{},speech,true);
 expect(speech).not.toHaveBeenCalled();expect(motion.renderCreativeMotionClip).toHaveBeenCalledWith(expect.objectContaining({silent:true,plan,dir}));
});

it('六页图片分别输出，封面和正文独立排版，不能合成一张长图',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'creative-series-'));roots.push(dir);const path=join(dir,'own.png');writeFileSync(path,'test');
 const plan={title:'总标题',body:'配文',palette:'light' as const,layout:'hero' as const,imageDelivery:{count:6,cover:true},shots:Array.from({length:6},(_,i)=>({role:(i?'content':'cover') as 'cover'|'content',assetId:'own',durationSec:4,heading:'第'+(i+1)+'张标题',caption:'真实素材',narration:'',reason:'依据'}))};
 const result=await renderReferenceCreative(plan,new Map([['own',{path,type:'image' as const}]]),'image',dir,'',()=>{});
 expect('filePaths' in result&&result.filePaths).toHaveLength(6);expect(h.loadFile).toHaveBeenCalledTimes(6);
 const cover=readFileSync(join(dir,'image-01.html'),'utf8'),second=readFileSync(join(dir,'image-02.html'),'utf8');
 expect(cover).toContain('data-page-role="cover"');expect(second).toContain('data-page-role="content"');expect(cover).not.toContain('第2张标题');expect(second).not.toContain('第1张标题');
});
