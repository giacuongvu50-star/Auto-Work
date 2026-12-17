import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { beforeEach, expect, it, vi } from 'vitest';
const h=vi.hoisted(()=>({spawn:vi.fn(),encoder:'C:\\Program Files\\引力场\\resources\\ffmpeg\\ffmpeg.exe'}));
vi.mock('node:child_process',()=>({spawn:h.spawn}));
vi.mock('./videoEncoderPath',()=>({videoEncoderPath:()=>h.encoder}));
import {detectVideoCuts} from './videoShotSampling';
let child:EventEmitter & {stdout:PassThrough;stderr:PassThrough;kill:ReturnType<typeof vi.fn>};
beforeEach(()=>{
 vi.clearAllMocks();child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),kill:vi.fn()});h.spawn.mockReturnValue(child);
});
it('Windows 中文空格路径按完整参数传递，且不启动 shell 或命令窗口',async()=>{
 const source='C:\\Users\\创作者\\我的视频\\参考 & 开场.mp4';
 const pending=detectVideoCuts(source,{start:12,end:18});
 expect(h.spawn).toHaveBeenCalledWith(h.encoder,expect.arrayContaining(['-i',source,'-t','6']),{windowsHide:true});
 child.stderr.write('[showinfo] pts_time:0.25\r\n[showinfo] pts_time:2e0\r\n');child.emit('close',0);
 expect(await pending).toEqual([12.25,14]);
});
it('编码器缺失和失败退出明确报错，不把失败当成没有切镜',async()=>{
 const missing=detectVideoCuts('source.mp4',{start:0,end:6});child.emit('error',new Error('ENOENT'));
 await expect(missing).rejects.toThrow('无法启动');
 const failed=detectVideoCuts('source.mp4',{start:0,end:6});child.emit('close',1);
 await expect(failed).rejects.toThrow('未完成');
});
