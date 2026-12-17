import {beforeEach,afterEach,it,expect,vi} from 'vitest';
const m=vi.hoisted(()=>({auth:vi.fn(),rate:vi.fn(),config:vi.fn(),reserve:vi.fn(),mark:vi.fn(),owned:vi.fn(),file:vi.fn(),previous:vi.fn(),adopt:vi.fn(),ops:vi.fn()}));
vi.mock('@/lib/api/requireAuth',()=>({requireAuth:m.auth}));vi.mock('@/lib/api/sharedRateLimit',()=>({sharedRateLimitGate:m.rate}));vi.mock('@/lib/ai/serviceConfig',()=>({resolveAIService:m.config}));vi.mock('@/lib/opsEvents',()=>({recordOpsEvent:m.ops}));
vi.mock('@/lib/ai/mediaUsage',()=>({reserveMedia:m.reserve,markMedia:m.mark,ownedMedia:m.owned,recordMediaFile:m.file,previousMediaRequest:m.previous,adoptVideoUnit:m.adopt,MediaQuotaError:class extends Error{},MediaUnitConflictError:class extends Error{}}));
import {GET,POST} from '../proxy/minimax/route';
const input=()=>({path:'/v2/video_generation',method:'POST',body:{model:'MiniMax-H3',resolution:'768P',duration:6,ratio:'9:16',content:[{type:'text',text:'咖啡'}]}});
const request=(data:any=input())=>new Request('https://gravity.test',{method:'POST',body:JSON.stringify(data)});
let upstream:ReturnType<typeof vi.fn>;
beforeEach(()=>{vi.resetAllMocks();m.auth.mockResolvedValue({user:{id:'u'}});m.rate.mockResolvedValue(null);m.config.mockResolvedValue({key:'platform-secret',baseUrl:'https://api.minimaxi.com'});m.reserve.mockResolvedValue('r');upstream=vi.fn().mockResolvedValue(Response.json({task_id:'remote-1',unexpected:'secret'}));vi.stubGlobal('fetch',upstream);});
afterEach(()=>vi.unstubAllGlobals());
it('uses server key, reserves before creation and persists ownership before returning id',async()=>{expect(await (await GET(request())).json()).toEqual({available:true});const r=await POST(request());expect(r.status).toBe(200);expect(await r.json()).toEqual({task_id:'remote-1',base_resp:{status_code:0}});expect(m.reserve).toHaveBeenCalledWith('u','video','/v2/video_generation','https://api.minimaxi.com');expect(m.mark).toHaveBeenCalledWith('r','submitted','remote-1');expect(upstream.mock.calls[0][1].headers.Authorization).toBe('Bearer platform-secret');});
it('rejects unauthorized, disabled, malformed and over-quota requests without calling vendor',async()=>{
 m.auth.mockResolvedValueOnce({response:new Response('',{status:401})});expect((await POST(request())).status).toBe(401);m.config.mockResolvedValueOnce(null);expect((await POST(request())).status).toBe(503);
 for(const data of [{...input(),path:'https://evil.test'}, {...input(),body:{...input().body,duration:100}},{...input(),body:{...input().body,content:[{type:'image_url',role:'reference_image',image_url:{url:'http://127.0.0.1'}}]}}])expect((await POST(request(data))).status).toBe(400);
 const {MediaQuotaError}=await import('@/lib/ai/mediaUsage');m.reserve.mockRejectedValueOnce(new MediaQuotaError());expect((await POST(request())).status).toBe(402);expect(upstream).not.toHaveBeenCalled();
});
it('polling requires own task, correct API family and same region; polling never creates or reserves',async()=>{
 const query={path:'/v2/query/video_generation/remote-1',method:'GET'};expect((await POST(request(query))).status).toBe(404);
 m.owned.mockResolvedValue({id:'r',api_path:'/v1/video_generation',base_url:'https://api.minimaxi.com'});expect((await POST(request(query))).status).toBe(404);
 m.owned.mockResolvedValue({id:'r',api_path:'/v2/video_generation',base_url:'https://api.minimax.io'});expect((await POST(request(query))).status).toBe(409);
 m.owned.mockResolvedValue({id:'r',api_path:'/v2/video_generation',base_url:'https://api.minimaxi.com'});upstream.mockResolvedValueOnce(Response.json({task:{id:'remote-1',status:'failed',error:{message:'platform-secret'}}}));const r=await POST(request(query));expect(r.status).toBe(200);expect(await r.text()).not.toContain('platform-secret');expect(m.reserve).not.toHaveBeenCalled();
});
it('known rejection releases daily allowance; uncertain outcomes retain reservation without auto retry',async()=>{
 upstream.mockResolvedValueOnce(new Response('platform-secret',{status:403}));const r=await POST(request());expect(await r.text()).not.toContain('platform-secret');expect(m.mark).toHaveBeenCalledWith('r','rejected');m.mark.mockClear();upstream.mockRejectedValueOnce(Error('network'));expect((await POST(request())).status).toBe(502);expect(m.mark).not.toHaveBeenCalled();expect(upstream).toHaveBeenCalledTimes(2);
});
it('bounds image count and strips arbitrary vendor fields; records Hailuo file ownership',async()=>{
 upstream.mockResolvedValueOnce(Response.json({data:{image_base64:['abc']},base_resp:{status_code:0}}));await POST(request({path:'/v1/image_generation',method:'POST',body:{model:'image-01',prompt:'coffee',aspect_ratio:'1:1',n:100,callback_url:'https://evil.test'}}));const sent=JSON.parse(upstream.mock.calls[0][1].body);expect(sent.n).toBe(1);expect(sent.callback_url).toBeUndefined();
 m.owned.mockResolvedValue({id:'r',api_path:'/v1/video_generation',base_url:'https://api.minimaxi.com'});upstream.mockResolvedValueOnce(Response.json({status:'Success',file_id:'file1'}));await POST(request({path:'/v1/query/video_generation?task_id=remote-1',method:'GET'}));expect(m.file).toHaveBeenCalledWith('r','file1');
});

it('重复提交同一分镜只返回已提交的任务编号，不再调用服务商',async()=>{
 m.previous.mockResolvedValue({task_id:'existing',video_unit_key:'round:trial'});
 const r=await POST(request({...input(),videoUnit:{key:'round:trial',phase:'trial'},requestKey:'job_0'}));expect(await r.json()).toMatchObject({task_id:'existing'});expect(upstream).not.toHaveBeenCalled();expect(m.reserve).not.toHaveBeenCalled();
 m.previous.mockResolvedValue({task_id:null,video_unit_key:'round:trial'});expect((await POST(request({...input(),videoUnit:{key:'round:trial',phase:'trial'},requestKey:'job_0'}))).status).toBe(409);expect(upstream).not.toHaveBeenCalled();
});
it('提供方成功只标记可交付，不直接扣成功次数；失败明确释放',async()=>{
 m.owned.mockResolvedValue({id:'r',api_path:'/v2/video_generation',base_url:'https://api.minimaxi.com',video_unit_key:'round:trial'});
 upstream.mockResolvedValueOnce(Response.json({task:{id:'t',status:'succeeded',content:{url:'https://media.test/video.mp4'}}}));
 await POST(request({path:'/v2/query/video_generation/t',method:'GET'}));expect(m.mark).toHaveBeenCalledWith('r','ready');expect(m.mark).not.toHaveBeenCalledWith('r','completed');
 upstream.mockResolvedValueOnce(Response.json({task:{id:'t',status:'failed'}}));await POST(request({path:'/v2/query/video_generation/t',method:'GET'}));expect(m.mark).toHaveBeenCalledWith('r','rejected');
});
it('配置缺失和读取异常有明确错误码，不创建请求或预占额度',async()=>{
 m.config.mockResolvedValue(null);expect(await (await GET(request())).json()).toEqual({available:false,code:'MEDIA_SERVICE_NOT_READY'});
 const missing=await POST(request());expect(missing.status).toBe(503);expect(await missing.json()).toMatchObject({code:'MEDIA_SERVICE_NOT_READY'});
 m.config.mockRejectedValue({code:'storage',message:'private-secret'});const unreadable=await POST(request());expect(await unreadable.json()).toMatchObject({code:'MEDIA_SERVICE_CONFIG_ERROR'});
 expect(m.reserve).not.toHaveBeenCalled();expect(upstream).not.toHaveBeenCalled();
});

it.each([
 [402,{error:{message:'insufficient balance (1008)'}},'MEDIA_PROVIDER_BALANCE'],
 [402,{error:{message:'payment required'}},'MEDIA_PROVIDER_PAYMENT'],
 [402,{error:{code:'permission_denied',message:'TokenPlan 暂不支持 MiniMax-H3 系列模型 (2068)'}},'MEDIA_PROVIDER_MODEL'],
 [402,{error:{code:'usage_error',message:'usage limit exceeded (2056)'}},'MEDIA_PROVIDER_USAGE_LIMIT'],
 [400,{error:{message:'invalid params: private-secret (2013)'}},'MEDIA_PROVIDER_PARAMS'],
 [422,{error:{message:'video description contains sensitive content (1026)'}},'MEDIA_PROVIDER_CONTENT'],
 [200,{base_resp:{status_code:1004,status_msg:'private-secret'}},'MEDIA_PROVIDER_AUTH'],
 [400,{error:{message:'TokenPlan 暂不支持 MiniMax-H3 系列模型'}},'MEDIA_PROVIDER_MODEL'],
 [429,{error:{message:'rate limit (1002)'}},'MEDIA_PROVIDER_BUSY'],
 [429,{error:{message:'usage limit exceeded (2056)'}},'MEDIA_PROVIDER_USAGE_LIMIT'],
 [200,{base_resp:{status_code:2056,status_msg:'private-secret'}},'MEDIA_PROVIDER_USAGE_LIMIT'],
 [429,{error:{message:'rate limit exceeded(task concurrency) (1045)'}},'MEDIA_PROVIDER_CONCURRENCY'],
])('将服务商拒绝分类而不泄露原文：HTTP %s',async(status,payload,code)=>{
 const warning=vi.spyOn(console,'warn').mockImplementation(()=>{});
 try {
  upstream.mockResolvedValueOnce(Response.json(payload,{status}));
  const r=await POST(request());const body=await r.json();
  expect(body.code).toBe(code);expect(JSON.stringify(body)).not.toContain('private-secret');
  expect(JSON.stringify(warning.mock.calls)).not.toContain('private-secret');
  expect(m.mark).toHaveBeenCalledWith('r','rejected');expect(upstream).toHaveBeenCalledTimes(1);
 }finally{warning.mockRestore();}
});

it('服务商 5xx 或网络中断保持未知提交状态；查询失败不说已拒绝生成',async()=>{
 upstream.mockResolvedValueOnce(new Response('private-secret',{status:503}));
 expect(await (await POST(request())).json()).toMatchObject({code:'MEDIA_PROVIDER_ERROR'});expect(m.mark).not.toHaveBeenCalled();
 upstream.mockRejectedValueOnce(Error('private-secret'));
 expect(await (await POST(request())).json()).toMatchObject({code:'MEDIA_SUBMISSION_UNKNOWN'});expect(m.mark).not.toHaveBeenCalled();
 m.owned.mockResolvedValue({id:'r',api_path:'/v2/video_generation',base_url:'https://api.minimaxi.com'});
 upstream.mockResolvedValueOnce(Response.json({error:{message:'private-secret'}},{status:404}));
 expect(await (await POST(request({method:'GET',path:'/v2/query/video_generation/remote-1'}))).json()).toMatchObject({code:'MEDIA_QUERY_FAILED'});
});
