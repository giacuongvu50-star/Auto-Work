import { expect, it, vi } from 'vitest';
import { assertSessionWork, invalidateSessionWork, onSessionInvalidated, runSessionWork } from './sessionWork';
it('新会话不受旧任务影响，嵌套任务继承原会话',async()=>{
 let release!:()=>void;
 const pending=runSessionWork(async()=>{await new Promise<void>(r=>release=r);return runSessionWork(()=>assertSessionWork());});
 invalidateSessionWork();release();
 await expect(pending).rejects.toThrow('登录会话已变化');
 expect(()=>runSessionWork(()=>assertSessionWork())).not.toThrow();
});
it('一个中断处理失败仍会通知其他队列',()=>{
 const log=vi.spyOn(console,'warn').mockImplementation(()=>{}), changed=vi.fn();
 const a=onSessionInvalidated(()=>{throw Error('disk');}),b=onSessionInvalidated(changed);
 try{invalidateSessionWork();expect(changed).toHaveBeenCalledOnce();}finally{a();b();log.mockRestore();}
});
