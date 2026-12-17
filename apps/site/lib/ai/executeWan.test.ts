import {beforeEach,afterEach,it,expect,vi} from 'vitest';
const m=vi.hoisted(()=>({config:vi.fn(),rate:vi.fn(),reserve:vi.fn(),mark:vi.fn(),owned:vi.fn(),previous:vi.fn(),release:vi.fn(),ready:true}));
vi.mock('./wanReadiness',()=>({wanReadiness:async()=>({available:m.ready,reason:'通道尚未就绪',checkedAt:0})}));
vi.mock('./serviceConfig',()=>({resolveAIService:m.config}));
vi.mock('@/lib/api/sharedRateLimit',()=>({sharedRateLimitGate:m.rate}));
vi.mock('./mediaUsage',()=>({reserveMedia:m.reserve,markMedia:m.mark,ownedMedia:m.owned,previousMediaRequest:m.previous,releaseRejectedRequestKey:m.release,MediaQuotaError:class extends Error{},MediaUnitConflictError:class extends Error{}}));
import {executeWan} from './executeWan';
import {WAN_CREATE_PATH,WAN_QUERY_PATH,wanInput} from '../../../../packages/core/src/providers/wan';
const body=()=>({model:'wan3.0-video',input:{prompt:'一只猫慢慢走过窗边'},parameters:{resolution:'720P',ratio:'9:16',duration:6}});
const input=()=>({path:WAN_CREATE_PATH,method:'POST',body:body(),requestKey:'req-1',videoUnit:{key:'round:standalone',phase:'standalone'}});
const call=(data:unknown=input())=>executeWan(new Request('https://gravity.test',{method:'POST',body:JSON.stringify(data)}),{id:'u'});
let fetcher:ReturnType<typeof vi.fn>;
beforeEach(()=>{vi.resetAllMocks();m.ready=true;vi.stubEnv('WAN_PROVIDER','qwen');m.config.mockResolvedValue({key:'private-secret',baseUrl:'https://maas.qianwenaiapi.com/compatible-mode/v1'});m.rate.mockResolvedValue(null);m.reserve.mockResolvedValue('r');fetcher=vi.fn().mockResolvedValue(Response.json({output:{task_id:'task-1',task_status:'PENDING'}}));vi.stubGlobal('fetch',fetcher);});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it('unavailable channel prevents generation before quota reservation, while existing jobs remain recoverable',async()=>{
 m.ready=false;expect((await call()).status).toBe(503);expect(m.reserve).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
 m.previous.mockResolvedValue({task_id:'existing',video_unit_key:'round:standalone',status:'submitted'});m.owned.mockResolvedValue({api_path:WAN_CREATE_PATH,base_url:'https://maas.qianwenaiapi.com'});
 expect(await (await call()).json()).toEqual({task_id:'existing'});expect(fetcher).not.toHaveBeenCalled();
});
it('uses official Qwen credentials by default and the documented native path, reserves and checkpoints before returning',async()=>{
 vi.stubEnv('WAN_PROVIDER',undefined);
 const r=await call();expect(r.status).toBe(200);expect(await r.json()).toEqual({task_id:'task-1'});
 expect(m.config).toHaveBeenCalledWith('qwen');expect(fetcher.mock.calls[0][0]).toBe('https://maas.qianwenaiapi.com/api/v1/services/aigc/video-generation/video-synthesis');
 expect(m.reserve).toHaveBeenCalledWith('u','video',WAN_CREATE_PATH,'https://maas.qianwenaiapi.com',expect.anything(),'req-1');
 expect(fetcher.mock.calls[0][1].headers.Authorization).toBe('Bearer private-secret');expect(m.mark).toHaveBeenCalledWith('r','submitted','task-1');
 expect(m.reserve.mock.invocationCallOrder[0]).toBeLessThan(fetcher.mock.invocationCallOrder[0]!);
});
it('rejects arbitrary hosts, wrong models, invalid presets and remote reference URLs before reserving',async()=>{
 for(const value of [{...input(),path:'https://evil.test'}, {...input(),body:{...body(),model:'unknown'}},{...input(),body:{...body(),parameters:{...body().parameters,resolution:'768P'}}},{...input(),body:{...body(),input:{prompt:'x',media:[{type:'reference_video',url:'http://127.0.0.1/x.mp4'}]}}}])expect((await call(value)).status).toBe(400);
 expect(m.reserve).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
});
it('requires task ownership, vendor family and original endpoint for queries',async()=>{
 const query={method:'GET',path:WAN_QUERY_PATH+'task-1'};
 expect((await call(query)).status).toBe(404);
 m.owned.mockResolvedValue({id:'r',api_path:'/v2/video_generation',base_url:'https://maas.qianwenaiapi.com'});expect((await call(query)).status).toBe(404);
 m.owned.mockResolvedValue({id:'r',api_path:WAN_CREATE_PATH,base_url:'https://changed.test'});expect((await call(query)).status).toBe(409);expect(fetcher).not.toHaveBeenCalled();
});
it('returns a normalized ready result without leaking echoed prompts and preserves output duration',async()=>{
 m.owned.mockResolvedValue({id:'r',api_path:WAN_CREATE_PATH,base_url:'https://maas.qianwenaiapi.com'});
 fetcher.mockResolvedValue(Response.json({output:{task_id:'task-1',task_status:'SUCCEEDED',video_url:'https://cdn.example/video.mp4',orig_prompt:'private'},usage:{duration:12,output_video_duration:6,SR:720}}));
 const r=await call({method:'GET',path:WAN_QUERY_PATH+'task-1'});expect(await r.json()).toEqual({task:{id:'task-1',status:'succeeded',content:{url:'https://cdn.example/video.mp4'},duration:6,resolution:'720P'}});expect(m.mark).toHaveBeenCalledWith('r','ready');expect(m.reserve).not.toHaveBeenCalled();
});
it('uses the async creation header only for submission so official task polling is accepted',async()=>{
 fetcher.mockImplementation(async (_url:string,init:RequestInit)=>init.method==='GET'&&new Headers(init.headers).has('X-DashScope-Async')
  ?Response.json({code:'AccessDenied',message:'current user api does not support asynchronous calls'},{status:403})
  :Response.json({output:{task_id:'task-1',task_status:'RUNNING'}}));
 expect((await call()).status).toBe(200);
 expect(new Headers(fetcher.mock.calls[0][1].headers).get('X-DashScope-Async')).toBe('enable');
 m.owned.mockResolvedValue({id:'r',api_path:WAN_CREATE_PATH,base_url:'https://maas.qianwenaiapi.com'});
 const result=await call({method:'GET',path:WAN_QUERY_PATH+'task-1'});
 expect(result.status).toBe(200);expect((await result.json()).task.status).toBe('running');
 expect(new Headers(fetcher.mock.calls[1][1].headers).has('X-DashScope-Async')).toBe(false);
 expect(m.reserve).toHaveBeenCalledTimes(1);
});
it('does not resubmit unresolved or previously submitted requests',async()=>{
 m.previous.mockResolvedValue({task_id:null,status:'reserved',video_unit_key:'round:standalone'});expect((await call()).status).toBe(409);
 m.previous.mockResolvedValue({task_id:'task-1',status:'submitted',video_unit_key:'round:standalone'});m.owned.mockResolvedValue({api_path:WAN_CREATE_PATH,base_url:'https://maas.qianwenaiapi.com'});
 expect(await (await call()).json()).toEqual({task_id:'task-1'});expect(fetcher).not.toHaveBeenCalled();expect(m.reserve).not.toHaveBeenCalled();
});
it('releases confirmed rejection, retains ambiguous timeout and handles confirmed generation failure',async()=>{
 fetcher.mockResolvedValueOnce(new Response('private',{status:403}));expect((await call()).status).toBe(502);expect(m.mark).toHaveBeenCalledWith('r','rejected');
 m.mark.mockClear();fetcher.mockRejectedValueOnce(Error('timeout'));expect((await call()).status).toBe(502);expect(m.mark).not.toHaveBeenCalled();
 m.owned.mockResolvedValue({id:'r',api_path:WAN_CREATE_PATH,base_url:'https://maas.qianwenaiapi.com'});fetcher.mockResolvedValueOnce(Response.json({output:{task_id:'task-1',task_status:'FAILED',message:'secret'}}));
 const r=await call({method:'GET',path:WAN_QUERY_PATH+'task-1'});expect(await r.text()).not.toContain('secret');expect(m.mark).toHaveBeenCalledWith('r','rejected');
});
it('does not mark UNKNOWN as failed or ready and never trusts mismatched task IDs',async()=>{
 m.owned.mockResolvedValue({id:'r',api_path:WAN_CREATE_PATH,base_url:'https://maas.qianwenaiapi.com'});
 for(const output of [{task_id:'task-1',task_status:'UNKNOWN'},{task_id:'someone-else',task_status:'SUCCEEDED',video_url:'https://cdn.example/video.mp4'}]){
 fetcher.mockResolvedValueOnce(Response.json({output}));expect((await call({method:'GET',path:WAN_QUERY_PATH+'task-1'})).status).toBe(502);}
 expect(m.mark).not.toHaveBeenCalled();
});
it('constrains reference clips and preserves explicit silence',()=>{
 const b={...body(),input:{prompt:'走路',media:[{type:'reference_video',url:'data:video/mp4;base64,AAAA'}]},parameters:{...body().parameters,audio:false}};
 expect(wanInput(b).parameters.audio).toBe(false);expect(()=>wanInput({...b,parameters:{...b.parameters,duration:30}})).toThrow();
});
it('releases the reservation on UniRouter model_not_found even when returned as HTTP 503',async()=>{
 vi.stubEnv('WAN_PROVIDER','unirouter');m.config.mockResolvedValue({key:'router-key',baseUrl:'https://api.uni-router.net'});
 fetcher.mockResolvedValueOnce(Response.json({error:{code:'model_not_found',message:'private upstream detail'}},{status:503}));
 const r=await call();expect(r.status).toBe(502);const body=await r.json();expect(body.code).toBe('WAN_CHANNEL_UNAVAILABLE');expect(JSON.stringify(body)).not.toContain('private');expect(m.mark).toHaveBeenCalledWith('r','rejected');
});

it('uses the recorded UniRouter endpoint to recover old tasks while new tasks default to official',async()=>{
 m.config.mockImplementation(async provider=>provider==='unirouter'?{key:'router-key',baseUrl:'https://api.uni-router.net'}:{key:'official-key',baseUrl:'https://maas.qianwenaiapi.com/compatible-mode/v1'});
 m.owned.mockResolvedValue({id:'r',api_path:WAN_CREATE_PATH,base_url:'https://api.uni-router.net'});
 fetcher.mockResolvedValue(Response.json({output:{task_id:'old-task',task_status:'RUNNING'}}));
 expect((await call({method:'GET',path:WAN_QUERY_PATH+'old-task'})).status).toBe(200);
 expect(fetcher.mock.calls[0][0]).toBe('https://api.uni-router.net'+WAN_QUERY_PATH+'old-task');
 expect(fetcher.mock.calls[0][1].headers.Authorization).toBe('Bearer router-key');
 expect(m.config).toHaveBeenCalledWith('unirouter');
});
it('preserves official task queries after switching new submissions to UniRouter',async()=>{
 vi.stubEnv('WAN_PROVIDER','unirouter');m.ready=false;
 m.owned.mockResolvedValue({id:'r',api_path:WAN_CREATE_PATH,base_url:'https://maas.qianwenaiapi.com'});
 fetcher.mockResolvedValue(Response.json({output:{task_id:'task-1',task_status:'RUNNING'}}));
 expect((await call({method:'GET',path:WAN_QUERY_PATH+'task-1'})).status).toBe(200);
 expect(fetcher.mock.calls[0][0]).toBe('https://maas.qianwenaiapi.com/api/v1/tasks/task-1');
 expect(m.config).toHaveBeenCalledWith('qwen');
});
it('changing providers never resubmits an accepted request',async()=>{
 m.previous.mockResolvedValue({task_id:'old-task',status:'submitted',video_unit_key:'round:standalone'});
 m.owned.mockResolvedValue({api_path:WAN_CREATE_PATH,base_url:'https://api.uni-router.net'});
 expect(await (await call()).json()).toEqual({task_id:'old-task'});
 expect(fetcher).not.toHaveBeenCalled();expect(m.reserve).not.toHaveBeenCalled();
});
it('does not fall back to UniRouter when official configuration is missing',async()=>{
 m.config.mockResolvedValue(null);expect((await call()).status).toBe(503);
 expect(m.config).toHaveBeenCalledExactlyOnceWith('qwen');expect(m.reserve).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
});
it('can explicitly switch new submissions to UniRouter',async()=>{
 vi.stubEnv('WAN_PROVIDER','unirouter');m.config.mockResolvedValue({key:'router-key',baseUrl:'https://api.uni-router.net'});
 expect((await call()).status).toBe(200);expect(fetcher.mock.calls[0][0]).toBe('https://api.uni-router.net'+WAN_CREATE_PATH);
 expect(fetcher.mock.calls[0][1].headers.Authorization).toBe('Bearer router-key');
});
it('reports UniRouter 403 insufficient_user_quota as balance, not authentication or connection failure',async()=>{
 vi.stubEnv('WAN_PROVIDER','unirouter');m.config.mockResolvedValue({key:'router-key',baseUrl:'https://api.uni-router.net'});
 fetcher.mockResolvedValue(Response.json({error:{code:'insufficient_user_quota',message:'用户额度不足, 剩余额度: ¥0.000000'}},{status:403}));
 const response=await call(input());expect(await response.json()).toMatchObject({code:'WAN_PROVIDER_BALANCE'});
 expect(m.mark).toHaveBeenCalledWith('r','rejected');
});
