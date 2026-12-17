// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import Settings from './Settings';
afterEach(cleanup);
it('连接测试显示处理中，失败后解除锁定并说明原因', async () => {
  let reject!: (error: Error) => void;
  const testKey = vi.fn(() => new Promise<never>((_, fail) => { reject = fail; }));
  Object.defineProperty(window, 'gravity', { configurable: true, value: {
    settings: { avatar: async () => ({ dataUrl: null }), keyStatus: async () => ({ configured: true, encrypted: true }), minimaxKeyStatus: async () => ({ configured: false }), safeStorageStatus: async () => ({ available: true }), apiUrl: async () => ({ stored: null, effective: null }), testKey },
    app: { info: async () => ({ version: 'test', platform: 'darwin' }) },
    auth: { session: async () => ({ email: 'test@example.com' }) },
  } });
  render(<Settings onSignOut={() => {}} />);
  fireEvent.click(screen.getAllByRole('button', { name: '模型服务' })[0]);
  const button = await screen.findByRole('button', { name: '测试连接' });
  await act(async () => {});
  fireEvent.click(button);
  expect(screen.getByRole('button', { name: '连接测试中…' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '连接测试中…' })).toHaveAttribute('aria-busy', 'true');
  fireEvent.click(button); expect(testKey).toHaveBeenCalledTimes(1);
  await act(async () => reject(new Error('服务连接超时')));
  expect(await screen.findByText('服务连接超时')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '测试连接' })).toBeEnabled();
});

it('MiniMax 连通性测试支持处理中防重入与错误提示', async () => {
  let resolve!: (value: { ok: boolean; message: string }) => void;
  const minimaxTestKey = vi.fn(() => new Promise<{ ok: boolean; message: string }>((ok) => { resolve = ok; }));
  Object.defineProperty(window, 'gravity', { configurable: true, value: {
    settings: {
      avatar: async () => ({ dataUrl: null }),
      keyStatus: async () => ({ configured: false, encrypted: true }),
      minimaxKeyStatus: async () => ({ configured: true, encrypted: true }),
      safeStorageStatus: async () => ({ available: true }),
      apiUrl: async () => ({ stored: null, effective: null }),
      testKey: vi.fn(),
      minimaxTestKey,
    },
    app: { info: async () => ({ version: 'test', platform: 'darwin' }) },
    auth: { session: async () => ({ email: 'test@example.com' }) },
  } });
  render(<Settings onSignOut={() => {}} />);
  fireEvent.click(screen.getAllByRole('button', { name: '模型服务' })[0]);
  const button = await screen.findByRole('button', { name: '测试 MiniMax 连接' });
  await act(async () => {});
  fireEvent.click(button);
  expect(screen.getByRole('button', { name: 'MiniMax 检测中…' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'MiniMax 检测中…' })).toHaveAttribute('aria-busy', 'true');
  fireEvent.click(button);
  expect(minimaxTestKey).toHaveBeenCalledTimes(1);
  await act(async () => resolve({ ok: true, message: '连接成功，国内站（api.minimaxi.com）Key 有效（本次检测未产生费用）' }));
  expect(await screen.findByText('连接成功，国内站（api.minimaxi.com）Key 有效（本次检测未产生费用）')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '测试 MiniMax 连接' })).toBeEnabled();
});

it('帮助与关于页显示友好系统名称并支持手动检查更新', async () => {
  const check = vi.fn(async () => ({
    status: 'available' as const,
    currentVersion: '0.2.0',
    latestVersion: '0.3.0',
    message: '发现新版本 v0.3.0（当前 v0.2.0），可立即下载并安装更新。',
  }));
  Object.defineProperty(window, 'gravity', { configurable: true, value: {
    settings: {
      avatar: async () => ({ dataUrl: null }),
      keyStatus: async () => ({ configured: false, encrypted: true }),
      minimaxKeyStatus: async () => ({ configured: false, encrypted: true }),
      safeStorageStatus: async () => ({ available: true }),
      apiUrl: async () => ({ stored: null, effective: null }),
      testKey: vi.fn(),
    },
    app: { info: async () => ({ version: '0.2.0', platform: 'win32' }) },
    auth: { session: async () => ({ email: 'test@example.com' }) },
    autoUpdate: { check, downloadAndInstall: vi.fn(async () => ({ ok: true })) },
  } });
  render(<Settings onSignOut={() => {}} />);
  fireEvent.click(screen.getAllByRole('button', { name: '反馈与版本' })[0]);
  expect(await screen.findByText('关于引力场 Gravity')).toBeInTheDocument();
  expect(screen.getByText('Windows')).toBeInTheDocument();
  expect(screen.getByText('v0.2.0')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: '检查更新' }));
  expect(await screen.findByText('发现新版本 v0.3.0（当前 v0.2.0），可立即下载并安装更新。')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '立即升级至 v0.3.0' })).toBeInTheDocument();
  expect(check).toHaveBeenCalledTimes(1);
});
