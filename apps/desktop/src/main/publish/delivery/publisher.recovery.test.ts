import {it,expect,vi,beforeEach} from 'vitest';
const state=vi.hoisted(()=>({job:{id:'j',profileId:'p',accountId:'a',channel:'xiaohongshu',scheduledAt:0,createdAt:0,updatedAt:0,finishedAt:null,lastError:null,publishRecordId:null,taskId:'t',status:'queued',attemptCount:0,startedAt:0,payload:{title:'test',body:'test',hashtags:[],coverPaths:[],variantId:'v'}},failure:null as {ok:false;error:string;submissionAttempted?:boolean}|null,published:0, receipt: null as string | null, throwSubmit:false, recordFails:true, statusFails:false}));
vi.mock('../../autoUpdate',()=>({registerUpdateGuard:()=>{}}));
vi.mock('./publishControl',()=>({publishingPaused:()=>false}));
vi.mock('../../repo',()=>({addPublishRecord:async()=>{if(state.recordFails)throw Error('simulated record write failure')},listJobsByStatus:async()=>[state.job],listMediaAccounts:async()=>[],updateMediaAccount:async()=>{},updatePublishJobStatus:async(_id: string,patch: Record<string,unknown>)=>{if(state.statusFails&&patch.status==='published')throw Error('status failure');Object.assign(state.job,patch)}}));
vi.mock('../../chromePath',()=>({resolveChromePath:()=>'/mock/chrome'}));
vi.mock('../../accounts/credentials',()=>({ensureChromiumProfileDir:()=>'/mock/profile'}));
vi.mock('../../platforms/registry',()=>({getAdapter:()=>({ensureSession:async()=>({ok:true}),publishNote:async()=>{state.published++;if(state.failure)return state.failure;if(state.throwSubmit)throw Error('connection lost after submit');return {ok:true,value:{noteUrl:'https://example.com/post'}}}})}));
vi.mock('../../platforms/adapter-runtime',()=>({makeDesktopContext:()=>({}),humanSleep:async()=>{}}));
vi.mock('./publish-events',()=>({emitPublish:()=>{}}));
vi.mock('../review/publishGuard',()=>({findContextualBlockingIssues:async()=>[],complianceRejectMessage:()=>''}));
vi.mock('../../storage',()=>({getSetting:(key:string)=>key.startsWith('publish_receipt:')?state.receipt:null,setSetting:(_key:string,value:string)=>{state.receipt=value}}));
vi.mock('playwright-core',()=>({chromium:{launchPersistentContext:async()=>({close:async()=>{}})}}));
import { _internal } from './publisher';
import type { PublishJob, MediaAccount } from '@gravity/core';
const {executeJob,reclaimStaleUploading}=_internal;
beforeEach(()=>{state.failure=null;state.receipt=null;state.published=0;state.throwSubmit=false;state.recordFails=true;state.statusFails=false;Object.assign(state.job,{status:'queued',attemptCount:0,startedAt:0});});
it('平台成功而台账失败时保留链接并转人工核对',async()=>{
 await executeJob({id:'a',channel:'xiaohongshu',consecutiveFailures:0} as MediaAccount,state.job as PublishJob,{humanizeMinMs:0,humanizeMaxMs:0,failureThreshold:3,freqPerDay:3});
 expect(state.published).toBe(1);expect(state.job.status).toBe('waiting_user_action');expect(state.receipt).toBe('https://example.com/post');
 await executeJob({id:'a',channel:'xiaohongshu',consecutiveFailures:0} as MediaAccount,state.job as PublishJob,{humanizeMinMs:0,humanizeMaxMs:0,failureThreshold:3,freqPerDay:3});
 expect(state.published).toBe(1);
});
it('崩溃遗留提交转人工核对，禁止自动重新排队',async()=>{
 Object.assign(state.job,{status:'uploading',startedAt:Date.now()-360000});
 await reclaimStaleUploading();expect(state.job.status).toBe('waiting_user_action');
});

it('提交后异常不进入失败重试或账号降级',async()=>{
 state.throwSubmit=true;
 await executeJob({id:'a',channel:'xiaohongshu',consecutiveFailures:0} as MediaAccount,state.job as PublishJob,{humanizeMinMs:0,humanizeMaxMs:0,failureThreshold:3,freqPerDay:3});
 expect(state.job.status).toBe('waiting_user_action');expect(state.job.attemptCount).toBe(0);
});
it('台账已保存但任务状态写失败，同样不重新提交',async()=>{
 state.recordFails=false;state.statusFails=true;
 await executeJob({id:'a',channel:'xiaohongshu',consecutiveFailures:0} as MediaAccount,state.job as PublishJob,{humanizeMinMs:0,humanizeMaxMs:0,failureThreshold:3,freqPerDay:3});
 expect(state.job.status).toBe('waiting_user_action');expect(state.receipt).toBe('https://example.com/post');
});
it('正常成功仍推进已发布状态',async()=>{
 state.recordFails=false;
 await executeJob({id:'a',channel:'xiaohongshu',consecutiveFailures:0} as MediaAccount,state.job as PublishJob,{humanizeMinMs:0,humanizeMaxMs:0,failureThreshold:3,freqPerDay:3});
 expect(state.job.status).toBe('published');expect(state.published).toBe(1);
});

it('重启恢复直接显示本地成功凭据，无需尝试再次发布',async()=>{
 state.receipt='https://example.com/recovered';Object.assign(state.job,{status:'uploading',startedAt:Date.now()-360000});
 await reclaimStaleUploading();expect(state.job.status).toBe('waiting_user_action');
 expect(state.job.lastError).toContain(state.receipt);expect(state.published).toBe(0);
});

it('提交前失败保留具体阶段，不误报已投稿也不自动重试',async()=>{
 state.failure={ok:false,error:'填写标题失败：找不到输入框',submissionAttempted:false};
 await executeJob({id:'a',channel:'xiaohongshu',consecutiveFailures:0} as MediaAccount,state.job as PublishJob,{humanizeMinMs:0,humanizeMaxMs:0,failureThreshold:3,freqPerDay:3});
 expect(state.job.status).toBe('waiting_user_action');
 expect(state.job.lastError).toContain('尚未点击发布');expect(state.job.lastError).toContain('填写标题失败');expect(state.published).toBe(1);
});
it('尝试提交后失败保留原因并要求核对，禁止自动重投',async()=>{
 state.failure={ok:false,error:'未取得笔记链接',submissionAttempted:true};
 await executeJob({id:'a',channel:'xiaohongshu',consecutiveFailures:0} as MediaAccount,state.job as PublishJob,{humanizeMinMs:0,humanizeMaxMs:0,failureThreshold:3,freqPerDay:3});
 expect(state.job.status).toBe('waiting_user_action');expect(state.job.lastError).toContain('发布结果待核对');expect(state.job.lastError).toContain('未取得笔记链接');expect(state.job.attemptCount).toBe(0);
});
