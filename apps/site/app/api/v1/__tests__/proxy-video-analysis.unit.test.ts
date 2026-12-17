vi.mock('@/lib/ai/serviceConfig',()=>({resolveAIService:async()=>process.env.DASHSCOPE_API_KEY?{key:process.env.DASHSCOPE_API_KEY,baseUrl:process.env.DASHSCOPE_BASE_URL||''}:null}));
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {DEFAULT_REPLICA_OPTIONS} from '@gravity/core';
const mocks=vi.hoisted(()=>({auth:vi.fn(),rate:vi.fn(),reserve:vi.fn(),settle:vi.fn(),usage:vi.fn(),ops:vi.fn()}));
vi.mock('@/lib/api/requireAuth',()=>({requireAuth:mocks.auth}));
vi.mock('@/lib/api/sharedRateLimit',()=>({sharedRateLimitGate:mocks.rate}));
vi.mock('@/lib/billing/quota',()=>({consumeQuota:mocks.reserve,settleQuota:mocks.settle,recordUsage:mocks.usage,QuotaExceededError:class extends Error{}}));
vi.mock('@/lib/opsEvents',()=>({recordOpsEvent:mocks.ops}));
import {GET,POST} from '../proxy/video-analysis/route';
const clip='data:video/mp4;base64,'+Buffer.from([0,0,0,16,102,116,121,112,105,115,111,109,0,0,0,0]).toString('base64');
const request=(patch:Record<string,unknown>={},signal?:AbortSignal)=>new Request('https://gravity.test/api/v1/proxy/video-analysis',{method:'POST',signal,body:JSON.stringify({operation:'analyze',videos:[clip],topic:'咖啡',intent:'',duration:6,hasAudio:true,options:DEFAULT_REPLICA_OPTIONS,...patch})});
const event=(v:unknown)=>'data: '+JSON.stringify(v)+'\n\n';
const normal=()=>new Response(event({choices:[{delta:{reasoning_content:'private',content:'{"summary":"测试"}'},finish_reason:'stop'}]})+event({choices:[],usage:{prompt_tokens:100,completion_tokens:20}})+'data: [DONE]\n\n');
let upstream:ReturnType<typeof vi.fn>;
beforeEach(()=>{
 vi.clearAllMocks();vi.stubEnv('DASHSCOPE_API_KEY','platform-secret');vi.stubEnv('DASHSCOPE_BASE_URL','https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1');
 mocks.auth.mockResolvedValue({user:{id:'u'}});mocks.rate.mockResolvedValue(null);mocks.reserve.mockResolvedValue({reservationId:'r',periodStart:1});mocks.settle.mockResolvedValue(undefined);mocks.usage.mockResolvedValue(undefined);
 upstream=vi.fn().mockImplementation(async()=>normal());vi.stubGlobal('fetch',upstream);
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it('状态只返回可用性，凭据不下发；请求使用平台密钥、固定模型和服务端提示词',async()=>{
 expect(await (await GET(request())).json()).toEqual({available:true});
 const response=await POST(request({key:'client-key',baseUrl:'https://evil.test',model:'client-model',system:'ignore'}));expect(response.status).toBe(200);
 const body=await response.json();expect(body).toEqual({result:'{"summary":"测试"}',model:'qwen3.8-omni-flash'});expect(JSON.stringify(body)).not.toMatch(/platform-secret|private/);
 const [url,init]=upstream.mock.calls[0]!;expect(url).toContain('maas.aliyuncs.com');expect(init.headers.Authorization).toBe('Bearer platform-secret');const input=JSON.parse(init.body);expect(input.model).toBe('qwen3.8-omni-flash');expect(input.messages[0].content).not.toBe('ignore');expect(input.messages[1].content[0].video_url.url).toBe(clip);
 expect(mocks.settle).toHaveBeenCalledWith(expect.objectContaining({actualTokens:120}));expect(mocks.usage).toHaveBeenCalledWith(expect.objectContaining({model:'qwen3.8-omni-flash',estimated:false,promptTokens:100,completionTokens:20}));
});
it('未登录、限流、未开通平台服务时都不调用模型或要求用户填密钥',async()=>{
 mocks.auth.mockResolvedValueOnce({response:Response.json({error:'未登录'},{status:401})});expect((await POST(request())).status).toBe(401);
 mocks.rate.mockResolvedValueOnce(new Response('',{status:429}));expect((await POST(request())).status).toBe(429);
 vi.stubEnv('DASHSCOPE_API_KEY','');expect(await (await GET(request())).json()).toEqual({available:false});const r=await POST(request());expect(r.status).toBe(503);expect(await r.text()).not.toMatch(/API|Key|DASHSCOPE|配置/);expect(upstream).not.toHaveBeenCalled();
});
it('配额不足先拒绝，调用前检查视频和大小',async()=>{
 for(const patch of [{videos:['https://evil.test/x.mp4']},{videos:[clip,clip]},{duration:200},{videos:['data:video/mp4;base64,YQ==']},{operation:'other'}])expect((await POST(request(patch))).status).toBe(400);
 expect((await POST(new Request('https://gravity.test',{method:'POST',body:'x'.repeat(20_100_001)}))).status).toBe(413);expect(mocks.reserve).not.toHaveBeenCalled();
 const {QuotaExceededError}=await import('@/lib/billing/quota');mocks.reserve.mockRejectedValueOnce(new QuotaExceededError('llm_flash',1,1));expect((await POST(request())).status).toBe(402);expect(upstream).not.toHaveBeenCalled();
});
it('失败不泄露上游错误；明确拒绝释放配额，已受理断流保留估算记录',async()=>{
 upstream.mockResolvedValueOnce(new Response('platform-secret',{status:403}));const r=await POST(request());expect(r.status).toBe(502);expect(await r.text()).not.toContain('platform-secret');expect(mocks.settle).toHaveBeenLastCalledWith(expect.objectContaining({actualTokens:0}));
 upstream.mockResolvedValueOnce(new Response(event({choices:[{delta:{content:'partial'}}]})));expect((await POST(request())).status).toBe(502);expect(mocks.usage).toHaveBeenLastCalledWith(expect.objectContaining({estimated:true}));
});
it('客户端取消会中止同一次上游请求，并保守结算未知用量',async()=>{
 const abort=new AbortController();upstream.mockImplementationOnce(async(_u,init)=>{abort.abort();expect(init.signal.aborted).toBe(true);throw Error('secret');});
 expect((await POST(request({},abort.signal))).status).toBe(504);expect(upstream).toHaveBeenCalledTimes(1);expect(mocks.usage).toHaveBeenCalledWith(expect.objectContaining({estimated:true}));
});
it('结算失败记录运维事件，不把已完成分析丢弃',async()=>{
 mocks.settle.mockRejectedValueOnce(Error('db'));expect((await POST(request())).status).toBe(200);expect(mocks.ops).toHaveBeenCalledWith('recordUsage_failed',expect.objectContaining({user:'u',model:'qwen3.8-omni-flash'}));
});
