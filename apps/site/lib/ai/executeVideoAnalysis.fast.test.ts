import {afterEach,it,expect,vi} from 'vitest';
const m=vi.hoisted(()=>({request:vi.fn(),settle:vi.fn(),mode:'production-review'}));
vi.mock('./serviceConfig',()=>({resolveAIService:async()=>({key:'test',baseUrl:'https://maas.qianwenaiapi.com/compatible-mode/v1'})}));
vi.mock('@/lib/api/sharedRateLimit',()=>({sharedRateLimitGate:async()=>null}));
vi.mock('@/lib/billing/quota',()=>({consumeQuota:async()=>({reservationId:'r',periodStart:'p'}),settleQuota:m.settle,recordUsage:vi.fn(),QuotaExceededError:class extends Error{}}));
vi.mock('@/lib/opsEvents',()=>({recordOpsEvent:vi.fn()}));
vi.mock('./qwenVideo',()=>({DEFAULT_VIDEO_ANALYSIS_MODEL:'qwen3.8-omni-flash',requestVideoAnalysis:m.request}));
vi.mock('./replicaVideoInput',()=>({MAX_VIDEO_REQUEST_BYTES:10000,parseVideoAnalysisRequest:()=>({mode:m.mode,videos:['video'],prompt:'brief',system:'review'})}));
import {executeVideoAnalysis} from './executeVideoAnalysis';
afterEach(()=>{vi.useRealTimers();vi.clearAllMocks();m.mode='production-review';});
it('60秒结束挂起的快审，未成功不会返回通过，也不自动重试',async()=>{
 vi.useFakeTimers();m.request.mockImplementation((...args)=>new Promise((_,reject)=>args[6].addEventListener('abort',()=>reject(Error('timeout')))));
 const pending=executeVideoAnalysis(new Request('https://test',{method:'POST',body:'{}'}),'u');
 await vi.advanceTimersByTimeAsync(60001);
 expect((await pending).status).toBe(504);expect(m.request).toHaveBeenCalledTimes(1);
 expect(m.request.mock.calls[0][10]).toEqual({reasoningEffort:'none',maxTokens:4096});expect(m.settle).toHaveBeenCalledTimes(1);
});

it('参考分析关闭思考，保留较大观察输出，并在90秒超时后结算',async()=>{
 vi.useFakeTimers();m.mode='production-analyze';
 m.request.mockImplementation((...args)=>new Promise((_,reject)=>args[6].addEventListener('abort',()=>reject(Error('timeout')))));
 const pending=executeVideoAnalysis(new Request('https://test',{method:'POST',body:'{}'}),'u');
 await vi.advanceTimersByTimeAsync(60001);expect(m.settle).not.toHaveBeenCalled();
 await vi.advanceTimersByTimeAsync(30000);
 expect((await pending).status).toBe(504);expect(m.request).toHaveBeenCalledTimes(1);
 expect(m.request.mock.calls[0][10]).toEqual({reasoningEffort:'none',maxTokens:16384});expect(m.settle).toHaveBeenCalledTimes(1);
});
it('普通视频分析保留原有默认模式',async()=>{
 m.mode='analyze';m.request.mockResolvedValue('result');
 expect((await executeVideoAnalysis(new Request('https://test',{method:'POST',body:'{}'}),'u')).status).toBe(200);
 expect(m.request.mock.calls[0][10]).toEqual({});
});
