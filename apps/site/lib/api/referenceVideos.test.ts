import {beforeEach,afterEach,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({auth:vi.fn(),limit:vi.fn()}));
vi.mock('./requireAuth',()=>({requireAuth:mocks.auth}));
vi.mock('./sharedRateLimit',()=>({sharedRateLimitGate:mocks.limit}));
import {referenceVideosRequest} from './referenceVideos';
const req=(body:unknown)=>new Request('https://gravity.test/api/v1/references/videos/search',{method:'POST',body:JSON.stringify(body)});
beforeEach(()=>{mocks.auth.mockResolvedValue({user:{id:'user'}});mocks.limit.mockResolvedValue(null);vi.stubEnv('DOUYIN_CLIENT_KEY','');vi.stubGlobal('fetch',vi.fn());});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
it('未登录或限流时不访问平台',async()=>{
 mocks.auth.mockResolvedValueOnce({response:new Response(null,{status:401})});expect((await referenceVideosRequest(req({}),'search')).status).toBe(401);
 mocks.limit.mockResolvedValueOnce(new Response(null,{status:429}));expect((await referenceVideosRequest(req({}),'search')).status).toBe(429);expect(fetch).not.toHaveBeenCalled();
});
it('不支持的平台、非法请求与未配置官方凭据明确区分',async()=>{
 expect((await referenceVideosRequest(req({platform:'xiaohongshu',query:'报价'}),'search')).status).toBe(400);
 expect((await referenceVideosRequest(req({platform:'douyin',query:'x'.repeat(5000)}),'search')).status).toBe(413);
 const result=await referenceVideosRequest(req({platform:'douyin',query:'报价'}),'search');expect(result.status).toBe(503);expect((await result.json()).code).toBe('reference_provider_unconfigured');expect(fetch).not.toHaveBeenCalled();
});
it('内嵌播放器无需应用密钥，经鉴权只返回地址而不返回平台HTML',async()=>{
 const id='7471252140422401337';vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({err_no:0,data:{iframe_code:`<iframe src="https://open.douyin.com/player/video?vid=${id}">`}})));
 const result=await referenceVideosRequest(req({platform:'douyin',id}),'resolve');expect(result.status).toBe(200);expect(await result.json()).toEqual({embedUrl:`https://open.douyin.com/player/video?vid=${id}&autoplay=0`});expect(result.headers.get('Cache-Control')).toBe('no-store');
});
