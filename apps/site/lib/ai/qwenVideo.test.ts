import {afterEach,it,expect,vi} from 'vitest';
import {checkAnalysisBaseUrl,requestVideoAnalysis} from './qwenVideo';
const endpoint='https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';
const invoke=()=>requestVideoAnalysis('secret','qwen3.8-omni-flash',['data:video/mp4;base64,AAAA'],'prompt','system',endpoint,new AbortController().signal,()=>{},()=>{},()=>{});
afterEach(()=>vi.unstubAllGlobals());
it('流式中文跨字节分片，思考内容不进入结果',async()=>{
 const data=new TextEncoder().encode('data: {"choices":[{"delta":{"reasoning_content":"private"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"中文"},"finish_reason":"stop"}]}\r\n\r\ndata: [DONE]\n\n');
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(new ReadableStream({start(c){for(let i=0;i<data.length;i+=3)c.enqueue(data.slice(i,i+3));c.close();}}))));expect(await invoke()).toBe('中文');
});
it('截断、流内报错和格式错误均不返回成功',async()=>{
 for(const value of ['data: {"choices":[{"finish_reason":"length"}]}\n\n','data: {"error":"secret"}\n\n','data: secret\n\n','data: [DONE]\n\n']){vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(value)));await expect(invoke()).rejects.not.toThrow('secret');}
});
it('平台端也拒绝非官方地址或携带凭据的 URL',()=>{
 for(const url of ['http://dashscope.aliyuncs.com/compatible-mode/v1','https://evil.test/compatible-mode/v1',endpoint+'?x=1',endpoint.replace('workspace.','user:secret@workspace.')])expect(()=>checkAnalysisBaseUrl(url)).toThrow();
});

it('accepts the documented Qwen endpoint but rejects lookalikes, userinfo and extra paths',()=>{
 const base='https://maas.qianwenaiapi.com/compatible-mode/v1';
 expect(checkAnalysisBaseUrl(base+'/')).toBe(base);
 for(const url of ['https://maas.qianwenaiapi.com.evil.test/compatible-mode/v1','https://evil.maas.qianwenaiapi.com/compatible-mode/v1','https://maas.qianwenaiapi.com@evil.test/compatible-mode/v1',base+'/chat/completions',base+'?key=private',base.replace('https:','http:')])expect(()=>checkAnalysisBaseUrl(url)).toThrow();
});
it('成片快审关闭额外思考并限制输出，参考观察仍保留原配置',async()=>{
 const fetcher=vi.fn().mockImplementation(()=>Promise.resolve(new Response('data: {"choices":[{"delta":{"content":"{}"},"finish_reason":"stop"}]}\n\n')));vi.stubGlobal('fetch',fetcher);
 await requestVideoAnalysis('secret','qwen3.8-omni-flash',[],'prompt','system',endpoint,new AbortController().signal,()=>{},()=>{},()=>{},{reasoningEffort:'none',maxTokens:4096});
 expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({reasoning_effort:'none',max_tokens:4096});
 await invoke();expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({reasoning_effort:'medium',max_tokens:32768});
});
