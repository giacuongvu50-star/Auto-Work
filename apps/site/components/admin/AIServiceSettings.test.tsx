// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import AIServiceSettings from './AIServiceSettings';
import {AI_SERVICES,type AIServiceSummary} from '@/lib/ai/serviceCatalog';
const service:AIServiceSummary={id:'deepseek',enabled:false,configured:false,baseUrl:'https://api.deepseek.com',source:'none',revision:0,updatedAt:null,unreadable:false};
const saved={status:'saved',service:{...service,enabled:true,configured:true,source:'admin',revision:1}};
beforeEach(()=>{sessionStorage.clear();localStorage.clear();HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
function setup(action=vi.fn()){
 render(<AIServiceSettings services={[service]} storageReady action={action}/>);
 const input=screen.getByLabelText(/^API Key/) as HTMLInputElement;
 fireEvent.change(input,{target:{value:'secret-for-test'}});
 fireEvent.click(screen.getByLabelText('启用此服务'));
 return {action,input,submit:()=>fireEvent.submit(screen.getByRole('form',{name:'DeepSeek 服务配置'}))};
}
it('renders the shared current model label and lets administrators edit before verification',()=>{
 setup();expect(screen.getByText(AI_SERVICES.deepseek.models)).toBeTruthy();expect(AI_SERVICES.deepseek.models).toBe('DeepSeek V4.1 Flash 1017');expect(screen.queryByRole('dialog')).toBeNull();
});
it('preserves the same save through failed verification and resumes exactly once after success',async()=>{
 const action=vi.fn().mockResolvedValueOnce({status:'reauth'}).mockResolvedValueOnce(saved);
 const fetch=vi.fn().mockResolvedValueOnce(Response.json({error:'invalid_credentials'},{status:400})).mockResolvedValueOnce(Response.json({ok:true}));vi.stubGlobal('fetch',fetch);
 const {input,submit}=setup(action);submit();
 const dialog=await screen.findByRole('dialog');expect(input.value).toBe('secret-for-test');
 const credentials=within(dialog);fireEvent.change(credentials.getByLabelText('管理员账号'),{target:{value:'admin'}});fireEvent.change(credentials.getByLabelText('密码'),{target:{value:'wrong'}});
 fireEvent.submit(credentials.getByRole('button',{name:'验证并保存'}).closest('form')!);
 await screen.findByText('账号、密码或验证码不正确，请核对后重试。');expect(action).toHaveBeenCalledTimes(1);expect(input.value).toBe('secret-for-test');
 fireEvent.change(credentials.getByLabelText('密码'),{target:{value:'correct'}});fireEvent.submit(credentials.getByRole('button',{name:'验证并保存'}).closest('form')!);
 await screen.findByText('配置已保存，后续请求立即生效。');expect(action).toHaveBeenCalledTimes(2);expect(action.mock.calls[1][0]).toBe(action.mock.calls[0][0]);expect(action.mock.calls[1][0].get('apiKey')).toBe('secret-for-test');expect(input.value).toBe('');expect(screen.queryByRole('dialog')).toBeNull();expect(sessionStorage.length).toBe(0);expect(localStorage.length).toBe(0);
 submit();await waitFor(()=>expect(action).toHaveBeenCalledTimes(3));expect(action.mock.calls[2][0].get('revision')).toBe('1');
});
it('cancelling verification leaves input untouched and never saves automatically',async()=>{
 const {action,input,submit}=setup(vi.fn().mockResolvedValue({status:'reauth'}));submit();
 fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'取消'}));
 expect(screen.queryByRole('dialog')).toBeNull();expect(input.value).toBe('secret-for-test');expect(action).toHaveBeenCalledTimes(1);expect(screen.getByText('尚未保存，填写的内容已保留。')).toBeTruthy();
});
it('expired login is renewed in place, while save conflicts preserve input',async()=>{
 const fetch=vi.fn().mockResolvedValue(Response.json({ok:true}));vi.stubGlobal('fetch',fetch);
 const {action,input,submit}=setup(vi.fn().mockResolvedValueOnce({status:'signed_out'}).mockResolvedValueOnce({status:'error',message:'配置已更新'}));submit();
 const dialog=await screen.findByRole('dialog');expect(within(dialog).getByText('登录后继续保存')).toBeTruthy();
 fireEvent.submit(within(dialog).getByRole('button',{name:'验证并保存'}).closest('form')!);
 await screen.findByText('配置未保存。配置已更新');expect(fetch.mock.calls[0][0]).toBe('/api/admin/login');expect(action).toHaveBeenCalledTimes(2);expect(input.value).toBe('secret-for-test');
});
it('blocks duplicate saves and keeps input when a request fails',async()=>{
 let reject!:(error:Error)=>void;const action=vi.fn(()=>new Promise<never>((_,r)=>{reject=r;}));const {input,submit}=setup(action);submit();submit();expect(action).toHaveBeenCalledTimes(1);
 reject(Error('offline'));await screen.findByText(/未能确认保存结果/);expect(input.value).toBe('secret-for-test');
});
it('lets administrators test connectivity before saving without clearing the typed API key',async()=>{
 const testAction=vi.fn().mockResolvedValueOnce({status:'ok',message:'连接成功，密钥与接口地址均有效（只读探测，未产生费用）。'});
 render(<AIServiceSettings services={[service]} storageReady action={vi.fn()} testAction={testAction}/>);
 const input=screen.getByLabelText(/^API Key/) as HTMLInputElement;
 fireEvent.change(input,{target:{value:'unsaved-key-123'}});
 fireEvent.click(screen.getByRole('button',{name:'测试连接'}));
 await screen.findByText(/连接成功/);
 expect(testAction).toHaveBeenCalledTimes(1);
 expect(testAction.mock.calls[0][0].get('apiKey')).toBe('unsaved-key-123');
 expect(input.value).toBe('unsaved-key-123');
});
