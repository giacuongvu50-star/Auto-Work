// @vitest-environment jsdom
import { afterEach,expect,it,vi } from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import PublishControl from './PublishControl';
import VerificationRecovery from './VerificationRecovery';
afterEach(cleanup);
it('暂停立即执行，恢复明确确认后才开放到期队列',async()=>{
 const setPaused=vi.fn(async(paused:boolean)=>({paused,message:'开关已保存'}));
 Object.defineProperty(window,'gravity',{configurable:true,value:{publish:{control:async()=>({paused:false}),setPaused}}});
 render(<PublishControl/>);await waitFor(()=>expect(screen.getByRole('button',{name:'暂停本机全部发布'})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:'暂停本机全部发布'}));await screen.findByRole('button',{name:'恢复发布…'});
 fireEvent.click(screen.getByRole('button',{name:'恢复发布…'}));expect(setPaused).toHaveBeenCalledTimes(1);
 fireEvent.click(screen.getByRole('button',{name:'确认恢复排队发布'}));await waitFor(()=>expect(setPaused).toHaveBeenLastCalledWith(false));
});
it('验证码接管必须核对原投稿后才恢复；未勾选不发送请求',async()=>{
 const resumeExtension=vi.fn(async()=>({}));Object.defineProperty(window,'gravity',{configurable:true,value:{publish:{resumeExtension}}});
 render(<VerificationRecovery job={{id:'j',payload:{extension:{phase:'needs_action',message:'需要验证码'}}} as any} onDone={()=>{}}/>);
 expect(screen.getByRole('button',{name:'确认未提交，恢复发布'})).toBeDisabled();expect(resumeExtension).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button',{name:'确认未提交，恢复发布'}));
 await waitFor(()=>expect(resumeExtension).toHaveBeenCalledWith('j',true));
});
