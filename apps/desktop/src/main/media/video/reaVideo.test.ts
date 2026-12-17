import { afterEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
const h=vi.hoisted(()=>({fork:vi.fn(),once:vi.fn(),off:vi.fn()}));
vi.mock('electron',()=>({utilityProcess:{fork:h.fork},app:{once:h.once,off:h.off}}));
vi.mock('../reference/referenceCreativeRender',()=>({creativeImageData:vi.fn(),renderCreativeHtml:vi.fn(),videoDuration:vi.fn()}));
import { reaEnvironment, runReaCapture } from './reaVideo';
function child(){const c=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),kill:vi.fn()});h.fork.mockReturnValue(c);return c;}
afterEach(()=>{vi.useRealTimers();vi.clearAllMocks();});
it('内置 CLI 参数固定且不向子进程继承密钥或代码注入环境',async()=>{
 expect(reaEnvironment({PATH:'path',HOME:'home',MINIMAX_API_KEY:'secret',NODE_OPTIONS:'--require evil',ELECTRON_RUN_AS_NODE:'1'})).toEqual({PATH:'path',HOME:'home'});
 const c=child(),promise=runReaCapture('/safe/request.json','/safe');c.stdout.write('{"ok":true}');c.emit('exit',0);expect(await promise).toBe('{"ok":true}');
 expect(h.fork.mock.calls[0][1]).toEqual(['capture-browser-scenario','/safe/request.json','--format','json']);expect(h.fork.mock.calls[0][0]).toMatch(/rea-video-worker.cjs$/);
});
it('超过时间上限会停止子进程并返回可重试错误',async()=>{vi.useFakeTimers();const c=child(),promise=runReaCapture('/safe/request.json','/safe');const assertion=expect(promise).rejects.toThrow('3分钟');await vi.advanceTimersByTimeAsync(180001);await assertion;expect(c.kill).toHaveBeenCalledOnce();expect(h.off).toHaveBeenCalled();});
it('非零退出不会当作已完成的参考',async()=>{const c=child(),promise=runReaCapture('/safe/request.json','/safe');c.emit('exit',1);await expect(promise).rejects.toThrow('退出码 1');});

it('Windows 子进程保留系统目录和用户路径，但不带密钥或注入选项',()=>{
 const env={Path:String.raw`C:\Windows\System32`,SystemRoot:String.raw`C:\Windows`,ProgramW6432:String.raw`C:\Program Files`,LOCALAPPDATA:String.raw`D:\用户\张 三\AppData\Local`,APPDATA:'roaming',MINIMAX_API_KEY:'secret',NODE_OPTIONS:'--require evil'};
 expect(reaEnvironment(env)).toEqual({Path:env.Path,SystemRoot:env.SystemRoot,ProgramW6432:env.ProgramW6432,LOCALAPPDATA:env.LOCALAPPDATA,APPDATA:env.APPDATA});
});
