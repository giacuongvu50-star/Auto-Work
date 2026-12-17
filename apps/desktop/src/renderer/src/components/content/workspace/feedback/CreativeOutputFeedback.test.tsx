// @vitest-environment jsdom
import {it,expect,vi,afterEach} from 'vitest';
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import CreativeOutputFeedback from './CreativeOutputFeedback';
afterEach(cleanup);
it('反馈入口常驻，选问题后才展开目标，再显示补充内容',()=>{
 const submit=vi.fn();render(<CreativeOutputFeedback kind="image" disabled={false} onSubmit={submit}/>);
 expect(screen.getByRole('heading',{name:'调整效果'})).toBeTruthy();expect(screen.queryByRole('textbox')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'字看不清'}));expect(screen.getByRole('button',{name:/少一点字/})).toBeTruthy();expect(screen.queryByRole('textbox')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:/少一点字/}));expect(screen.getByRole('textbox')).toBeTruthy();expect(screen.getByText('这次准备怎么改')).toBeTruthy();expect(submit).not.toHaveBeenCalled();
});
it('选常见目标不用写术语，也能提交具体反馈',async()=>{
 const submit=vi.fn().mockResolvedValue(undefined);render(<CreativeOutputFeedback kind="image" disabled={false} onSubmit={submit}/>);
 fireEvent.click(screen.getByRole('button',{name:'字看不清'}));fireEvent.click(screen.getByRole('button',{name:/少一点字/}));fireEvent.click(screen.getByRole('button',{name:'先看修改方案'}));
 await waitFor(()=>expect(submit).toHaveBeenCalledOnce());expect(submit.mock.calls[0][0]).toContain('缩短标题和说明');await screen.findByText('修改意见已保存');
});
it('有事实错误时要求具体内容，不能凭空猜测',()=>{
 render(<CreativeOutputFeedback kind="image" disabled={false} onSubmit={vi.fn()}/>);
 fireEvent.click(screen.getByRole('button',{name:'和我的想法不符'}));fireEvent.click(screen.getByRole('button',{name:/有内容不准确/}));
 const submit=screen.getByRole('button',{name:'先看修改方案'}) as HTMLButtonElement;expect(submit.disabled).toBe(true);
 fireEvent.change(screen.getByRole('textbox'),{target:{value:'实际上需要手动确认'}});expect(submit.disabled).toBe(false);
});
it('请求失败保留选项和文字，错误就地显示，可再试一次',async()=>{
 const submit=vi.fn().mockRejectedValueOnce(Error('连接暂时不可用')).mockResolvedValueOnce(undefined);
 render(<CreativeOutputFeedback kind="image" disabled={false} onSubmit={submit}/>);
 fireEvent.click(screen.getByRole('button',{name:'我想自己说'}));fireEvent.change(screen.getByRole('textbox'),{target:{value:'第二张图太挤'}});fireEvent.click(screen.getByRole('button',{name:'先看修改方案'}));
 await screen.findByText('连接暂时不可用');expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('第二张图太挤');
 fireEvent.click(screen.getByRole('button',{name:'先看修改方案'}));await screen.findByText('修改意见已保存');expect(submit).toHaveBeenCalledTimes(2);
});
it('连点不会重复提交，视频无配音时不显示配音问题',async()=>{
 let finish!:()=>void;const submit=vi.fn(()=>new Promise<void>(r=>finish=r));
 render(<CreativeOutputFeedback kind="video" hasVoice={false} disabled={false} onSubmit={submit}/>);
 expect(screen.queryByRole('button',{name:'配音说得不自然'})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'节奏不合适'}));fireEvent.click(screen.getByRole('button',{name:/给我时间看清楚/}));
 const button=screen.getByRole('button',{name:'先看修改方案'});fireEvent.click(button);fireEvent.click(button);expect(submit).toHaveBeenCalledOnce();finish();await screen.findByText('修改意见已保存');
});
