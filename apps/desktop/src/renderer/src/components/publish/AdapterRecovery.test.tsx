// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { PublishJob } from '@gravity/core';
import AdapterRecovery from './AdapterRecovery';
afterEach(cleanup);
const job={id:'j'} as PublishJob;
function setup() {
 const recover=vi.fn().mockResolvedValue({ok:true}),done=vi.fn();
 Object.assign(window,{gravity:{publish:{recoverAdapter:recover}}});
 render(<AdapterRecovery job={job} onDone={done}/>);
 fireEvent.click(screen.getByRole('button',{name:'核对发布结果'}));
 return {recover,done};
}
it('不提供登录重试捷径，未核对前不能重新排队',async()=>{
 const {recover}=setup();
 expect(screen.queryByRole('button',{name:'已登录,重新排队'})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('radio',{name:'确认未发布，重新排队'}));
 const button=screen.getByRole('button',{name:'确认未发布，重新排队'});
 expect(button).toBeDisabled();fireEvent.click(button);expect(recover).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(button);
 await waitFor(()=>expect(recover).toHaveBeenCalledWith('j',{outcome:'not_published',confirmed:true}));
});
it('补录失败保留链接和错误提示，重试只补录而不发布',async()=>{
 const {recover,done}=setup();recover.mockRejectedValueOnce(Error('网络不可达，请重试'));
 fireEvent.change(screen.getByLabelText('作品链接'),{target:{value:'https://www.xiaohongshu.com/explore/675000000000000000000001'}});
 fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button',{name:'保存发布记录'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('网络不可达');
 expect(screen.getByLabelText('作品链接')).toHaveValue('https://www.xiaohongshu.com/explore/675000000000000000000001');
 fireEvent.click(screen.getByRole('button',{name:'保存发布记录'}));await waitFor(()=>expect(done).toHaveBeenCalledOnce());
 expect(recover.mock.calls.every(([,v])=>v.outcome==='published')).toBe(true);
});
it('变更核对结果后必须重新确认',()=>{
 setup();fireEvent.click(screen.getByRole('checkbox'));
 fireEvent.click(screen.getByRole('radio',{name:'确认未发布，重新排队'}));
 expect(screen.getByRole('checkbox')).not.toBeChecked();
});
