import {expect,it,vi} from 'vitest';
import {createProxyProvider,ProxyUnavailableError} from './proxy';
it('long structured calls can wait beyond the chat idle window, with a bounded deadline',async()=>{
 vi.useFakeTimers();
 try {
  let settled=false;
  const provider=createProxyProvider({getApiKey:async()=>null,getApiBaseUrl:()=> 'https://example.test',getSessionToken:()=> 'test',idleTimeoutMs:999_000,
   fetchImpl:((_url:unknown,init:RequestInit)=>new Promise((_resolve,reject)=>init.signal!.addEventListener('abort',()=>reject(init.signal!.reason)))) as typeof fetch});
  const result=provider.complete({tier:'pro',messages:[{role:'user',content:'structured script'}]}).catch(e=>{settled=true;return e;});
  await vi.advanceTimersByTimeAsync(60_000);expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(120_000);expect(await result).toBeInstanceOf(ProxyUnavailableError);
 }finally{vi.useRealTimers();}
});
