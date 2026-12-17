// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useWorkbenchGuide } from './useWorkbenchGuide';
let emit:(e:{type:string})=>void;
let read:ReturnType<typeof vi.fn>;
beforeEach(()=>{
 read=vi.fn().mockResolvedValue({profileId:'p',stage:'profile'});
 Object.defineProperty(window,'gravity',{configurable:true,value:{workbench:{guide:read},chat:{onEvent:(cb:typeof emit)=>{emit=cb;return ()=>{};}},plan:{onEvent:()=>()=>{}},mediaJobs:{onChanged:()=>()=>{}}}});
});
afterEach(cleanup);
it('状态变化后重新读取下一步，而不是等待用户刷新',async()=>{
 const {result}=renderHook(()=>useWorkbenchGuide('p',true));await waitFor(()=>expect(result.current.guide?.stage).toBe('profile'));
 read.mockResolvedValue({profileId:'p',stage:'direction'});act(()=>emit({type:'state-changed'}));await waitFor(()=>expect(result.current.guide?.stage).toBe('direction'));
});
it('隐藏工作台不读取进度，恢复可见时读取',async()=>{
 const {rerender}=renderHook(({active})=>useWorkbenchGuide('p',active),{initialProps:{active:false}});expect(read).not.toHaveBeenCalled();rerender({active:true});await waitFor(()=>expect(read).toHaveBeenCalledOnce());
});
it('切换工作空间后忽略迟到响应',async()=>{
 let resolve!:(v:unknown)=>void;read.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
 const {result,rerender}=renderHook(({id})=>useWorkbenchGuide(id,true),{initialProps:{id:'p'}});
 read.mockResolvedValue({profileId:'p2',stage:'plan'});rerender({id:'p2'});await waitFor(()=>expect(result.current.guide?.stage).toBe('plan'));
 await act(async()=>resolve({profileId:'p',stage:'profile'}));expect(result.current.guide?.profileId).toBe('p2');
});
it('跨档案结果不会显示为当前引导，用户可以重试',async()=>{
 read.mockResolvedValue({profileId:'other',stage:'plan'});const {result}=renderHook(()=>useWorkbenchGuide('p',true));await waitFor(()=>expect(result.current.error).toContain('工作空间'));expect(result.current.guide).toBeNull();
 read.mockResolvedValue({profileId:'p',stage:'direction'});await act(async()=>result.current.refresh());expect(result.current.error).toBe('');expect(result.current.guide?.stage).toBe('direction');
});
