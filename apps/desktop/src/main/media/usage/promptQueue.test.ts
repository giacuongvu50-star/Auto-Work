import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PromptQueue, type PromptRequest } from './promptQueue';
const dirs:string[]=[];afterEach(()=>{for(const d of dirs)rmSync(d,{recursive:true,force:true});dirs.length=0;});
const request:PromptRequest={taskId:'t',variantId:'v',scope:'draft',kind:'image',count:3,mode:'pages',pages:[0,1,2].map(index=>({index,before:`原文${index}`,input:{taskId:'t',variantId:'v',kind:'image',imageConcept:`原文${index}`}}))};
function fixture(execute=vi.fn(async()=>({ok:true,prompt:'优化后'}))){const dir=mkdtempSync(join(tmpdir(),'prompt-'));dirs.push(dir);const deps={file:join(dir,'jobs.json'),profile:()=> 'p',execute,changed:vi.fn()};return {queue:new PromptQueue(deps),deps,execute};}
it('后台两路执行，已完成结果逐项持久化且只属于原工作空间',async()=>{
 const {queue,deps,execute}=fixture();queue.start('p',request);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('succeeded'));
 expect(execute).toHaveBeenCalledTimes(3);expect(queue.list('other')).toEqual([]);
 expect(new PromptQueue(deps).list('p')[0].pages.every(p=>p.output?.prompt==='优化后')).toBe(true);
 expect(()=>queue.start('other',request)).toThrow('工作空间');
});
it('失败重试只执行缺失页，已有输出不丢失',async()=>{
 const execute=vi.fn().mockResolvedValueOnce({ok:false,error:'timeout'}).mockResolvedValue({ok:true,prompt:'成功'});
 const {queue}=fixture(execute);const job=queue.start('p',request);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('partial'));expect(execute).toHaveBeenCalledTimes(3);
 queue.resume('p',job.id);await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('succeeded'));expect(execute).toHaveBeenCalledTimes(4);
});
it('退出应用时在途记录恢复为中断，不自动重发',async()=>{
 const execute=vi.fn(()=>new Promise<any>(()=>{}));const {queue,deps}=fixture(execute);queue.start('p',request);
 const recovered=new PromptQueue(deps);expect(recovered.list('p')[0].state).toBe('interrupted');expect(execute).toHaveBeenCalledTimes(2);
 expect(()=>queue.start('p',request)).toThrow('已有后台优化');
});
it('取消不开始剩余页，在途结果仍保留',async()=>{
 const resolve:((r:any)=>void)[]=[];const execute=vi.fn(()=>new Promise<any>(r=>resolve.push(r)));const {queue}=fixture(execute);const job=queue.start('p',request);queue.cancel('p',job.id);resolve.forEach(r=>r({ok:true,prompt:'已完成'}));
 await vi.waitFor(()=>expect(queue.list('p')[0].pages.filter(p=>p.state==='succeeded')).toHaveLength(2));expect(execute).toHaveBeenCalledTimes(2);expect(queue.list('p')[0].state).toBe('cancelled');
});
it('不能将其他方案的优化请求混入本批',()=>{const {queue}=fixture();expect(()=>queue.start('p',{...request,pages:[{...request.pages[0],input:{...request.pages[0].input,variantId:'other'}}]})).toThrow('参数无效');});

it('取消后退出再重启，不残留运行页或阻塞工作空间',()=>{
 const {queue,deps}=fixture(vi.fn(()=>new Promise<any>(()=>{})));
 const job=queue.start('p',request);queue.cancel('p',job.id);
 const recovered=new PromptQueue(deps);
 expect(recovered.list('p')[0].state).toBe('cancelled');
 expect(recovered.hasRunning()).toBe(false);
 expect(recovered.list('p')[0].pages.some(p=>p.state==='running')).toBe(false);
});
it('会话中断停止后续页，重新打开后只允许显式恢复',async()=>{
 const release:((r:any)=>void)[]=[];
 const {queue,deps,execute}=fixture(vi.fn(()=>new Promise<any>(r=>release.push(r))));
 queue.start('p',request);queue.interrupt();
 for(const done of release)done({ok:true,prompt:'已完成'});
 await vi.waitFor(()=>expect(queue.hasRunning()).toBe(false));
 expect(execute).toHaveBeenCalledTimes(2);
 expect(queue.list('p')[0].state).toBe('interrupted');
 expect(new PromptQueue(deps).list('p')[0].state).toBe('interrupted');
});

it('恢复旧默认方案时固定真实方案，保留成功页且只重试失败页',async()=>{
 const execute=vi.fn().mockResolvedValueOnce({ok:false,error:'timeout'}).mockResolvedValue({ok:true,prompt:'成功'});
 const {queue}=fixture(execute);
 const legacy={...request,variantId:'default',pages:request.pages.map(p=>({...p,input:{...p.input,variantId:'default'}}))};
 const job=queue.start('p',legacy);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('partial'));
 queue.resume('p',job.id,'actual');
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('succeeded'));
 expect(execute).toHaveBeenCalledTimes(4);
 expect(execute.mock.calls[3][0].variantId).toBe('actual');
 expect(queue.list('p')[0].variantId).toBe('actual');
 expect(queue.list('p')[0].pages.every(p=>p.input.variantId==='actual')).toBe(true);
 expect(()=>queue.resume('p',job.id,'other')).toThrow('方案已变更');
});
it('整组部分结果落盘，重启后重试携带已完成页',async()=>{
 const saved=[{title:'已保存页',prompt:'已保存画面'}];
 const execute=vi.fn().mockResolvedValueOnce({ok:false,prompts:saved,error:'第二页中断'}).mockResolvedValue({ok:true,prompt:'已保存画面',prompts:[...saved,{title:'第二页',prompt:'第二页画面'}]});
 const {queue,deps}=fixture(execute);
 const job=queue.start('p',{...request,count:2,mode:'plan',pages:[request.pages[0]]});
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('partial'));
 expect(queue.list('p')[0].pages[0].output?.prompts).toEqual(saved);
 const recovered=new PromptQueue(deps);recovered.resume('p',job.id);
 await vi.waitFor(()=>expect(recovered.list('p')[0].state).toBe('succeeded'));
 expect(execute.mock.calls[1][0].completedPrompts).toEqual(saved);
});
