// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import PersonalAvatar from './PersonalAvatar';
afterEach(cleanup);
const initial = 'data:image/png;base64,b2xk';
function bridge(pickAvatar = vi.fn().mockResolvedValue(null), clearAvatar = vi.fn().mockResolvedValue({ dataUrl: null })) {
  Object.defineProperty(window, 'gravity', { configurable: true, value: { settings: { avatar: async () => ({ dataUrl: initial }), pickAvatar, clearAvatar } } });
}
it('选择中禁止重复操作，完成后更新头像并提供保存反馈', async () => {
  let complete!: (result: { dataUrl: string }) => void;
  const pick = vi.fn(() => new Promise(resolve => { complete = resolve; })); bridge(pick);
  render(<PersonalAvatar />);
  const button = await screen.findByRole('button', { name: '更换头像' }); await act(async () => {});
  fireEvent.click(button); fireEvent.click(button);
  expect(pick).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '选择并保存…' })).toBeDisabled();
  await act(async () => complete({ dataUrl: 'data:image/png;base64,bmV3' }));
  expect(screen.getByAltText('当前账号头像')).toHaveAttribute('src', 'data:image/png;base64,bmV3');
  expect(screen.getByRole('status')).toHaveTextContent('头像已保存');
});
it('取消及失败保留当前头像，失败后可重新选择，恢复默认即时反馈', async () => {
  const pick = vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('图片超过 5 MB')); bridge(pick);
  render(<PersonalAvatar />); await screen.findByAltText('当前账号头像');
  fireEvent.click(screen.getByRole('button', { name: '更换头像' })); await act(async () => {});
  expect(screen.getByAltText('当前账号头像')).toHaveAttribute('src', initial);
  fireEvent.click(screen.getByRole('button', { name: '更换头像' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('图片超过 5 MB');
  expect(screen.getByAltText('当前账号头像')).toHaveAttribute('src', initial);
  expect(screen.getByRole('button', { name: '更换头像' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: '恢复默认' })); await act(async () => {});
  expect(screen.queryByAltText('当前账号头像')).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('已恢复默认头像');
});
