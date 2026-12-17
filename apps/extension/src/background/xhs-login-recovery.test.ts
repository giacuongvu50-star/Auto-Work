import { afterEach, expect, it, vi } from 'vitest';
import { recoverXhsLogin } from './xhs-login-recovery';
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
function setup(readyAfter = 2) {
  vi.useFakeTimers(); let probes = 0;
  const sendMessage = vi.fn(async (_tab:number,m:{type:string}) => m.type === 'XHS_COLLECTION_LOGIN' ? {ready: ++probes >= readyAfter} : {});
  const update = vi.fn(async()=>{}), restore = vi.fn(async()=>{});
  const get = vi.fn(async()=>({windowId:20}));
  vi.stubGlobal('chrome',{tabs:{get,update,sendMessage},windows:{update:restore}});
  return {sendMessage,update,restore,get};
}
const task={expectedAccountId:'b'.repeat(24),accountName:'账号 B'};
const target='https://creator.xiaohongshu.com/new/note-manager';
it('恢复最小化窗口，扫错账号继续等待，身份正确才返回原作品页',async()=>{
  const {sendMessage,update,restore}=setup(3), progress=vi.fn();
  const pending=recoverXhsLogin({id:9,temporaryWindowId:20},task,{kind:'mismatch',observedAccountId:'a'.repeat(24)},target,{progress});
  await vi.advanceTimersByTimeAsync(1000);
  expect(update).not.toHaveBeenCalledWith(9,expect.objectContaining({url:target}));
  await vi.runAllTimersAsync(); await pending;
  expect(restore).toHaveBeenCalledWith(20,{state:'normal',focused:true});
  expect(update).toHaveBeenLastCalledWith(9,{url:target,active:true});
  expect(progress.mock.calls.map(c=>c[0])).toEqual(['waiting_login','collecting']);
  expect(progress.mock.calls[0][1]).toContain('账号 B');
  expect(sendMessage).toHaveBeenLastCalledWith(9,{type:'XHS_COLLECTION_LOGIN_END'});
});
it('取消后不导航、不继续采集，并移除页面提示',async()=>{
  const {update,sendMessage}=setup(Infinity), controller=new AbortController();
  const pending=recoverXhsLogin({id:9},task,{kind:'login'},target,{signal:controller.signal});
  const rejected=expect(pending).rejects.toThrow('取消');
  await vi.advanceTimersByTimeAsync(10);controller.abort();await vi.runAllTimersAsync();await rejected;
  expect(update).not.toHaveBeenCalledWith(9,expect.objectContaining({url:target}));
  expect(sendMessage).toHaveBeenLastCalledWith(9,{type:'XHS_COLLECTION_LOGIN_END'});
});
it('五分钟仍未确认身份时结束，不刷新二维码',async()=>{
  const {update}=setup(Infinity);
  const pending=recoverXhsLogin({id:9},task,{kind:'verification'},target);
  const rejected=expect(pending).rejects.toThrow('超时');await vi.runAllTimersAsync();await rejected;
  expect(update).toHaveBeenCalledTimes(1);
});
it('用户关闭登录页后立即结束等待',async()=>{
  const {get}=setup(Infinity);get.mockRejectedValueOnce(new Error('No tab'));
  await expect(recoverXhsLogin({id:9},task,{kind:'login'},target)).rejects.toThrow('No tab');
});
