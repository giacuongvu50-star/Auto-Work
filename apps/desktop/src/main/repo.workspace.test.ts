import { beforeEach, expect, it, vi } from 'vitest';
const state=vi.hoisted(()=>({identity:'session-a',profile:null as string|null,create:vi.fn(),cache:vi.fn(),read:vi.fn(),snapshot:vi.fn(),switch:vi.fn(),jobs:vi.fn(),accounts:vi.fn(),fallback:vi.fn(),kv:vi.fn(),reset:vi.fn(),save:vi.fn()}));
vi.mock('./apiClient',()=>({apiMode:()=>true,apiV1:{getContextKey:()=>state.identity,createWorkspace:state.create,setKv:state.kv,saveProfile:state.save,getActiveProfile:state.read,getState:state.snapshot,switchProfile:state.switch,listPublishJobs:state.jobs,listJobsByStatus:state.jobs,listMediaAccounts:state.accounts},ApiError:class extends Error{constructor(public status:number,message:string){super(message);}},ApiUnavailableError:class extends Error{}}));
vi.mock('./localRepo',()=>({resetWorkbench:state.reset,getActiveProfileId:()=>state.profile,mirrorActiveProfile:(id:string|null)=>{state.profile=id},listPublishJobs:state.fallback,listJobsByStatus:state.fallback,listMediaAccounts:state.fallback}));
vi.mock('./chat/memory/chatMirror',()=>({captureChatMirror:()=>({key:state.identity}),assertChatMirror:(context:{key:string})=>{if(context.key!==state.identity)throw Error('登录会话已变化');},cacheSession:state.cache}));vi.mock('./assets/library/assetDelete',()=>({cleanupAssetFile:()=>{}}));vi.mock('./events',()=>({emitToRenderer:()=>{}}));
import {saveProfile,createWorkspace,resetWorkbench,getActiveProfile,getWorkbenchSnapshot,getActiveProfileId,switchProfile,listPublishJobs,listJobsByStatus,listMediaAccounts} from './repo';
import { initialWorkspace } from '@gravity/core';
import { ApiError } from './apiClient';
beforeEach(()=>{vi.clearAllMocks();state.identity='session-a';state.profile=null;state.read.mockResolvedValue({profile:{id:'cloud',kind:'product'}});state.snapshot.mockResolvedValue({profile:{id:'cloud',kind:'product'},strategy:null,diagnosis:null,activePlan:null});state.switch.mockResolvedValue({ok:true});});
it('登录后读取工作台即恢复生成队列使用的本地指针',async()=>{await getWorkbenchSnapshot();expect(getActiveProfileId()).toBe('cloud');});
it('单独读取当前档案也同步指针，云端无档案时清除旧值',async()=>{await getActiveProfile();expect(state.profile).toBe('cloud');state.read.mockResolvedValue({profile:null});await getActiveProfile();expect(state.profile).toBeNull();});
it('退出再登录后旧切换响应不能覆盖新指针，新会话读取不等旧请求',async()=>{
 let done!:()=>void;state.switch.mockImplementation(()=>new Promise<void>(r=>done=r));
 const pending=switchProfile('old-request');state.identity='session-b';
 await getWorkbenchSnapshot();done();await expect(pending).rejects.toThrow('已变化');expect(state.profile).toBe('cloud');
});
it('服务地址变化后旧快照被拒绝',async()=>{
 let done!:(v:unknown)=>void;state.snapshot.mockImplementation(()=>new Promise(r=>done=r));
 const pending=getWorkbenchSnapshot();state.identity='other-server';state.profile='new';
 done({profile:{id:'old'},strategy:null});await expect(pending).rejects.toThrow('已变化');expect(state.profile).toBe('new');
});
it('切换前发出的旧读取不能回写原档案',async()=>{
 let done!:(v:unknown)=>void;state.read.mockImplementation(()=>new Promise(r=>done=r));const pending=getActiveProfile();
 await switchProfile('new');done({profile:{id:'old'}});await expect(pending).rejects.toThrow('已变化');expect(state.profile).toBe('new');
});
it('切换未完成时不接受旧快照，完成后可正常读取',async()=>{
 let done!:()=>void;state.switch.mockImplementation(()=>new Promise<void>(r=>done=r));const pending=switchProfile('new');
 await expect(getWorkbenchSnapshot()).rejects.toThrow('正在切换');done();await pending;
 state.snapshot.mockResolvedValue({profile:{id:'new'},strategy:null,diagnosis:null,activePlan:null});await getWorkbenchSnapshot();expect(state.profile).toBe('new');
});
it('同会话禁止并发切换，避免服务端执行顺序与本地指针相反',async()=>{
 let finish!:()=>void;state.switch.mockImplementationOnce(()=>new Promise<void>(r=>finish=r));
 const a=switchProfile('a');await expect(switchProfile('b')).rejects.toThrow('正在切换');expect(state.switch).toHaveBeenCalledTimes(1);
 finish();await a;expect(state.profile).toBe('a');
 state.switch.mockResolvedValue({ok:true});await switchProfile('b');expect(state.profile).toBe('b');
});
it.each(['401','network','登录会话已变化'])('API 读取失败 %s 不回退旧账号/发布任务',async message=>{
 state.jobs.mockRejectedValue(Error(message));state.accounts.mockRejectedValue(Error(message));
 await expect(listPublishJobs()).rejects.toThrow(message);await expect(listJobsByStatus(['queued'])).rejects.toThrow(message);await expect(listMediaAccounts()).rejects.toThrow(message);expect(state.fallback).not.toHaveBeenCalled();
});

it('新建清空会话指针和本地缓存，拒绝旧档案在途响应',async()=>{
 state.profile='old';state.kv.mockResolvedValue({ok:true});
 let done!:(v:unknown)=>void;state.read.mockImplementationOnce(()=>new Promise(r=>done=r));const old=getActiveProfile();
 await resetWorkbench();
 expect(state.kv.mock.calls).toEqual(['active_profile_id','active_session_id','active_line','last_page_text'].map(k=>[k,'']));
 expect(state.profile).toBeNull();expect(state.reset).toHaveBeenCalledOnce();
 done({profile:{id:'old'}});await expect(old).rejects.toThrow('已变化');expect(state.profile).toBeNull();
});
it('重置失败不会清空本地镜像或继续启动新档案',async()=>{
 state.profile='old';state.kv.mockRejectedValueOnce(Error('断网'));
 await expect(resetWorkbench()).rejects.toThrow('断网');expect(state.reset).not.toHaveBeenCalled();expect(state.profile).toBe('old');
});

it('档案写入后必须读回当前关联，不再把未关联的写入报告为保存成功',async()=>{
 state.save.mockResolvedValue({ok:true});state.read.mockResolvedValue({profile:null});
 await expect(saveProfile({id:'new',kind:'product'} as any)).rejects.toThrow('未正确关联');expect(state.profile).toBeNull();
 state.read.mockResolvedValue({profile:{id:'new',kind:'product'}});
 await saveProfile({id:'new',kind:'product'} as any);expect(state.profile).toBe('new');
});

it('新空间保存成功后才切换本地指针，并缓存明确归属的会话',async()=>{
 const input={requestId:'workspace-new',line:'personal' as const};const result=initialWorkspace(input,1);
 state.profile='old';state.create.mockResolvedValue(result);
 await createWorkspace(input);
 expect(state.profile).toBe(result.profile.id);
 expect(state.cache).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({id:result.session.id,profileId:result.profile.id}));
});
it('旧服务不支持或断网时保留原空间，不回退清空指针',async()=>{
 state.profile='old';state.create.mockRejectedValue(new ApiError(404,'not found'));
 await expect(createWorkspace({requestId:'workspace-new',line:'personal'})).rejects.toThrow('更新服务端');
 expect(state.profile).toBe('old');expect(state.kv).not.toHaveBeenCalled();expect(state.cache).not.toHaveBeenCalled();
});
it('服务端关联结果不完整时不切换指针，也不写入错误镜像',async()=>{
 state.profile='old';state.create.mockResolvedValue({ok:true});
 await expect(createWorkspace({requestId:'workspace-new',line:'personal'})).rejects.toThrow('完整的工作空间关联');
 expect(state.profile).toBe('old');expect(state.cache).not.toHaveBeenCalled();
});
it('创建过程中退出账号，旧响应不能改变新账号的指针或镜像',async()=>{
 const input={requestId:'workspace-new',line:'personal' as const};let finish!:(result:unknown)=>void;
 state.create.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve));
 const pending=createWorkspace(input);state.identity='session-b';state.profile='other-account';
 finish(initialWorkspace(input,1));await expect(pending).rejects.toThrow('已变化');
 expect(state.profile).toBe('other-account');expect(state.cache).not.toHaveBeenCalled();
});

it('UI 摘要与提示词快照使用各自轻量视图，仍同步档案指针', async () => {
 await getWorkbenchSnapshot('summary'); expect(state.snapshot).toHaveBeenLastCalledWith('summary');
 await getWorkbenchSnapshot(); expect(state.snapshot).toHaveBeenLastCalledWith('snapshot');
 expect(state.profile).toBe('cloud');
});
