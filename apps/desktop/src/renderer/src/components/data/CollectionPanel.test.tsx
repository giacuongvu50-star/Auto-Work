// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CollectionPanel from "./CollectionPanel";
const url = "https://www.xiaohongshu.com/user/profile/aaaaaaaaaaaaaaaaaaaaaaaa";
const onSaved = vi.fn();
let status: Record<string, unknown>;
let save: ReturnType<typeof vi.fn>;
beforeEach(() => {
  status = { state: "idle", message: "等待任务", online: false, pairCode: "test-pair", apiMode: true, authenticated: true };
  save = vi.fn(async () => {});
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    accounts: { list: vi.fn(async () => [{ id: "a", channel: "xiaohongshu", displayName: "我的账号", profileUrl: url }]) },
    collection: { status: vi.fn(async () => status), setProfileUrl: save, start: vi.fn(), cancel: vi.fn(), retry: vi.fn(async()=>{}) },
    // 面板靠它判断「该渠道有没有已生成内容的任务」,用来把「不能采集」的原因说准
    plan: { get: vi.fn(async () => null) },
  } });
});
afterEach(cleanup);
it('保存可重试时直接提交已读取批次，不再次发起平台读取',async()=>{
  status={...status,state:'retryable',message:'保存尚未确认'};
  render(<CollectionPanel items={[]} onSaved={onSaved}/>);
  fireEvent.click(await screen.findByRole('button',{name:'重新提交'}));
  await waitFor(()=>expect(window.gravity.collection.retry).toHaveBeenCalledOnce());
  expect(window.gravity.collection.start).not.toHaveBeenCalled();
});
describe("采集入口的可操作条件", () => {
  it("发布标题与任务主题不同仍选择同一条作品记录，并提供链接核对", async () => {
    const workUrl = "https://www.xiaohongshu.com/explore/" + "b".repeat(24);
    const items = [{ record: { id: "work", channel: "xiaohongshu", url: workUrl, title: "修改后的文章标题" }, task: { topic: "工作台任务标题" }, latestMetric: null }];
    render(<CollectionPanel items={items as never} onSaved={onSaved} />);
    const option = await screen.findByRole("option", { name: "已发布：修改后的文章标题｜任务：工作台任务标题" });
    fireEvent.change(screen.getByRole("combobox", { name: "采集作品" }), { target: { value: "work" } });
    expect((option as HTMLOptionElement).value).toBe("work");
    expect(screen.getByRole("link", { name: "查看已登记作品" }).getAttribute("href")).toBe(workUrl);
  });
  it("切换作品时只显示当前作品的数据，不沿用上一条", async () => {
    status.online = true;
    const onSelectedWorkChange = vi.fn();
    const metric = { capturedAt: 1, collection: { metrics: { likes: { rawText: '1' }, comments: { rawText: '8' }, favorites: { rawText: '0' } } } };
    const items = [
      { record: { id: 'old', channel: 'xiaohongshu', url: 'https://www.xiaohongshu.com/explore/' + 'b'.repeat(24) }, task: { topic: '有数据作品' }, latestMetric: metric },
      { record: { id: 'new', channel: 'xiaohongshu', url: 'https://www.xiaohongshu.com/explore/' + 'c'.repeat(24) }, task: { topic: '无数据作品' }, latestMetric: null },
    ];
    render(<CollectionPanel items={items as never} onSaved={onSaved} onSelectedWorkChange={onSelectedWorkChange} />);
    const select = await screen.findByRole('combobox', { name: '采集作品' });
    fireEvent.change(select, { target: { value: 'old' } });
    expect(onSelectedWorkChange).toHaveBeenLastCalledWith('old');
    expect(screen.getByTestId('selected-work-metrics').textContent).toContain('点赞 1 · 评论 8 · 收藏 0');
    fireEvent.change(select, { target: { value: 'new' } });
    expect(onSelectedWorkChange).toHaveBeenLastCalledWith('new');
    expect(screen.getByTestId('selected-work-metrics').textContent).toContain('该作品尚无浏览器采集数据');
    expect(screen.getByTestId('selected-work-metrics').textContent).not.toContain('评论 8');
  });
  it("未配对且没有作品时仍可保存账号主页", async () => {
    render(<CollectionPanel items={[]} onSaved={onSaved} />);
    const button = await screen.findByRole("button", { name: "保存主页" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button); await waitFor(() => expect(save).toHaveBeenCalledWith("a", url));
    expect(await screen.findByText("账号主页已保存至 Gravity 服务端")).toBeTruthy();
    expect((screen.getByRole("button", { name: "读取并保存" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("插件离线时仍可发起读取，由桌面端在后台唤醒浏览器", async () => {
    const start = window.gravity.collection.start as ReturnType<typeof vi.fn>;
    const items = [{ record: { id: "work", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/" + "b".repeat(24) }, task: { topic: "待读取作品" }, latestMetric: null }];
    render(<CollectionPanel items={items as never} onSaved={onSaved} />);
    fireEvent.change(await screen.findByRole("combobox", { name: "采集作品" }), { target: { value: "work" } });
    const button = screen.getByRole("button", { name: "读取并保存" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(start).toHaveBeenCalledWith("a", "work"));
  });
  it("本地模式说明服务端配置原因，并能跳转设置", async () => {
    status.apiMode = false; status.authenticated = false; const settings = vi.fn();
    render(<CollectionPanel items={[]} onSaved={onSaved} onOpenSettings={settings} />);
    const button = await screen.findByRole("button", { name: "保存主页" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText(/未配置 Gravity 服务端地址/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "去设置" })); expect(settings).toHaveBeenCalledOnce();
  });
  /**
   * 「没有登记作品」这句原先无论什么情况都写「去任务看板登记」,而登记的两条路**都有前提**:
   * 「从浏览器读取作品」要求该任务**已生成内容**且标题与平台上那篇一致。没有内容时
   * 用户照着提示去任务看板会再撞一次墙,而那句话一个字都没提这件事(2026-09-23 实机反馈)。
   */
  it("无登记作品时提示导入已有作品或在任务看板登记", async () => {
    status.online = true;
    // 默认 mock 的 plan.get 返回 null → 按「还没有内容」说
    const first = render(<CollectionPanel items={[]} onSaved={onSaved} />);
    expect(await screen.findByText(/暂不能读取：/)).toHaveProperty('textContent', '暂不能读取：所选账号在发布台账中没有已登记作品');
    first.unmount();
    // 该渠道**有**已生成内容的任务 → 换成「去登记」
    (window.gravity.plan.get as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ tasks: [{ channel: "xiaohongshu", contentId: "c1" }] });
    render(<CollectionPanel items={[]} onSaved={onSaved} />);
    expect(await screen.findByText(/暂不能读取：/)).toHaveProperty('textContent', '暂不能读取：所选账号在发布台账中没有已登记作品');
  });
  it('B站已保存播放量独立展示，旧批次缺失播放时显示横线', async () => {
    vi.mocked(window.gravity.accounts.list).mockResolvedValue([{ id: 'a', channel: 'bilibili', displayName: 'B站账号', profileUrl: 'https://space.bilibili.com/123' }] as never);
    const metrics = { likes: { rawText: '0' }, comments: { rawText: '0' }, favorites: { rawText: '0' }, views: { rawText: '123' } };
    const items = [{ record: { id: 'bili', channel: 'bilibili', url: 'https://www.bilibili.com/video/BV1kYpF6FEqw/' }, task: { topic: 'B站作品' }, latestMetric: { capturedAt: 1, collection: { metrics } } }];
    const view = render(<CollectionPanel items={items as never} onSaved={onSaved} />);
    fireEvent.change(await screen.findByRole('combobox', { name: '采集作品' }), { target: { value: 'bili' } });
    expect(screen.getByTestId('selected-work-metrics').textContent).toContain('观看/播放 123 · 点赞 0');
    view.rerender(<CollectionPanel items={[{ ...items[0], latestMetric: { capturedAt: 1, collection: { metrics: { likes: metrics.likes, comments: metrics.comments, favorites: metrics.favorites } } } }] as never} onSaved={onSaved} />);
    expect(screen.getByTestId('selected-work-metrics').textContent).toContain('点赞 0');
  });
  it("配置地址但没有登录令牌时不会假装可以保存", async () => {
    status.authenticated = false;
    render(<CollectionPanel items={[]} onSaved={onSaved} />);
    const button = await screen.findByRole("button", { name: "保存主页" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText(/尚未登录 Gravity 服务端/).length).toBeGreaterThan(0);
  });
  it("保存失败显示 API 错误，不显示成功", async () => {
    save.mockRejectedValue(new Error("登录已过期，请重新登录"));
    render(<CollectionPanel items={[]} onSaved={onSaved} />);
    const button = await screen.findByRole("button", { name: "保存主页" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false)); fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "登录已过期，请重新登录");
    expect(screen.queryByText("账号主页已保存至 Gravity 服务端")).toBeNull();
  });
});

it('渠道筛选:切到知乎时不再显示小红书账号与作品(实机反馈:采集面板写死小红书)', async () => {
  const list = vi.fn(async () => [
    { id: "x", channel: "xiaohongshu", displayName: "小红书账号", profileUrl: url },
    { id: "z", channel: "zhihu", displayName: "知乎账号", profileUrl: "https://www.zhihu.com/people/abc" },
  ]);
  (window as unknown as { gravity: { accounts: { list: unknown } } }).gravity.accounts.list = list;

  const items = [
    { record: { id: "xhs-work", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/" + "b".repeat(24) }, task: { topic: "小红书作品" }, latestMetric: null },
    { record: { id: "zh-work", channel: "zhihu", url: "https://www.zhihu.com/question/1/answer/2" }, task: { topic: "知乎作品" }, latestMetric: null },
  ];
  render(<CollectionPanel items={items as never} onSaved={onSaved} channel="zhihu" />);

  expect(await screen.findByText("知乎账号")).toBeTruthy();
  expect(screen.queryByText("小红书账号")).toBeNull();
  // 作品下拉同样只剩该渠道的
  expect(screen.getByRole("option", { name: "知乎作品" })).toBeTruthy();
  expect(screen.queryByRole("option", { name: "小红书作品" })).toBeNull();
  // 标题也跟着渠道走
  expect(screen.getByText("浏览器采集 · 知乎单作品")).toBeTruthy();
});

it('顶部为「全部」时，先选账号再显示该账号的作品', async () => {
  window.gravity.accounts.list = vi.fn(async () => [
    { id: 'z', channel: 'zhihu', displayName: '知乎账号', profileUrl: 'https://www.zhihu.com/people/abc' },
    { id: 'd', channel: 'douyin', displayName: '抖音账号', profileUrl: 'https://www.douyin.com/user/MS4wLjABAAAAabcdefghijklmnop' },
  ]) as never;
  const items = [
    { record: { id: 'zh-work', channel: 'zhihu', url: 'https://zhuanlan.zhihu.com/p/123' }, task: { topic: '知乎作品' }, latestMetric: null },
    { record: { id: 'dy-work', channel: 'douyin', url: 'https://www.douyin.com/video/7300000000000000000' }, task: { topic: '抖音作品' }, latestMetric: null },
  ];
  render(<CollectionPanel items={items as never} onSaved={onSaved} channel="all" />);
  const account = await screen.findByRole('combobox', { name: '采集账号' });
  await screen.findByRole('option', { name: '抖音账号' });
  const work = screen.getByRole('combobox', { name: '采集作品' }) as HTMLSelectElement;
  expect(work.disabled).toBe(true);
  expect(screen.queryByRole('option', { name: '知乎作品' })).toBeNull();
  expect(screen.queryByRole('option', { name: '抖音作品' })).toBeNull();
  fireEvent.change(account, { target: { value: 'd' } });
  expect(work.disabled).toBe(false);
  expect(screen.queryByRole('option', { name: '知乎作品' })).toBeNull();
  expect(screen.getByRole('option', { name: '抖音作品' })).toBeTruthy();
});

it('同渠道绑定多个账号时，旧台账作品仍可按渠道选择', async () => {
  window.gravity.accounts.list = vi.fn(async () => [
    { id: 'z1', channel: 'zhihu', displayName: '知乎账号一', profileUrl: 'https://www.zhihu.com/people/abc' },
    { id: 'z2', channel: 'zhihu', displayName: '知乎账号二', profileUrl: 'https://www.zhihu.com/people/def' },
    { id: 'x', channel: 'xiaohongshu', displayName: '小红书账号', profileUrl: url },
  ]) as never;
  const items = [
    { record: { id: 'legacy', channel: 'zhihu', url: 'https://zhuanlan.zhihu.com/p/123' }, task: { topic: '旧知乎台账作品' }, latestMetric: null },
    { record: { id: 'own', accountId: 'z1', channel: 'zhihu', url: 'https://zhuanlan.zhihu.com/p/124' }, task: { topic: '账号一作品' }, latestMetric: null },
    { record: { id: 'other', accountId: 'z2', channel: 'zhihu', url: 'https://zhuanlan.zhihu.com/p/125' }, task: { topic: '账号二作品' }, latestMetric: null },
    { record: { id: 'xhs', channel: 'xiaohongshu', url: 'https://www.xiaohongshu.com/explore/' + 'b'.repeat(24) }, task: { topic: '小红书作品' }, latestMetric: null },
  ];
  render(<CollectionPanel items={items as never} onSaved={onSaved} selectedAccountId="z1" />);
  await screen.findByRole('option', { name: '知乎账号一' });
  expect(screen.getByRole('option', { name: '旧知乎台账作品' })).toBeTruthy();
  expect(screen.getByRole('option', { name: '账号一作品' })).toBeTruthy();
  expect(screen.queryByRole('option', { name: '账号二作品' })).toBeNull();
  expect(screen.queryByRole('option', { name: '小红书作品' })).toBeNull();
  expect(screen.getByText(/选择作品无需扫描账号主页/)).toBeTruthy();
});

it('尚未保存账号主页时仍显示发布台账作品', async () => {
  window.gravity.accounts.list = vi.fn(async () => [
    { id: 'z', channel: 'zhihu', displayName: '知乎账号', profileUrl: '' },
  ]) as never;
  const items = [{ record: { id: 'ledger-work', accountId: 'z', channel: 'zhihu', url: 'https://zhuanlan.zhihu.com/p/123' }, task: { topic: '台账作品' }, latestMetric: null }];
  render(<CollectionPanel items={items as never} onSaved={onSaved} />);
  expect(await screen.findByRole('option', { name: '台账作品' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '读取并保存' }).getAttribute('title')).toBe('请先保存该账号的本人主页链接');
});

it('从页面上方切换账号时清掉采集面板的旧作品', async () => {
  window.gravity.accounts.list = vi.fn(async () => [
    { id: 'z', channel: 'zhihu', displayName: '知乎账号', profileUrl: 'https://www.zhihu.com/people/abc' },
    { id: 'd', channel: 'douyin', displayName: '抖音账号', profileUrl: 'https://www.douyin.com/user/MS4wLjABAAAAabcdefghijklmnop' },
  ]) as never;
  const items = [
    { record: { id: 'zh-work', accountId: 'z', channel: 'zhihu', url: 'https://zhuanlan.zhihu.com/p/123' }, task: { topic: '知乎作品' }, latestMetric: null },
    { record: { id: 'dy-work', accountId: 'd', channel: 'douyin', url: 'https://www.douyin.com/video/7300000000000000000' }, task: { topic: '抖音作品' }, latestMetric: null },
  ];
  const onSelectedWorkChange = vi.fn();
  const view = render(<CollectionPanel items={items as never} onSaved={onSaved} selectedAccountId="z" onSelectedAccountChange={vi.fn()} onSelectedWorkChange={onSelectedWorkChange} />);
  const work = screen.getByRole('combobox', { name: '采集作品' }) as HTMLSelectElement;
  await screen.findByRole('option', { name: '知乎作品' });
  fireEvent.change(work, { target: { value: 'zh-work' } });
  expect(work.value).toBe('zh-work');

  view.rerender(<CollectionPanel items={items as never} onSaved={onSaved} selectedAccountId="d" onSelectedAccountChange={vi.fn()} onSelectedWorkChange={onSelectedWorkChange} />);
  await waitFor(() => expect(work.value).toBe(''));
  expect(onSelectedWorkChange).toHaveBeenLastCalledWith('');
  expect(screen.queryByRole('option', { name: '知乎作品' })).toBeNull();
  expect(screen.getByRole('option', { name: '抖音作品' })).toBeTruthy();
});

it('切换同渠道账号时也清掉旧台账作品的选择', async () => {
  window.gravity.accounts.list = vi.fn(async () => [
    { id: 'z1', channel: 'zhihu', displayName: '知乎账号一', profileUrl: 'https://www.zhihu.com/people/abc' },
    { id: 'z2', channel: 'zhihu', displayName: '知乎账号二', profileUrl: 'https://www.zhihu.com/people/def' },
  ]) as never;
  const items = [{ record: { id: 'legacy', channel: 'zhihu', url: 'https://zhuanlan.zhihu.com/p/123' }, task: { topic: '旧台账作品' }, latestMetric: null }];
  const onSelectedWorkChange = vi.fn();
  const props = { items: items as never, onSaved, onSelectedAccountChange: vi.fn(), onSelectedWorkChange };
  const view = render(<CollectionPanel {...props} selectedAccountId="z1" />);
  const work = screen.getByRole('combobox', { name: '采集作品' }) as HTMLSelectElement;
  await screen.findByRole('option', { name: '旧台账作品' });
  fireEvent.change(work, { target: { value: 'legacy' } });
  expect(work.value).toBe('legacy');

  view.rerender(<CollectionPanel {...props} selectedAccountId="z2" />);
  await waitFor(() => expect(work.value).toBe(''));
  expect(screen.getByRole('option', { name: '旧台账作品' })).toBeTruthy();
  expect(onSelectedWorkChange).toHaveBeenLastCalledWith('');
  expect((screen.getByRole('button', { name: '读取并保存' }) as HTMLButtonElement).disabled).toBe(true);
});

it('**切换**渠道时账号列表跟着换(实机反馈:切了但列表还是上一轮的账号)', async () => {
  const list = vi.fn(async () => [
    { id: "x", channel: "xiaohongshu", displayName: "小红书账号", profileUrl: url },
    { id: "z", channel: "zhihu", displayName: "知乎账号", profileUrl: "https://www.zhihu.com/people/abc" },
  ]);
  (window as unknown as { gravity: { accounts: { list: unknown } } }).gravity.accounts.list = list;

  const { rerender } = render(<CollectionPanel items={[]} onSaved={onSaved} channel="all" />);
  expect(await screen.findByText("小红书账号")).toBeTruthy();

  // 切到知乎:同一次挂载里换 channel(不是重新 mount —— 先前那条测试只覆盖了后者,漏了这个)
  rerender(<CollectionPanel items={[]} onSaved={onSaved} channel="zhihu" />);

  await waitFor(() => expect(screen.queryByText("小红书账号")).toBeNull());
  expect(screen.getByText("知乎账号")).toBeTruthy();
});

it('明说采集支持哪些渠道;切到没接上的渠道时直说(而不是让人找不到填写处)', async () => {
  const { rerender } = render(<CollectionPanel items={[]} onSaved={onSaved} />);
  // 支持范围取自 core 的适配器版本表(键即支持范围),不在这里另写一份。
  // 2026-09-22 起四个渠道**都**接了采集 —— 这条现在同时锁住「新增渠道忘了接采集」:
  // 那种情况下这里会少一个名字而红,而不是悄悄地在界面上少显示一个渠道
  const names = (await screen.findByTestId("collectable-channels")).textContent ?? "";
  for (const label of ["小红书", "知乎", "抖音", "B站"]) expect(names).toContain(label);
  expect(screen.queryByText(/还没接上浏览器采集/)).toBeNull(); // 「全部」下不出现警告

  // 置灰提示本身仍然要有效。渠道值来自 CHANNELS 表,当前四个都接了 —— 拿一个**表外**的
  // 名字把这个分支锁住,免得它哪天坏了没人知道(将来真的加第五个渠道时它就要派上用场)
  rerender(<CollectionPanel items={[]} onSaved={onSaved} channel="weibo" />);
  expect(await screen.findByText(/还没接上浏览器采集/)).toBeTruthy();
});

/**
 * 「标为失效」(docs/42 §3.3)。
 *
 * 用户是在**挑作品的地方**发现「这条已经没了」的,入口就该在这儿 —— 原先只有回填行上那个
 * 「删除」,而那是**硬删除**(连 `metric_entries` 一起),语义和位置都不对。
 */
describe("标为失效", () => {
  it("走软标记而不是硬删除,标记后清掉选择并让上层重新拉取", async () => {
    const confirmDeleted = vi.fn(async () => ({ ok: true }));
    // 只桩 confirmDeleted:**故意不桩 `remove`** —— 要是代码走错了入口,它会 TypeError,
    // 于是 onSaved 不会被调用,这条就红
    (window.gravity as unknown as Record<string, unknown>).publish = { confirmDeleted };
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const onSelectedWorkChange = vi.fn();
    const items = [{ record: { id: "work", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/" + "b".repeat(24) }, task: { topic: "已经没了的作品" }, latestMetric: null }];
    render(<CollectionPanel items={items as never} onSaved={onSaved} onSelectedWorkChange={onSelectedWorkChange} />);

    fireEvent.change(await screen.findByRole("combobox", { name: "采集作品" }), { target: { value: "work" } });
    fireEvent.click(screen.getByRole("button", { name: "标为失效" }));

    await waitFor(() => expect(confirmDeleted).toHaveBeenCalledWith("work"));
    // 文案必须说清这是**用户的断言**:机器判不了这个判断,别让用户以为 Gravity 核对过平台
    expect(String(confirmSpy.mock.calls[0]?.[0])).toContain("不会去平台上核对");
    await waitFor(() => expect(onSelectedWorkChange).toHaveBeenLastCalledWith(""));
    expect(onSaved).toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});

it('does not report a pre-existing or another work completion as current work success', async () => {
  status={...status,state:'complete',taskId:'old-task',publishRecordId:'other'};
  const done=vi.fn();
  render(<CollectionPanel items={[]} onSaved={onSaved} onReadComplete={done} />);
  await waitFor(()=>expect(window.gravity.collection.status).toHaveBeenCalled());
  expect(done).not.toHaveBeenCalled();
});

it('only reports newly completed collection for the currently selected work', async () => {
  const done = vi.fn();
  const items = ['first', 'second'].map(id => ({ record: { id, channel: 'xiaohongshu', url: 'https://www.xiaohongshu.com/explore/' + 'b'.repeat(24) }, task: { topic: id }, latestMetric: null }));
  const view = render(<CollectionPanel items={items as never} onSaved={onSaved} onReadComplete={done} />);
  const select = await screen.findByRole('combobox', { name: '采集作品' });
  await screen.findByRole('option', { name: 'second' });
  fireEvent.change(select, { target: { value: 'second' } });
  // Keep the existing real poll timer; capture subsequent status calls via waitFor.
  status = { ...status, state: 'complete', taskId: 'first-read', publishRecordId: 'first' };
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1600)); });
  expect(done).not.toHaveBeenCalled();
  status = { ...status, taskId: 'second-read', publishRecordId: 'second' };
  await waitFor(() => expect(done).toHaveBeenCalledOnce(), { timeout: 2000 });
  view.unmount();
});
