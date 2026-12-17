// @vitest-environment jsdom
import {afterEach,expect,it} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import AdminLoginForm from './AdminLoginForm';
afterEach(cleanup);
it('does not ask for an authenticator code when the server has not enabled it',()=>{
 render(<AdminLoginForm error={false} otpRequired={false}/>);
 expect(screen.queryByLabelText('动态验证码')).toBeNull();
 expect((screen.getByLabelText('管理员账号') as HTMLInputElement).required).toBe(true);
 expect((screen.getByLabelText('密码') as HTMLInputElement).required).toBe(true);
});
it('requires the six-digit second factor when enabled, including reauthentication',()=>{
 render(<AdminLoginForm error={false} otpRequired reauth/>);
 const otp=screen.getByLabelText('动态验证码') as HTMLInputElement;
 expect(otp.required).toBe(true);expect(otp.pattern).toBe('[0-9]{6}');
 expect(screen.getByRole('button',{name:'验证并继续'})).toBeTruthy();
});
