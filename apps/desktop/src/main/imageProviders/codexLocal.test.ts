import { expect, it, vi, beforeEach } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
const state=vi.hoisted(()=>({calls:[] as {args:string[];options:any}[],login:'Logged in using ChatGPT',produce:true}));
vi.mock('node:child_process',()=>({execFile:(_file:string,args:string[],options:any,callback:any)=>{
  state.calls.push({args,options});
  if(args[0]==='login')callback(null,state.login,'');
  else {if(state.produce)writeFileSync(join(options.cwd,'output.png'),Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(200)]));callback(null,'','');}
  return {stdin:{end:vi.fn()}};
}}));
vi.mock('node:fs/promises',async(importOriginal)=>({...await importOriginal<any>(),access:vi.fn(async()=>{})}));
import { codexExecutableCandidates, codexSubscriptionEnv, codexLocalStatus, createCodexLocalImageProvider } from './codexLocal';
beforeEach(()=>{state.calls=[];state.login='Logged in using ChatGPT';state.produce=true;});
it('does not pass API credentials to the subscription process',()=>{
  expect(codexSubscriptionEnv({OPENAI_API_KEY:'secret',CODEX_API_KEY:'secret',PATH:'/bin'})).toEqual({PATH:'/bin'});
});
it('rejects an API-key login before generation',async()=>{
  state.login='Logged in using an API key';
  expect((await codexLocalStatus()).available).toBe(false);
  await expect(createCodexLocalImageProvider().generate({prompt:'test'})).rejects.toThrow('ChatGPT');
  expect(state.calls.every(c=>c.args[0]==='login')).toBe(true);
});
it('runs in an isolated workspace with subscription auth and imports the output',async()=>{
  const result=await createCodexLocalImageProvider().generate({prompt:'画一个行星',modelId:'image-01'});
  expect(result.mimeType).toBe('image/png');
  const generation=state.calls.find(c=>c.args[0]==='exec')!;
  expect(generation.args).toContain('workspace-write');
  expect(generation.args).toContain('forced_login_method="chatgpt"');
  expect(generation.args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
  expect(generation.options.cwd).toContain('gravity-codex-image-');
});
it('does not substitute a placeholder or another provider when no image is returned',async()=>{
  state.produce=false;
  await expect(createCodexLocalImageProvider().generate({prompt:'test'})).rejects.toThrow('未返回图片文件');
});

it('locates Windows native executables under Chinese paths without executing command shims',()=>{
 const paths=codexExecutableCandidates('win32','C:\\Users\\创作者',{Path:'C:\\Program Files\\nodejs',APPDATA:'C:\\Users\\创作者\\AppData\\Roaming'},'x64');
 expect(paths.some(p=>p.includes('codex-win32-x64')&&p.endsWith('codex.exe'))).toBe(true);
 expect(paths.some(p=>p.includes('standalone\\current\\bin\\codex.exe'))).toBe(true);
 expect(paths.every(p=>!p.endsWith('.cmd')&&!p.endsWith('.ps1'))).toBe(true);
 expect(codexExecutableCandidates('win32','C:\\Users\\u',{PATH:'C:\\node'},'arm64').some(p=>p.includes('aarch64-pc-windows-msvc'))).toBe(true);
});
