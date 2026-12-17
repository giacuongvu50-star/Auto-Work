// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import CollectionIssueGuide, { collectionIssueSteps } from './CollectionIssueGuide';
afterEach(cleanup);
it('gives targeted steps for a missing work without claiming it is deleted', () => {
  const close = vi.fn();
  render(<CollectionIssueGuide completed={false} onClose={close} work={{ id:'r', accountId:'a', title:'作品', fingerprint:'', nextAt:0, result:'采集未完成：尚未找到目标文章标题' }} />);
  expect(screen.getByText(/核对作品是否存在/)).toBeTruthy();
  expect(screen.getByText(/作品存在：/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name:'关闭提示'}));
  expect(close).toHaveBeenCalledOnce();
});
it('distinguishes login, connection, and unsupported channel recovery', () => {
  expect(collectionIssueSteps('登录账号身份不一致')[0]).toContain('登录正确账号');
  expect(collectionIssueSteps('插件未连接')[0]).toContain('恢复浏览器采集连接');
  expect(collectionIssueSteps('该渠道暂不支持自动采集')[0]).toContain('无法通过重试解决');
});
