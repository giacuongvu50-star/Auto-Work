// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { SHANHAI_DEMO_ID, type Profile } from '@gravity/core';
import ProfileSwitcher from './ProfileSwitcher';
afterEach(cleanup);
const profile = (id: string, name: string) => ({ id, name, kind: 'product' } as Profile);
function setup(active: Profile[], archived: Profile[] = []) {
  const createDemo = vi.fn();
  Object.defineProperty(window, 'gravity', { configurable: true, value: { profiles: { list: vi.fn(async () => active), listArchived: vi.fn(async () => archived), createDemo } } });
  return createDemo;
}
async function open() { fireEvent.click(screen.getByRole('button', { name: '切换工作空间' })); await screen.findByRole('region', { name: '工作空间列表' }); }
it('已添加的演示空间即使改名也不再要求添加，长名称保留操作入口', async () => {
  const demo = profile(SHANHAI_DEMO_ID, '山海咖啡 · 演示工作空间 · 一个非常长的名称');
  const create = setup([demo]);
  render(<ProfileSwitcher current={demo} onNavigateChat={() => {}} />); await open();
  expect(await screen.findByRole('button', { name: `重命名 ${demo.name}` })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: `归档 ${demo.name}` })).toBeInTheDocument();
  expect(screen.queryByText('添加山海咖啡演示空间')).not.toBeInTheDocument();
  expect(create).not.toHaveBeenCalled();
});
it('演示空间已归档时提供还原入口，而不是再次添加', async () => {
  const current = profile('real', '工程师');
  setup([current], [profile(SHANHAI_DEMO_ID, '山海咖啡')]);
  render(<ProfileSwitcher current={current} onNavigateChat={() => {}} />); await open();
  expect(await screen.findByRole('button', { name: '还原山海咖啡演示空间' })).toBeInTheDocument();
  expect(screen.queryByText('添加山海咖啡演示空间')).not.toBeInTheDocument();
});
it('真正未添加演示空间时才提供添加入口', async () => {
  const current = profile('real', '工程师'); setup([current]);
  render(<ProfileSwitcher current={current} onNavigateChat={() => {}} />); await open();
  await waitFor(() => expect(screen.getByRole('button', { name: '添加山海咖啡演示空间' })).toBeEnabled());
});

it('创建失败不清旧空间，重试使用同一请求 ID，重复点击只发一个请求', async () => {
  const current = profile('real', '工程师'); setup([current]);
  const create = vi.fn().mockRejectedValueOnce(new Error('网络中断')).mockResolvedValue({ profileId: 'new', sessionId: 'first' });
  const reset = vi.fn(), startLine = vi.fn(), navigate = vi.fn();
  Object.assign(window.gravity.profiles, { create });
  Object.assign(window.gravity, { chat: { isGenerating: async () => false, startLine }, workbench: { reset } });
  render(<ProfileSwitcher current={current} onNavigateChat={navigate} />); await open();
  const button = screen.getByRole('button', { name: '新建起号档案' });
  fireEvent.click(button); fireEvent.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent('原有空间和聊天记录已保留');
  expect(create).toHaveBeenCalledTimes(1);
  fireEvent.click(button);
  await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
  expect(create.mock.calls[0][0]).toEqual(create.mock.calls[1][0]);
  expect(reset).not.toHaveBeenCalled(); expect(startLine).not.toHaveBeenCalled();
});

it('资料待完善的空间可见，旧对话按指定会话恢复', async () => {
  const current = profile('real', '工程师');
  setup([current, { ...profile('pending', '未命名起号空间'), setupStatus: 'pending' }]);
  const create = vi.fn().mockResolvedValue({ profileId: 'restored', sessionId: 'orphan' });
  Object.assign(window.gravity.profiles, { create, recoverable: async () => [{ sessionId: 'orphan', title: '从零起一个号', createdAt: 1, messageCount: 25, line: 'personal' }] });
  Object.assign(window.gravity, { chat: { isGenerating: async () => false } });
  const navigate = vi.fn();
  render(<ProfileSwitcher current={current} onNavigateChat={navigate} />); await open();
  expect(await screen.findByText('资料待完善')).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: '恢复并继续' }));
  await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ recoverySessionId: 'orphan', line: 'personal' })));
  await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
});
it('回收站使用顶层对话框，完整展示名称并支持 Escape 关闭', async () => {
  const showModal = vi.fn(function (this: HTMLDialogElement) { this.setAttribute('open', ''); });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: showModal });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function () { this.removeAttribute('open'); } });
  const current = profile('real', '工程师');
  const archived = { ...profile('archived', '软件上线前的内容策划 · 长名称工作空间'), deletedAt: Date.now() };
  setup([current], [archived]);
  render(<div style={{ width: 240, transform: 'translateX(0)' }}><ProfileSwitcher current={current} onNavigateChat={() => {}} /></div>);
  await open();
  fireEvent.click(screen.getByRole('button', { name: /回收站 \/ 已归档/ }));
  const dialog = await screen.findByRole('dialog', { name: '回收站' });
  expect(showModal).toHaveBeenCalled();
  expect(screen.getByRole('heading', { name: archived.name })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: `还原 ${archived.name}` })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: `永久删除 ${archived.name}` })).toBeInTheDocument();
  expect(screen.getByText('剩余 15 天可还原')).toBeInTheDocument();
  fireEvent(dialog, new Event('cancel', { bubbles: false }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('窄栏工作空间菜单提供设置入口，关闭菜单后不切换档案',async()=>{const current=profile('p','产品');setup([current]);const settings=vi.fn(),navigate=vi.fn();render(<ProfileSwitcher current={current} compact onOpenSettings={settings} onNavigateChat={navigate}/>);expect(screen.queryByRole('button',{name:'设置与帮助'})).not.toBeInTheDocument();await open();fireEvent.click(screen.getByRole('button',{name:'设置与帮助'}));expect(settings).toHaveBeenCalledOnce();expect(navigate).not.toHaveBeenCalled();expect(screen.queryByRole('region',{name:'工作空间列表'})).not.toBeInTheDocument();});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
function setupSwitch() {
  const current = profile('old', '旧空间'), next = profile('new', '新空间');
  setup([current, next]);
  const generate = vi.fn().mockResolvedValue(false);
  const state = vi.fn().mockResolvedValue({ profile: current, strategy: null });
  const change = vi.fn().mockResolvedValue({ ok: true });
  const discard = vi.fn().mockResolvedValue(undefined);
  Object.assign(window.gravity, { chat: { isGenerating: generate, cancel: vi.fn().mockResolvedValue(undefined) }, workbench: { state } });
  Object.assign(window.gravity.profiles, { switch: change, discardDraft: discard });
  const navigate = vi.fn();
  render(<ProfileSwitcher current={current} onNavigateChat={navigate} />);
  return { generate, state, change, discard, navigate };
}
it('快速双击只执行一次检查和切换，等待时禁用冲突操作', async () => {
  const { generate, state, change, navigate } = setupSwitch();
  const gate = deferred<boolean>(); generate.mockReturnValue(gate.promise);
  await open();
  const next = await screen.findByRole('button', { name: '新空间' });
  fireEvent.click(next); fireEvent.click(next);
  expect(generate).toHaveBeenCalledOnce();
  expect(next).toBeDisabled();
  expect(screen.getByText('正在切换到「新空间」…')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '新建产品档案' })).toBeDisabled();
  gate.resolve(false);
  await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
  expect(state).toHaveBeenCalledOnce(); expect(change).toHaveBeenCalledExactlyOnceWith('new');
});
it('点击当前空间不发切换请求，不清空聊天', async () => {
  const { generate, change, navigate } = setupSwitch(); await open();
  fireEvent.click(await screen.findByRole('button', { name: '旧空间' }));
  expect(generate).not.toHaveBeenCalled(); expect(change).not.toHaveBeenCalled(); expect(navigate).not.toHaveBeenCalled();
});
it('前置检查失败有可见错误，释放锁后可重试', async () => {
  const { generate, change, navigate } = setupSwitch(); generate.mockRejectedValueOnce(Error('连接中断'));
  await open(); fireEvent.click(await screen.findByRole('button', { name: '新空间' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('连接中断');
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '新空间' }));
  await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
});
it('草稿确认不能重复提交，失败留在弹框供重试', async () => {
  const { state, change, discard, navigate } = setupSwitch();
  state.mockResolvedValue({ strategy: { id: 'draft', kind: 'product', positioning: '我的策略' } });
  const gate = deferred<void>(); discard.mockReturnValueOnce(gate.promise);
  change.mockRejectedValueOnce(Error('暂时断网'));
  await open(); fireEvent.click(await screen.findByRole('button', { name: '新空间' }));
  const remove = await screen.findByRole('button', { name: '删除草稿,切换过去' });
  fireEvent.click(remove); fireEvent.click(remove);
  expect(discard).toHaveBeenCalledOnce(); expect(remove).toBeDisabled();
  expect(screen.getByRole('button', { name: '取消切换' })).toBeDisabled();
  gate.resolve();
  await waitFor(() => expect(remove).toBeEnabled());
  expect(screen.getByRole('dialog')).toHaveTextContent('暂时断网');
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '保留草稿,切换过去' }));
  await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
  expect(discard).toHaveBeenCalledOnce();
});
it('回收站迟迟未返回也能展示当前档案，不误报空列表', async () => {
  const current = profile('real', '工程师'); setup([current]);
  const gate = deferred<unknown[]>(); vi.mocked(window.gravity.profiles.listArchived).mockReturnValue(gate.promise);
  render(<ProfileSwitcher current={current} onNavigateChat={() => {}} />); await open();
  expect(await screen.findByRole('button', { name: '工程师' })).toBeInTheDocument();
  expect(screen.queryByText('还没有档案,先新建一个。')).not.toBeInTheDocument();
  expect(screen.queryByText('添加山海咖啡演示空间')).not.toBeInTheDocument();
  gate.resolve([]);
});
it('列表读取失败可重试，不能显示没有档案', async () => {
  const current = profile('real', '工程师'); setup([current]);
  vi.mocked(window.gravity.profiles.list).mockRejectedValue(Error('超时'));
  render(<ProfileSwitcher current={current} onNavigateChat={() => {}} />); await open();
  expect(await screen.findByRole('alert')).toHaveTextContent('暂时无法读取档案列表');
  expect(screen.queryByText('还没有档案,先新建一个。')).not.toBeInTheDocument();
  vi.mocked(window.gravity.profiles.list).mockResolvedValue([current]);
  fireEvent.click(screen.getByRole('button', { name: '重试读取档案' }));
  expect(await screen.findByRole('button', { name: '工程师' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it('首次列表读取中显示加载状态', async () => {
  setup([]); const gate = deferred<unknown[]>(); vi.mocked(window.gravity.profiles.list).mockReturnValue(gate.promise);
  render(<ProfileSwitcher current={null} onNavigateChat={() => {}} />); await open();
  expect(screen.getByText('正在读取档案…')).toBeInTheDocument();
  expect(screen.queryByText('还没有档案,先新建一个。')).not.toBeInTheDocument();
  gate.resolve([]); expect(await screen.findByText('还没有档案,先新建一个。')).toBeInTheDocument();
});
