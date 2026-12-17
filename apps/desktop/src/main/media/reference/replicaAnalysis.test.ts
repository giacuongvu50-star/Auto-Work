import {afterEach,beforeEach,it,expect,vi} from 'vitest';
const state=vi.hoisted(()=>({token:'session-token',base:'https://gravity.test',size:5}));
vi.mock('node:fs',()=>({statSync:()=>({size:state.size}),readFileSync:()=>Buffer.from('video')}));
vi.mock('../../apiClient',()=>({apiBaseUrl:()=>state.base,getApiToken:()=>state.token}));
vi.mock('../../apiTransport',()=>({validateApiBaseUrl:(s:string)=>s}));
vi.mock('../../sessionWork',()=>({assertSessionWork:vi.fn()}));
import {requestVideoAnalysis,videoAnalysisAvailability,analyzeReplicaVideo} from './replicaAnalysis';
import {DEFAULT_REPLICA_OPTIONS} from '@gravity/core';
beforeEach(()=>{state.token='session-token';state.base='https://gravity.test';state.size=5;});
afterEach(()=>vi.unstubAllGlobals());
it('只向 Gravity 服务发送登录令牌与视频，不需要或发送百炼密钥',async()=>{
 const fetch=vi.fn().mockResolvedValue(Response.json({result:'{}',model:'qwen3.8-omni-flash'}));vi.stubGlobal('fetch',fetch);
 expect((await requestVideoAnalysis(['ref.mp4'],{operation:'analyze'})).result).toBe('{}');
 const [url,req]=fetch.mock.calls[0]!;expect(url).toBe('https://gravity.test/api/v1/proxy/video-analysis');expect(req.headers.Authorization).toBe('Bearer session-token');expect(req.redirect).toBe('error');expect(JSON.parse(req.body).videos).toEqual(['data:video/mp4;base64,'+Buffer.from('video').toString('base64')]);
});
it('未登录不请求服务，缺少平台服务不引导用户配置密钥',async()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);state.token='';await expect(requestVideoAnalysis(['x'],{})).rejects.toThrow('登录');expect((await videoAnalysisAvailability()).available).toBe(false);expect(fetch).not.toHaveBeenCalled();
 state.token='token';fetch.mockResolvedValue(Response.json({available:false}));expect(await videoAnalysisAvailability()).toEqual({available:false,message:'音视频分析服务暂不可用，请稍后再试。'});
});
it.each([401,402,429,500])('错误 %s 不泄露服务响应或回退直连',async status=>{
 const fetch=vi.fn().mockResolvedValue(new Response('upstream-secret',{status}));vi.stubGlobal('fetch',fetch);await expect(requestVideoAnalysis(['x'],{})).rejects.not.toThrow('upstream-secret');expect(fetch).toHaveBeenCalledTimes(1);
});
it('超大视频、服务中断和登录切换不返回成功结果',async()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);state.size=7_500_000;await expect(requestVideoAnalysis(['x'],{})).rejects.toThrow('过大');expect(fetch).not.toHaveBeenCalled();state.size=5;
 fetch.mockRejectedValueOnce(Error('secret'));await expect(requestVideoAnalysis(['x'],{})).rejects.not.toThrow('secret');
 fetch.mockImplementationOnce(async()=>{state.token='new';return Response.json({result:'{}',model:'qwen3.8-omni-flash'});});await expect(requestVideoAnalysis(['x'],{})).rejects.toThrow('登录状态');
});
it('无音轨视频返回对白时仍拒绝保存，平台代理不绕过结果验证',async()=>{
 const observed={picture:'杯子',action:'',camera:'',speech:'虚构对白',sound:'',uncertainty:''},target={picture:'杯子',action:'',camera:'',dialogue:'',sound:'',subtitle:''};
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json({model:'qwen3.8-omni-flash',result:JSON.stringify({summary:'杯子',continuity:'',shots:[{id:'s',start:0,end:3,title:'杯子',observed,target}]})})));
 await expect(analyzeReplicaVideo({path:'clip',duration:3,hasAudio:false,options:DEFAULT_REPLICA_OPTIONS,topic:'test',intent:''})).rejects.toThrow('无音轨');
});
