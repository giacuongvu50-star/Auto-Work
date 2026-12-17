// @vitest-environment jsdom
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import Sidebar from './Sidebar';
vi.mock('../workbench/ProfileSwitcher', () => ({ default: () => <span>当前空间</span> }));
const props = { page: 'chat' as const, setPage: vi.fn(), line: 'product' as const, profile: null, onNavigateChat: vi.fn(), planBundle: null, runningCount: 0, readyCount: 0, tasksLength: 0, onCommandClick: vi.fn() };
beforeEach(() => localStorage.clear());
afterEach(cleanup);

it('首屏保留核心一级入口（含审核中心与待审角标），完整模块收在全部工具里', () => {
  localStorage.setItem('gravity:compact-nav-v2', 'false');
  render(
    <Sidebar
      {...props}
      page="workshop"
      planBundle={{
        plan: { id: 'p1', strategyId: 's1', startDate: '2026-12-15', days: 7, rationale: '', createdAt: 1 },
        tasks: [{ id: 't1', planId: 'p1', date: '2026-12-15', channel: 'xiaohongshu', format: 'note', topic: '待审', goal: '曝光', status: 'review' }],
      }}
    />,
  );
  for (const name of ['工作台', '创作画布', '审核中心', '素材库', '数据中心', '设置']) {
    expect(screen.getByRole('button', { name })).toBeTruthy();
  }
  expect(screen.getByTestId('nav-review-badge').textContent).toBe('1');
  expect(screen.queryByRole('button', { name: '定位与规划' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '展开全部工具' }));
  expect(screen.getByRole('button', { name: '定位与规划' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '内容审核中心' }).closest('.gravity-app-nav-group')?.textContent).toContain('内容与发布');
  expect(screen.getByRole('button', { name: '素材库' }).closest('.gravity-app-nav-group')?.textContent).toContain('内容与发布');
  fireEvent.click(screen.getByRole('button', { name: /系统与账号/ }));
  expect(screen.getByRole('button', { name: '设置' }).closest('.gravity-app-nav-group')?.textContent).toContain('系统与账号');
  fireEvent.click(screen.getByRole('button', { name: '工作台' }));
  expect(props.setPage).toHaveBeenCalledWith('chat');
  fireEvent.click(screen.getByRole('button', { name: '内容审核中心' }));
  expect(props.setPage).toHaveBeenCalledWith('review');
  fireEvent.click(screen.getByRole('button', { name: '数据中心' }));
  expect(props.setPage).toHaveBeenCalledWith('data');
  expect(screen.queryByRole('button', { name: 'AI 周报' })).toBeNull();
  expect(screen.queryByRole('button', { name: '内容工坊' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '素材库' }));
  expect(props.setPage).toHaveBeenCalledWith('assets');
  fireEvent.click(screen.getByRole('button', { name: '设置' }));
  expect(props.setPage).toHaveBeenCalledWith('settings');
});

it('进入所在页面时只展开对应分组，不重置用户选择的折叠状态', () => {
  localStorage.setItem('gravity:compact-nav-v2', 'false');
  localStorage.setItem('gravity:all-tools', 'true');
  render(<Sidebar {...props} page="settings" />);
  const settings = screen.getByRole('button', { name: '设置' });
  expect(settings.getAttribute('aria-current')).toBe('page');
  expect(settings.closest('.gravity-app-nav-group')?.textContent).toContain('系统与账号');
});

it('折叠状态跨页面保持：数据中心用图标入口，不强制展开全部工具', () => {
  render(<Sidebar {...props} page="data" />);
  const data = screen.getByRole('button', { name: '数据中心' });
  expect(data.getAttribute('aria-current')).toBe('page');
  expect(screen.queryByRole('button', { name: '定位与规划' })).toBeNull();
});

it('诊断与策略仅有一个入口', () => {
  localStorage.setItem('gravity:compact-nav-v2', 'false');
  localStorage.setItem('gravity:all-tools', 'true');
  render(<Sidebar {...props} page="strategy" />);
  expect(screen.getAllByRole('button', { name: '定位与规划' })).toHaveLength(1);
  expect(screen.queryByRole('button', { name: '产品诊断' })).toBeNull();
  expect(screen.queryByRole('button', { name: '增长策略' })).toBeNull();
});
