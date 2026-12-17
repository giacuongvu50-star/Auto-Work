// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
const route=vi.hoisted(()=>({pathname:'/admin/ai',search:new URLSearchParams('_verified=1')}));
vi.mock('next/navigation',()=>({usePathname:()=>route.pathname,useSearchParams:()=>route.search}));
import AdminWorkspace from './AdminWorkspace';
beforeEach(()=>{sessionStorage.clear();route.pathname='/admin/ai';route.search=new URLSearchParams('_verified=1');});
afterEach(cleanup);
it('a retained return URL cannot claim expired authentication is verified',()=>{
 const view=render(<AdminWorkspace scope="test" recent><p>配置表单</p></AdminWorkspace>);
 expect(screen.getByText('身份已验证，可以填写服务配置。')).toBeTruthy();
 view.rerender(<AdminWorkspace scope="test" recent={false}><p>身份验证已过期</p></AdminWorkspace>);
 expect(screen.queryByText(/身份已验证/)).toBeNull();
 expect(screen.getByText('身份验证已过期')).toBeTruthy();
});
it.each(['/admin/ai','/admin/production/services'])('entering settings at %s after verification does not ask to resubmit a nonexistent operation',(pathname)=>{
 route.pathname=pathname;
 render(<AdminWorkspace scope="test" recent><p>配置表单</p></AdminWorkspace>);
 expect(screen.getByText('身份已验证，可以填写服务配置。')).toBeTruthy();
 expect(screen.queryByText(/再次提交/)).toBeNull();
});
it('other admin operations still tell the admin that verification did not submit changes',()=>{
 route.pathname='/admin/plans';
 render(<AdminWorkspace scope="test" recent><p>套餐</p></AdminWorkspace>);
 expect(screen.getByText('身份已验证，本次操作尚未执行，请核对后再次提交。')).toBeTruthy();
});
