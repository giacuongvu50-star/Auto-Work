import {beforeEach,afterEach,it,expect,vi} from 'vitest';
const m=vi.hoisted(()=>({data:new Map<string,string>(),base:'https://test',request:vi.fn()}));
vi.mock('../../storage',()=>({getSetting:(k:string)=>m.data.get(k)??null,setSetting:(k:string,v:string)=>m.data.set(k,v)}));
vi.mock('../../apiClient',()=>({apiBaseUrl:()=>m.base}));
vi.mock('../providers/minimaxTransport',()=>({PLATFORM_MINIMAX:'platform',platformMediaRequest:m.request}));
import {recordVideoSuccess,hasVideoSuccess,videoSuccessesToday,nextVideoRound,videoUnit,flushVideoSuccesses} from './videoBilling';
const trial={key:'round:trial',phase:'trial' as const};
beforeEach(()=>{m.data.clear();m.data.set('auth_email','one@test');m.request.mockReset().mockResolvedValue(Response.json({ok:true}));vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-30T09:00:00Z'));});afterEach(()=>vi.useRealTimers());
it('同一试片重复交付只记一次，重做的新版本和完整成片分别计量',async()=>{
 for(let i=0;i<5;i++)await recordVideoSuccess('platform',trial,'H3',['task0']);
 expect(videoSuccessesToday()).toBe(1);expect(m.request).toHaveBeenCalledTimes(1);
 await recordVideoSuccess('platform',{key:'round:final',phase:'final'},'story',['task0','task5']);expect(videoSuccessesToday()).toBe(2);
 await recordVideoSuccess('platform',{key:'next:trial',phase:'trial'},'H3',['task6']);expect(videoSuccessesToday()).toBe(3);
});
it('交付响应丢失保留凭证，重试只同步且跨日不再扣一次',async()=>{
 m.request.mockRejectedValueOnce(Error('lost'));await recordVideoSuccess('platform',trial,'H3',['task1']);expect(hasVideoSuccess(trial)).toBe(true);expect(videoSuccessesToday()).toBe(1);
 vi.setSystemTime(new Date('2026-10-31T09:00:00Z'));await flushVideoSuccesses();await recordVideoSuccess('platform',trial,'H3',['task1']);expect(videoSuccessesToday()).toBe(0);expect(m.request).toHaveBeenCalledTimes(2);
 expect(m.request.mock.calls[1][0].taskIds).toEqual(['task1']);
});
it('切换账号或服务地址不串用量和待同步凭证',async()=>{
 await recordVideoSuccess(null,trial,'H3',[]);m.data.set('auth_email','two@test');expect(videoSuccessesToday()).toBe(0);expect(hasVideoSuccess(trial)).toBe(false);
});
it('每个新生成版本使用独立标识，恢复任务标识稳定；分镜属于完整阶段',()=>{
 const job={id:'job',billingRoundId:'round',taskId:'t',kind:'video',scope:'story',sampleIndex:0,createdAt:1} as any;
 const first=nextVideoRound(),second=nextVideoRound();expect(first).not.toBe(second);expect(first).not.toBe('round');expect(videoUnit(job,0)).toEqual(videoUnit(job,0));
 expect(videoUnit(job,0)).toEqual(trial);expect(videoUnit(job,1)).toEqual({key:'round:final',phase:'final'});expect(videoUnit(job)).toEqual(videoUnit(job,1));
});
