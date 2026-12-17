import { expect, it, vi } from 'vitest';
import { createDeepSeekProvider } from './deepseek';
import type { LLMRequest } from './types';

const request: LLMRequest = {tier:'flash',messages:[{role:'user',content:'测试'}]};
it('连接失败说明服务与根因，隐藏密钥，且不自动重发',async()=>{
  const fetchImpl=vi.fn().mockRejectedValue(new TypeError('fetch failed', {cause:new Error('connect ECONNREFUSED sk-test-private')}));
  const provider=createDeepSeekProvider({getApiKey:async()=> 'sk-test-private',fetchImpl});
  const error=await provider.complete(request).catch(error=>error);
  expect(error.message).toContain('无法连接 DeepSeek');expect(error.message).toContain('ECONNREFUSED');expect(error.message).not.toContain('sk-test-private');
  expect(fetchImpl).toHaveBeenCalledOnce();
});
it('用户取消保留原异常，不误报网络断开',async()=>{
  const cancelled=new DOMException('操作已取消','AbortError');
  const provider=createDeepSeekProvider({getApiKey:async()=> 'test',fetchImpl:vi.fn().mockRejectedValue(cancelled)});
  await expect(provider.complete(request)).rejects.toBe(cancelled);
});
it('已取消的信号即使返回其他错误也保留原异常',async()=>{
  const controller=new AbortController();controller.abort();const error=new Error('stopped');
  const provider=createDeepSeekProvider({getApiKey:async()=> 'test',fetchImpl:vi.fn().mockRejectedValue(error)});
  await expect(provider.complete({...request,signal:controller.signal})).rejects.toBe(error);
});
it('HTTP 鉴权失败不被误报为连接失败',async()=>{
  const provider=createDeepSeekProvider({getApiKey:async()=> 'test',fetchImpl:vi.fn().mockResolvedValue(new Response('{}',{status:401}))});
  await expect(provider.complete(request)).rejects.toThrow('DeepSeek API Key 无效(401)');
});
