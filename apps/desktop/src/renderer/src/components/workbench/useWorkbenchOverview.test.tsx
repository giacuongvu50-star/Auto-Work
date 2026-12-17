// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useWorkbenchOverview } from './useWorkbenchOverview';
afterEach(cleanup);
it('切换工作空间后丢弃旧请求，刷新失败不保留旧工作空间任务',async()=>{
 let finishOld!:(value:unknown)=>void;
 const get=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>finishOld=resolve)).mockResolvedValue({plan:{id:'p2-plan',profileId:'p2'},tasks:[{id:'p2-task',profileId:'p2'}]});
 window.gravity={plan:{get,onEvent:()=>()=>{}},content:{list:vi.fn().mockResolvedValue([])},assets:{list:vi.fn().mockResolvedValue([])},publish:{subscribe:()=>()=>{}},chat:{onEvent:()=>()=>{}}} as any;
 const {result,rerender}=renderHook(({id})=>useWorkbenchOverview(id,true),{initialProps:{id:'p1'}});
 await waitFor(()=>expect(get).toHaveBeenCalledTimes(1));rerender({id:'p2'});
 await waitFor(()=>expect(result.current.data?.profileId).toBe('p2'));
 await act(async()=>finishOld({plan:{id:'p1-plan',profileId:'p1'},tasks:[{id:'old'}]}));
 expect(result.current.data?.bundle?.tasks[0].id).toBe('p2-task');
 get.mockRejectedValueOnce(new Error('失败'));await act(()=>result.current.refresh());
 expect(result.current.data?.planFailed).toBe(true);expect(result.current.data?.bundle).toBeNull();
});
it('独立素材读取失败不影响计划，并拒绝不同工作空间的返回计划',async()=>{
 window.gravity={plan:{get:vi.fn().mockResolvedValue({plan:{id:'old',profileId:'other'},tasks:[]}),onEvent:()=>()=>{}},content:{list:vi.fn().mockResolvedValue([])},assets:{list:vi.fn().mockRejectedValue(new Error('素材离线'))},publish:{subscribe:()=>()=>{}},chat:{onEvent:()=>()=>{}}} as any;
 const {result}=renderHook(()=>useWorkbenchOverview('current',true));
 await waitFor(()=>expect(result.current.loading).toBe(false));expect(result.current.data?.planFailed).toBe(true);expect(result.current.data?.bundle).toBeNull();expect(result.current.data?.errors).toHaveLength(2);
});
