import {beforeEach,afterEach,it,expect,vi} from 'vitest';
const m=vi.hoisted(()=>({token:'session',base:'https://gravity.test',key:'local-secret'}));
vi.mock('../../apiClient',()=>({apiBaseUrl:()=>m.base,getApiToken:()=>m.token}));vi.mock('../../apiTransport',()=>({validateApiBaseUrl:(v:string)=>v}));vi.mock('../../sessionWork',()=>({assertSessionWork:()=>{}}));vi.mock('../../secrets',()=>({getMiniMaxKey:()=>m.key}));
import {minimaxFetch,PLATFORM_MINIMAX} from './minimaxTransport';import {getMiniMaxAccess} from './minimaxAccess';
let fetcher:ReturnType<typeof vi.fn>;
beforeEach(()=>{m.token='session';m.base='https://gravity.test';fetcher=vi.fn().mockResolvedValue(Response.json({task_id:'1'}));vi.stubGlobal('fetch',fetcher);});afterEach(()=>vi.unstubAllGlobals());
it('signed-in users use platform; vendor key or routing marker is never sent in platform headers/body',async()=>{
 expect(getMiniMaxAccess()).toBe(PLATFORM_MINIMAX);await minimaxFetch(PLATFORM_MINIMAX,'https://api.minimaxi.com/v2/video_generation',{method:'POST',headers:{Authorization:'Bearer '+PLATFORM_MINIMAX},body:'{"model":"MiniMax-H3"}'});const [url,init]=fetcher.mock.calls[0];expect(url).toBe('https://gravity.test/api/v1/proxy/minimax');expect(init.headers.Authorization).toBe('Bearer session');expect(init.body).not.toMatch(/local-secret|gravity-platform-minimax/);
});
it('does not retry or fall back on platform failure; validates destination and session',async()=>{
 fetcher.mockResolvedValueOnce(new Response('private-secret',{status:502}));await expect(minimaxFetch(PLATFORM_MINIMAX,'https://api.minimaxi.com/v2/video_generation',{method:'POST'})).rejects.toThrow('媒体服务');expect(fetcher).toHaveBeenCalledTimes(1);await expect(minimaxFetch(PLATFORM_MINIMAX,'https://evil.test')).rejects.toThrow('不支持');m.token='';await expect(minimaxFetch(PLATFORM_MINIMAX,'https://api.minimaxi.com')).rejects.toThrow('登录');expect(getMiniMaxAccess()).toBe('local-secret');
});
it('keeps direct offline BYOK adapter behavior',async()=>{await minimaxFetch('key','https://api.minimaxi.com/v1/image_generation',{headers:{Authorization:'Bearer key'}});expect(fetcher.mock.calls[0][0]).toContain('api.minimaxi.com');});
it('平台未配置先只读提示，不提交生成或回退本机 Key；保存后下一次检查生效',async()=>{
 const {checkPlatformMediaService}=await import('./minimaxTransport');
 fetcher.mockResolvedValueOnce(Response.json({available:false,code:'MEDIA_SERVICE_NOT_READY'}));
 await expect(checkPlatformMediaService(PLATFORM_MINIMAX)).rejects.toThrow('未配置或启用');expect(fetcher).toHaveBeenCalledTimes(1);expect(fetcher.mock.calls[0][1].method).toBe('GET');
 fetcher.mockResolvedValueOnce(Response.json({available:true}));await expect(checkPlatformMediaService(PLATFORM_MINIMAX)).resolves.toBeUndefined();expect(getMiniMaxAccess()).toBe(PLATFORM_MINIMAX);
});
it('只认固定配置错误码，不展示原始服务错误或密钥',async()=>{
 fetcher.mockResolvedValueOnce(Response.json({code:'MEDIA_SERVICE_CONFIG_ERROR',error:'private-secret'},{status:503}));
 await expect(minimaxFetch(PLATFORM_MINIMAX,'https://api.minimaxi.com/v2/video_generation',{method:'POST'})).rejects.toThrow('配置暂时无法读取');
 fetcher.mockResolvedValueOnce(Response.json({code:'untrusted',error:'private-secret'},{status:503}));
 await expect(minimaxFetch(PLATFORM_MINIMAX,'https://api.minimaxi.com/v2/video_generation',{method:'POST'})).rejects.not.toThrow('private-secret');
});
it('服务商余额不足与 App 每日额度区分；不自动重提',async()=>{
 fetcher.mockResolvedValueOnce(Response.json({code:'MEDIA_PROVIDER_BALANCE',error:'private-secret'},{status:502}));
 await expect(minimaxFetch(PLATFORM_MINIMAX,'https://api.minimaxi.com/v2/video_generation',{method:'POST'})).rejects.toThrow('App 的每日剩余次数不代表服务商余额');
 expect(fetcher).toHaveBeenCalledTimes(1);
 fetcher.mockResolvedValueOnce(Response.json({code:'MEDIA_PROVIDER_CONTENT',error:'private-secret'},{status:502}));
 await expect(minimaxFetch(PLATFORM_MINIMAX,'https://api.minimaxi.com/v2/video_generation',{method:'POST'})).rejects.toThrow('内容检查');
});
it('用量窗口耗尽不能误导用户等待已有任务结束，不自动重试',async()=>{
 fetcher.mockResolvedValueOnce(Response.json({code:'MEDIA_PROVIDER_USAGE_LIMIT',error:'private-secret'},{status:502}));
 await expect(minimaxFetch(PLATFORM_MINIMAX,'https://api.minimaxi.com/v2/video_generation',{method:'POST'})).rejects.toThrow('当前用量窗口已达上限（2056）');
 expect(fetcher).toHaveBeenCalledTimes(1);
});
it('Wan 预检展示当前服务原因，恢复后仍只查询平台状态',async()=>{
 const {checkPlatformMediaService}=await import('./minimaxTransport');
 fetcher.mockResolvedValueOnce(Response.json({available:false,reason:'千问官方服务未返回有效模型列表，请检查连接后重新检测。'}));
 await expect(checkPlatformMediaService(PLATFORM_MINIMAX,'wan3.0-video')).rejects.toThrow('千问官方服务未返回有效模型列表');
 fetcher.mockResolvedValueOnce(Response.json({available:false}));
 await expect(checkPlatformMediaService(PLATFORM_MINIMAX,'wan3.0-video')).rejects.toThrow('Wan 服务尚未就绪');
 fetcher.mockResolvedValueOnce(Response.json({available:true}));
 await expect(checkPlatformMediaService(PLATFORM_MINIMAX,'wan3.0-video')).resolves.toBeUndefined();
 expect(fetcher).toHaveBeenCalledTimes(3);
 for(const [url,init] of fetcher.mock.calls){
  expect(url).toBe('https://gravity.test/api/v1/proxy/wan');
  expect(init.method).toBe('GET');expect(init.body).toBeUndefined();
  expect(init.headers.Authorization).toBe('Bearer session');
 }
});
