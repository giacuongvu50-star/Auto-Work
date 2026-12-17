// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import PrivacyControls from './PrivacyControls';
afterEach(cleanup);
it('申请须密码和确认，失败保留确认但清除密码，可重试读取状态',async()=>{
 const action=vi.fn().mockRejectedValue(new Error('请求超时，请先核对申请状态'));
 Object.defineProperty(window,'gravity',{configurable:true,value:{privacy:{status:vi.fn().mockResolvedValue({request:null}),action}}});
 render(<PrivacyControls/>);await screen.findByText('当前没有待处理的注销申请。');
 const button=screen.getByRole('button',{name:'提交人工注销申请'});expect(button).toBeDisabled();
 fireEvent.change(screen.getByLabelText('当前登录密码'),{target:{value:'Password123'}});expect(button).toBeDisabled();
 fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(button);
 expect(await screen.findByRole('alert')).toHaveTextContent('请求超时');expect(screen.getByLabelText('当前登录密码')).toHaveValue('');
 expect(action).toHaveBeenCalledWith('request','Password123');
});
it('已有申请可撤回，取消导出不显示成功',async()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{privacy:{status:async()=>({request:{id:'request-id',status:'requested',updatedAt:''}}),action:async()=>({cancelled:true})}}});
 render(<PrivacyControls/>);await screen.findByRole('button',{name:'撤回注销申请'});
 fireEvent.change(screen.getByLabelText('当前登录密码'),{target:{value:'Password123'}});fireEvent.click(screen.getByRole('button',{name:'导出云端业务数据'}));
 expect(await screen.findByText('已取消导出，未写入文件。')).toBeInTheDocument();
});
