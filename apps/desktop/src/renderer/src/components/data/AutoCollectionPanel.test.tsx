// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import AutoCollectionPanel from './AutoCollectionPanel';
afterEach(cleanup);
it('shows only the chosen channel and never exposes legacy work URLs', async () => {
  Object.defineProperty(window, 'gravity', { configurable: true, value: { collection: {
    scheduleState: async () => ({ enabled: true, intervalHours: 6, message: '等待下次采集', works: [
      { id: 'z', channel: 'zhihu', title: '需求拆解', fingerprint: '', accountId: 'a', nextAt: 1, result: '采集未完成：目标未找到；30 分钟后重试' },
      { id: 'b', channel: 'bilibili', title: '部署全流程', fingerprint: '', accountId: 'b', nextAt: 1 },
      { id: 'd', title: 'https://www.douyin.com/video/123', fingerprint: '["https://www.douyin.com/video/123"]', accountId: 'c', nextAt: 1 },
    ] }), configureSchedule: vi.fn(),
  } } });
  const resolve = vi.fn();
  render(<AutoCollectionPanel onSaved={vi.fn()} onResolve={resolve} />);
  expect(await screen.findByText('需求拆解')).toBeTruthy();
  expect(screen.queryByText('部署全流程')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '处理问题：需求拆解' }));
  expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ id: 'z', channel: 'zhihu', accountId: 'a' }));
  const group = within(screen.getByRole('group', { name: '按渠道查看采集任务' }));
  fireEvent.click(group.getByRole('button', { name: /B站/ }));
  expect(screen.getByText('部署全流程')).toBeTruthy();
  expect(screen.queryByText('需求拆解')).toBeNull();
  fireEvent.click(group.getByRole('button', { name: /抖音/ }));
  expect(screen.getByText('未命名作品 1')).toBeTruthy();
  expect(document.body.textContent).not.toContain('https://');
});
it('paginates three works at a time and resets the page on channel changes', async () => {
  const works = Array.from({ length: 7 }, (_, i) => ({ id: `z${i}`, channel: 'zhihu', title: `知乎作品${i + 1}`, fingerprint: '', accountId: 'a', nextAt: 1 }));
  works.push({ id: 'b', channel: 'bilibili', title: 'B站作品', fingerprint: '', accountId: 'b', nextAt: 1 });
  Object.defineProperty(window, 'gravity', { configurable: true, value: { collection: { scheduleState: async () => ({ enabled: true, intervalHours: 6, message: '', works }) } } });
  render(<AutoCollectionPanel onSaved={vi.fn()} />);
  const list = await screen.findByRole('list', { name: '知乎采集任务' });
  expect(within(list).getAllByRole('listitem')).toHaveLength(3);
  expect(screen.queryByText('知乎作品4')).toBeNull();
  expect((screen.getByRole('button', { name: '上一页任务' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '下一页任务' }));
  expect(screen.getByText('知乎作品4')).toBeTruthy();
  expect(screen.queryByText('知乎作品1')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '下一页任务' }));
  expect(within(list).getAllByRole('listitem')).toHaveLength(1);
  expect((screen.getByRole('button', { name: '下一页任务' }) as HTMLButtonElement).disabled).toBe(true);
  const tabs = within(screen.getByRole('group', { name: '按渠道查看采集任务' }));
  fireEvent.click(tabs.getByRole('button', { name: /B站/ }));
  expect(screen.queryByRole('button', { name: '下一页任务' })).toBeNull();
  fireEvent.click(tabs.getByRole('button', { name: /知乎/ }));
  expect(screen.getByText('知乎作品1')).toBeTruthy();
});
