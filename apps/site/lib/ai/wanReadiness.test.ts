import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({config:vi.fn()}));
vi.mock('./serviceConfig',()=>({resolveAIService:m.config}));
import {wanReadiness} from './wanReadiness';
let fetcher:ReturnType<typeof vi.fn>,key=0;
beforeEach(()=>{vi.clearAllMocks();vi.stubEnv('WAN_PROVIDER','unirouter');m.config.mockResolvedValue({key:'test-'+(++key),baseUrl:'https://api.uni-router.net'});fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it('valid text-only credentials do not enable a video generation button',async()=>{
 fetcher.mockResolvedValue(Response.json({data:[{id:'text-model'}]}));const result=await wanReadiness();expect(result.available).toBe(false);expect(result.reason).toContain('未提供 Wan');expect(fetcher.mock.calls[0][0]).toBe('https://api.uni-router.net/v1/models');expect(fetcher.mock.calls[0][1].body).toBeUndefined();
});
it('advertised exact Wan model enables the service without generating',async()=>{
 fetcher.mockResolvedValue(Response.json({data:[{id:'wan3.0-video'}]}));expect((await wanReadiness()).available).toBe(true);await wanReadiness();expect(fetcher).toHaveBeenCalledTimes(1);
});
it('offline or disabled service gives a recovery message, never guesses available',async()=>{
 fetcher.mockRejectedValue(Error('network'));expect(await wanReadiness()).toMatchObject({available:false});m.config.mockResolvedValue(null);expect((await wanReadiness()).reason).toContain('尚未配置');
});
it('changing credentials discards the previous readiness result',async()=>{
 fetcher.mockResolvedValueOnce(Response.json({data:[{id:'wan3.0-video'}]})).mockResolvedValueOnce(Response.json({data:[]}));expect((await wanReadiness()).available).toBe(true);m.config.mockResolvedValue({key:'replacement-'+key,baseUrl:'https://api.uni-router.net'});expect((await wanReadiness()).available).toBe(false);expect(fetcher).toHaveBeenCalledTimes(2);
});

it('official text model listing validates the connection without pretending it lists video entitlements',async()=>{
 vi.stubEnv('WAN_PROVIDER','qwen');m.config.mockResolvedValue({key:'official-'+key,baseUrl:'https://maas.qianwenaiapi.com/compatible-mode/v1'});
 fetcher.mockResolvedValue(Response.json({data:[{id:'qwen3.8-omni-flash'}]}));
 const result=await wanReadiness();expect(result.available).toBe(true);expect(result.reason).toContain('以提交结果为准');
 expect(m.config).toHaveBeenCalledWith('qwen');expect(fetcher.mock.calls[0][0]).toBe('https://maas.qianwenaiapi.com/compatible-mode/v1/models');
 expect(fetcher.mock.calls[0][1].body).toBeUndefined();
});
it('official authentication failures and invalid model responses keep generation unavailable',async()=>{
 vi.stubEnv('WAN_PROVIDER','qwen');
 for(const response of [new Response('',{status:401}),Response.json({error:'bad'}),Response.json({data:[]})]){
  m.config.mockResolvedValue({key:'official-'+(++key),baseUrl:'https://maas.qianwenaiapi.com/compatible-mode/v1'});
  fetcher.mockResolvedValue(response);expect((await wanReadiness()).available).toBe(false);
 }
});
it('invalid provider selection fails closed',async()=>{
 vi.stubEnv('WAN_PROVIDER','typo');expect((await wanReadiness()).available).toBe(false);expect(fetcher).not.toHaveBeenCalled();expect(m.config).not.toHaveBeenCalled();
});
