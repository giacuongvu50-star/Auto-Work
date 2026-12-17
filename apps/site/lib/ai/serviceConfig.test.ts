import {beforeEach,afterEach,it,expect,vi} from 'vitest';
const m=vi.hoisted(()=>({query:vi.fn(),rows:[] as any[]}));
vi.mock('@/lib/db/client',()=>({getPool:()=>({query:m.query})}));
import {saveAIService,resolveAIService,listAIServiceSummaries,sealAIKey,openAIKey,validateAIBase,aiConfigStorageReady} from './serviceConfig';
const input=()=>({id:'qwen',key:'new-secret',baseUrl:'https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',enabled:true,revision:0});
beforeEach(()=>{vi.clearAllMocks();m.rows=[];vi.stubEnv('GRAVITY_AI_CONFIG_KEY','a'.repeat(64));vi.stubEnv('DASHSCOPE_API_KEY','env-secret');vi.stubEnv('DASHSCOPE_BASE_URL',input().baseUrl);
 m.query.mockImplementation(async(sql:string,args?:any[])=>{if(sql.startsWith('SELECT'))return {rows:args?m.rows.filter(r=>r.id===args[0]):m.rows};const [id,enabled,base_url,key_encrypted]=args!;m.rows=[{id,enabled,base_url,key_encrypted,revision:(m.rows[0]?.revision??0)+1,updated_at:new Date()}];return {rowCount:1,rows:[{id}]};});});
afterEach(()=>vi.unstubAllEnvs());
it('encrypts with randomized authenticated ciphertext bound to provider and never returns secrets in summaries',async()=>{
 const a=sealAIKey('qwen','secret'),b=sealAIKey('qwen','secret');expect(a).not.toBe(b);expect(a).not.toContain('secret');expect(openAIKey('qwen',a)).toBe('secret');expect(()=>openAIKey('deepseek',a)).toThrow();expect(()=>openAIKey('qwen',a.slice(0,-3)+'aaa')).toThrow();
 await saveAIService(input());const summaries=await listAIServiceSummaries();expect(JSON.stringify(summaries)).not.toMatch(/new-secret|env-secret|key_encrypted/);expect(summaries.find(s=>s.id==='qwen')).toMatchObject({enabled:true,configured:true,source:'admin',revision:1});expect(await resolveAIService('qwen')).toEqual({key:'new-secret',baseUrl:input().baseUrl});
});
it('blank key preserves saved credential; disabling suppresses environment fallback, with immediate reads',async()=>{
 expect((await resolveAIService('qwen'))?.key).toBe('env-secret');await saveAIService(input());await saveAIService({...input(),key:'',enabled:false,revision:1});expect(await resolveAIService('qwen')).toBeNull();await saveAIService({...input(),key:'',revision:2});expect((await resolveAIService('qwen'))?.key).toBe('new-secret');
});
it('missing master key, unreadable encryption and stale edits fail closed without dropping records',async()=>{
 await saveAIService(input());vi.stubEnv('GRAVITY_AI_CONFIG_KEY','');expect(aiConfigStorageReady()).toBe(false);await expect(resolveAIService('qwen')).rejects.toThrow('storage');expect((await listAIServiceSummaries()).find(s=>s.id==='qwen')?.unreadable).toBe(true);
 vi.stubEnv('GRAVITY_AI_CONFIG_KEY','a'.repeat(64));await expect(saveAIService(input())).rejects.toThrow('conflict');m.query.mockResolvedValueOnce({rows:m.rows}).mockResolvedValueOnce({rowCount:0});await expect(saveAIService({...input(),revision:1})).rejects.toThrow('conflict');
});
it('validates official HTTPS destinations and missing credentials before writes',async()=>{
 for(const url of ['http://api.deepseek.com','https://api.deepseek.com.evil.test','https://secret@api.deepseek.com','https://api.deepseek.com/v1/other','https://127.0.0.1','https://api.deepseek.com?secret=x'])expect(()=>validateAIBase('deepseek',url)).toThrow();
 expect(validateAIBase('minimax','https://api.minimax.io/')).toBe('https://api.minimax.io');await expect(saveAIService({...input(),id:'deepseek',key:'',baseUrl:'https://api.deepseek.com'})).rejects.toThrow('missing_key');await expect(saveAIService({...input(),key:'bad\nkey'})).rejects.toThrow('key_format');
});

it('saves and resolves the current Qwen platform endpoint without changing the credential destination',async()=>{
 const baseUrl='https://maas.qianwenaiapi.com/compatible-mode/v1';
 await saveAIService({...input(),baseUrl});
 expect(await resolveAIService('qwen')).toEqual({baseUrl,key:'new-secret'});
 expect((await listAIServiceSummaries()).find(s=>s.id==='qwen')).toMatchObject({enabled:true,configured:true,baseUrl});
});
it('reports address failures separately from credential format and never writes rejected input',async()=>{
 await expect(saveAIService({...input(),baseUrl:'https://maas.qianwenaiapi.com.evil.test/compatible-mode/v1'})).rejects.toThrow('base_url');
 expect(m.query).not.toHaveBeenCalled();
});

it('isolates UniRouter credentials and rejects unofficial destinations',async()=>{
 await saveAIService({...input(),id:'unirouter',baseUrl:'https://api.uni-router.net'});
 expect(await resolveAIService('unirouter')).toEqual({key:'new-secret',baseUrl:'https://api.uni-router.net'});
 expect(()=>openAIKey('qwen',m.rows[0].key_encrypted)).toThrow();
 for(const url of ['https://api.uni-router.net.evil.test','https://www.uni-router.net','https://api.uni-router.net/v1','http://api.uni-router.net'])expect(()=>validateAIBase('unirouter',url)).toThrow();
 expect(()=>validateAIBase('qwen','https://api.uni-router.net')).toThrow();
});
