// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import CopyOptimizeForm from './CopyOptimizeForm';
afterEach(cleanup);
function setup(busy = false) {
 const onGenerate = vi.fn();
 render(<CopyOptimizeForm context="product" number={2} busy={busy} onGenerate={onGenerate} onCancel={vi.fn()}/>);
 return onGenerate;
}
it('可多选优化部分，不写补充也能生成；取消选择后不发送该项', () => {
 const generate = setup();
 expect((screen.getByRole('button', {name:'生成优化稿'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('checkbox', {name:/切入角度/}));
 fireEvent.click(screen.getByRole('checkbox', {name:/标题/}));
 fireEvent.click(screen.getByRole('checkbox', {name:/标题/}));
 fireEvent.click(screen.getByRole('button', {name:'生成优化稿'}));
 expect(generate).toHaveBeenCalledWith(expect.stringContaining('切入角度：'));
 expect(generate.mock.calls[0][0]).not.toContain('标题：');
});
it('自动判断与明确选项互斥，保留手动补充', () => {
 const generate = setup();
 fireEvent.click(screen.getByRole('checkbox', {name:/产品卖点/}));
 fireEvent.click(screen.getByRole('button', {name:/帮我判断/}));
 expect((screen.getByRole('checkbox', {name:/产品卖点/}) as HTMLInputElement).checked).toBe(false);
 fireEvent.change(screen.getByRole('textbox', {name:/补充要求/}), {target:{value:'保留开头'}});
 fireEvent.click(screen.getByRole('button', {name:'生成优化稿'}));
 expect(generate.mock.calls[0][0]).toContain('自行判断');
 expect(generate.mock.calls[0][0]).toContain('保留开头');
 fireEvent.click(screen.getByRole('checkbox', {name:/标题/}));
 expect(screen.getByRole('button', {name:/帮我判断/}).getAttribute('aria-pressed')).toBe('false');
});
it('所有模块与最长补充仍符合后端长度限制，忙碌时禁止重复提交', () => {
 const generate = setup();
 screen.getAllByRole('checkbox').forEach(box => fireEvent.click(box));
 fireEvent.change(screen.getByRole('textbox', {name:/补充要求/}), {target:{value:'字'.repeat(1200)}});
 fireEvent.click(screen.getByRole('button', {name:'生成优化稿'}));
 expect(generate.mock.calls[0][0].length).toBeLessThanOrEqual(2000);
 cleanup();
 const blocked = setup(true);
 expect((screen.getByRole('button',{name:'正在优化…'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'正在优化…'}));
 expect(blocked).not.toHaveBeenCalled();
});

it('个人视频只显示对应脚本方向，声音选择传入真实优化要求', () => {
 const onGenerate=vi.fn();
 render(<CopyOptimizeForm context="personal_video" number={2} busy={false} onGenerate={onGenerate} onCancel={vi.fn()}/>);
 expect(screen.getByRole('heading',{name:'优化视频脚本 2'})).toBeTruthy();
 expect(screen.queryByRole('checkbox',{name:/产品卖点/})).toBeNull();
 expect(screen.queryByRole('checkbox',{name:/行动引导/})).toBeNull();
 fireEvent.click(screen.getByRole('checkbox',{name:/声音与台词/}));
 fireEvent.change(screen.getByRole('textbox'),{target:{value:'不要口播，只保留环境声'}});
 fireEvent.click(screen.getByRole('button',{name:'生成优化稿'}));
 expect(onGenerate.mock.calls[0][0]).toContain('当前是个人起号创作');
 expect(onGenerate.mock.calls[0][0]).toContain('声音与台词：');
 expect(onGenerate.mock.calls[0][0]).toContain('不要口播，只保留环境声');
 expect(onGenerate.mock.calls[0][0]).not.toContain('镜头与动作：');
});
