// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useStrategyConfirmation } from './useStrategyConfirmation';

const confirmed = { profile: { id: 'p' }, strategy: { id: 'strategy', profileId: 'p', confirmedAt: 1 } };
let read: ReturnType<typeof vi.fn>;
beforeEach(() => {
  read = vi.fn().mockResolvedValue(confirmed);
  Object.defineProperty(window, 'gravity', { configurable: true, value: { workbench: { confirmStrategy: read } } });
});
afterEach(cleanup);
function setup() {
  const apply = vi.fn(), onConfirmed = vi.fn();
  const initialProps = { profileId: 'p', sessionId: 'session', busy: false, active: true, apply, onConfirmed };
  return { ...renderHook(props => useStrategyConfirmation(props), { initialProps }), apply, onConfirmed, initialProps };
}

it('重复点击只确认一次，保存成功后才续聊', async () => {
  let resolve!: (value: unknown) => void;
  read.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  const { result, apply, onConfirmed } = setup();
  let done!: Promise<void>;
  act(() => { done = result.current.confirm('strategy'); void result.current.confirm('strategy'); });
  expect(read).toHaveBeenCalledExactlyOnceWith('strategy');
  expect(apply).not.toHaveBeenCalled();
  expect(onConfirmed).not.toHaveBeenCalled();
  await act(async () => { resolve(confirmed); await done; });
  expect(apply).toHaveBeenCalledExactlyOnceWith(confirmed);
  expect(onConfirmed).toHaveBeenCalledOnce();
  expect(result.current.pending).toBe(false);
});

it.each([{ sessionId: 'other' }, { profileId: 'other' }, { active: false }])('等待期间切换上下文 %j，忽略迟到结果', async change => {
  let resolve!: (value: unknown) => void;
  read.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  const { result, rerender, initialProps, apply, onConfirmed } = setup();
  let done!: Promise<void>;
  act(() => { done = result.current.confirm('strategy'); });
  rerender({ ...initialProps, ...change });
  await act(async () => { resolve(confirmed); await done; });
  expect(apply).not.toHaveBeenCalled();
  expect(onConfirmed).not.toHaveBeenCalled();
});

it('页面卸载后不续聊', async () => {
  let resolve!: (value: unknown) => void;
  read.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  const { result, unmount, apply, onConfirmed } = setup();
  let done!: Promise<void>;
  act(() => { done = result.current.confirm('strategy'); });
  unmount();
  await act(async () => { resolve(confirmed); await done; });
  expect(apply).not.toHaveBeenCalled();
  expect(onConfirmed).not.toHaveBeenCalled();
});

it('确认失败保留错误，允许重试且不误发消息', async () => {
  read.mockRejectedValueOnce(new Error('网络中断'));
  const { result, onConfirmed } = setup();
  await act(async () => result.current.confirm('strategy'));
  expect(result.current.error).toBe('网络中断');
  expect(result.current.pending).toBe(false);
  expect(onConfirmed).not.toHaveBeenCalled();
  await act(async () => result.current.confirm('strategy'));
  expect(result.current.error).toBe('');
  expect(onConfirmed).toHaveBeenCalledOnce();
});

it.each([
  { ...confirmed, profile: { id: 'other' } },
  { ...confirmed, strategy: { ...confirmed.strategy, id: 'other' } },
  { ...confirmed, strategy: { ...confirmed.strategy, confirmedAt: null } },
])('IPC 返回不匹配或未确认状态时不宣称成功：%j', async response => {
  read.mockResolvedValueOnce(response);
  const { result, apply, onConfirmed } = setup();
  await act(async () => result.current.confirm('strategy'));
  expect(result.current.error).toContain('策略状态已变化');
  expect(apply).not.toHaveBeenCalled();
  expect(onConfirmed).not.toHaveBeenCalled();
});

it('等待期间用户开始其他对话请求，保存确认但不插入第二条消息', async () => {
  let resolve!: (value: unknown) => void;
  read.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  const { result, rerender, initialProps, apply, onConfirmed } = setup();
  let done!: Promise<void>;
  act(() => { done = result.current.confirm('strategy'); });
  rerender({ ...initialProps, busy: true });
  await act(async () => { resolve(confirmed); await done; });
  expect(apply).toHaveBeenCalledWith(confirmed);
  expect(onConfirmed).not.toHaveBeenCalled();
  expect(result.current.error).toContain('当前对话结束');
});
