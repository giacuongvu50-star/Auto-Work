import {beforeEach,it,expect,vi} from 'vitest';
const m=vi.hoisted(()=>({auth:vi.fn(),save:vi.fn(),audit:vi.fn()}));
vi.mock('next/headers',()=>({cookies:async()=>({get:()=>({value:'test-cookie'})})}));
vi.mock('./consoleSessions',()=>({getConsoleSession:m.auth}));
vi.mock('./audit',()=>({consoleActor:()=> 'admin',audited:m.audit}));
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}));
vi.mock('next/navigation',()=>({redirect:(url:string)=>{throw Error('redirect:'+url);}}));
vi.mock('@/lib/ai/serviceConfig',()=>({saveAIService:m.save,AIConfigError:class extends Error{code:string;constructor(code:string){super(code);this.code=code;}}}));
import {AIConfigError} from '@/lib/ai/serviceConfig';
import {saveAIServiceAction} from './aiActions';
import {revalidatePath} from 'next/cache';
const form=()=>{const f=new FormData();for(const [key,value]of Object.entries({service:'qwen',apiKey:'private-secret',baseUrl:'https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',revision:'0',enabled:'on'}))f.set(key,value);return f;};
beforeEach(()=>{vi.resetAllMocks();m.auth.mockResolvedValue({recent:true});m.save.mockResolvedValue({ok:true,service:{id:'qwen',revision:1}});m.audit.mockImplementation((_a,_b,_c,fn)=>fn());});
it('returns inline verification without writing when recent authentication expired',async()=>{
 m.auth.mockResolvedValueOnce({recent:false});expect(await saveAIServiceAction(form())).toEqual({status:'reauth'});expect(m.save).not.toHaveBeenCalled();
 m.auth.mockResolvedValueOnce(null);expect(await saveAIServiceAction(form())).toEqual({status:'signed_out'});expect(m.save).not.toHaveBeenCalled();
});
it('fresh authentication allows saving, and raw failures never echo credentials',async()=>{
 expect(await saveAIServiceAction(form())).toEqual({status:'saved',service:{id:'qwen',revision:1}});
 expect(revalidatePath).toHaveBeenCalledWith('/admin/production/services');
 expect(m.audit.mock.calls[0].slice(0,3)).toEqual(['admin','ai.service','qwen']);
 m.save.mockRejectedValueOnce(Error('private-secret'));const result=await saveAIServiceAction(form());expect(result.status).toBe('error');expect(JSON.stringify(result)).not.toContain('private-secret');
});
it('authentication service failures fail closed without navigating away from input',async()=>{
 m.auth.mockRejectedValueOnce(Error('database unavailable'));expect((await saveAIServiceAction(form())).status).toBe('error');expect(m.save).not.toHaveBeenCalled();
});

it('distinguishes endpoint rejection from malformed keys without echoing input',async()=>{
 m.save.mockRejectedValueOnce(new AIConfigError('base_url'));
 const address=await saveAIServiceAction(form());expect(address).toMatchObject({status:'error',message:expect.stringContaining('接口地址未通过校验')});
 m.save.mockRejectedValueOnce(new AIConfigError('key_format'));
 const key=await saveAIServiceAction(form());expect(key).toMatchObject({status:'error',message:expect.stringContaining('空格、换行')});
 expect(JSON.stringify([address,key])).not.toContain('private-secret');
});
