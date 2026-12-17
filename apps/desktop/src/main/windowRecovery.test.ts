import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('electron',()=>({dialog:{showMessageBox:vi.fn()}}));
import {dialog} from 'electron';
import {installWindowRecovery} from './windowRecovery';
function fixture(){const win=Object.assign(new EventEmitter(),{webContents:new EventEmitter(),isDestroyed:()=>false,isMinimized:()=>false,show:vi.fn(),restore:vi.fn()});return win;}
afterEach(()=>{vi.useRealTimers();vi.clearAllMocks();});
it('加载失败显示恢复入口，用户确认才重载；不重建后台服务',async()=>{
 const win=fixture();let resolve!:(v:any)=>void;vi.mocked(dialog.showMessageBox).mockImplementation(()=>new Promise(r=>resolve=r));
 const load=vi.fn().mockRejectedValueOnce(new Error('load failure')).mockResolvedValue(undefined);
 installWindowRecovery(win as any,load);await Promise.resolve();
 win.webContents.emit('did-fail-load',{},-2,'bad','',true);
 expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);expect(win.show).toHaveBeenCalled();expect(load).toHaveBeenCalledTimes(1);
 resolve({response:0});await Promise.resolve();expect(load).toHaveBeenCalledTimes(2);win.emit('closed');
});
it('成功加载即可显示窗口，不依赖 ready-to-show；关闭后取消看门狗',async()=>{
 vi.useFakeTimers();const win=fixture();installWindowRecovery(win as any,vi.fn().mockResolvedValue(undefined));
 win.webContents.emit('did-finish-load');expect(win.show).toHaveBeenCalledTimes(1);
 await vi.advanceTimersByTimeAsync(25000);expect(dialog.showMessageBox).not.toHaveBeenCalled();
 win.emit('closed');
});
it('长时间加载无结果仍提供恢复；拒绝恢复不循环重试',async()=>{
 vi.useFakeTimers();vi.mocked(dialog.showMessageBox).mockResolvedValue({response:1,checkboxChecked:false});const win=fixture();const load=vi.fn(()=>new Promise(()=>{}));
 installWindowRecovery(win as any,load);await vi.advanceTimersByTimeAsync(60000);
 expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);expect(load).toHaveBeenCalledTimes(1);win.emit('closed');
});
