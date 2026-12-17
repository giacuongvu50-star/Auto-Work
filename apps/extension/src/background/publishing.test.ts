import { afterEach, expect, it, vi } from "vitest";
import { BrowserPublisher, inspectFailureMessage } from "./publishing";
import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
const douyinAccount = "MS4wLjABAAAAexampleExampleExample-_09";
vi.mock("./douyin-identity", () => ({ observedDouyinCreatorId: () => douyinAccount, waitForDouyinCreatorId: async () => douyinAccount }));
vi.mock("./douyin-self-identity", () => ({ readDouyinSelfIdentity: async () => null }));
const command = (): PublishCommand => ({ jobId: "j", executionId: "e", channel: "xiaohongshu", expectedAccountId: "a".repeat(24), title: "测试", body: "正文", images: [{ name: "a.png", mime: "image/png", size: 12 }] });
it.each(['bilibili','douyin'] as const)('%s手动提交对照只上传填表检查，记录意图后交给用户，不点击或跳走',async channel=>{
  const {runner,events,actions,update,messages}=setup();
  await runner.run({...command(),channel,expectedAccountId:channel==='bilibili'?'12345':douyinAccount,manualSubmit:true});
  expect(actions).toContain('fill');expect(actions).toContain('verify');
  expect(actions).not.toContain('submit');expect(actions).not.toContain('inspect');
  expect(events).toEqual(['uploading','submitting','unknown']);
  expect(messages.at(-1)).toContain('插件没有点击发布');
  expect(update).not.toHaveBeenCalledWith(expect.anything(),expect.objectContaining({url:expect.stringMatching(/upload-manager|content\/manage/)}));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
function setup(rejectCommit = false, inspect?: () => unknown, failFillOnce = false, failAction?: { action?: string; error?: string; transport?: boolean }, submitLands = "https://creator.xiaohongshu.com/publish/success", imageSize = 12) {
  const events: string[] = []; const actions: string[] = []; const messages: string[] = []; const noteUrls: string[] = []; let fillSeen = 0;
  // 标签页的地址跟着 create / update 走 —— `waitForCreatorUrl` 问的就是这个,
  // 桩里不维护它,核对那一趟会在「等地址」上原地卡住(而那正是它该有的行为,见下面的用例)
  let tabUrl = 'about:blank';
  const create = vi.fn(async (options: { url: string }) => { tabUrl = options.url; return { id: 1 }; });
  const update = vi.fn(async (_id: number, options: { url?: string }) => { if (options?.url) tabUrl = options.url; });
  const get = vi.fn(async (id: number) => ({ id, url: tabUrl }));
  vi.stubGlobal("chrome", { runtime: { getManifest: () => ({ version: '0.5.10' }) }, tabs: { create, get, update, sendMessage: async (_id: number, m: any) => {
    if (m.type === "PUBLISH_READY") return true;
    actions.push(m.action);
    // 模拟「填写时页面整页导航」:内容脚本随页面销毁,回复通道断开
    if (m.action === "fill" && failFillOnce && ++fillSeen === 1) throw new Error("message port closed before a response was received");
    // 点完「发布」平台会跳走:提交后落在哪个地址,是核对失败时唯一的实物证据
    // 内容脚本抛错(页面不支持、按钮是灰的、正文没保存…):回复里带的是 error,不是 value
    const broken = failAction?.action ?? "submit";
    if (m.action === broken && failAction?.error) return { error: failAction.error };
    if (m.action === broken && failAction?.transport) throw new Error("message port closed before a response was received");
    if (m.action === "submit") {
      tabUrl = submitLands;
    }
    return { value: m.action === "inspect" ? inspect ? inspect() : { phase: "published", noteUrl: `https://www.xiaohongshu.com/explore/${"b".repeat(24)}` } : true };
  } } });
  const runner = new BrowserPublisher((raw) => {
    const m = raw as any;
    if (m.op === "event") events.push(m.phase);
    if (m.op === "event" && m.message) messages.push(m.message);
    if (m.op === "event" && m.noteUrl) noteUrls.push(m.noteUrl);
    queueMicrotask(() => runner.reply({ id: m.id, error: rejectCommit && m.phase === "submitting" ? "提交回执丢失" : undefined, result: m.op === "image" ? { data: btoa("1".repeat(Math.min(65536, imageSize - m.offset))) } : { phase: m.phase, submittedAt: Date.now() } }));
  });
  return { runner, events, actions, update, get, messages, noteUrls, setTabUrl: (url: string) => { tabUrl = url; } };
}
it("收到服务端许可后才点击一次，回传明确平台结果", async () => {
  const { runner, events, actions } = setup();
  await runner.run(command());
  expect(events).toEqual(["uploading", "submitting", "published"]);
  expect(actions.filter(a => a === "submit")).toHaveLength(1);
});
it("小红书图文上传加就绪等待超过 100 秒时仍等待页面结果，且只提交一次", async () => {
  vi.useFakeTimers();
  const { runner, events, actions } = setup();
  const original = chrome.tabs.sendMessage;
  chrome.tabs.sendMessage = (async (id: number, message: any) => {
    if (message.action === 'fill') await new Promise(resolve => setTimeout(resolve, 110_000));
    return original(id, message);
  }) as typeof chrome.tabs.sendMessage;
  const pending = runner.run(command());
  await vi.advanceTimersByTimeAsync(110_001);
  await pending;
  expect(events).toEqual(['uploading', 'submitting', 'published']);
  expect(actions.filter(action => action === 'submit')).toHaveLength(1);
});

it("大图传输持续回报进度，完成后说明正在等待平台上传", async () => {
  const size = 1024 * 1024 + 1;
  const { runner, events, messages } = setup(false, undefined, false, undefined, undefined, size);
  await runner.run({ ...command(), images: [{ name: "large.png", mime: "image/png", size }], mediaChunkBytes: 65536 });
  expect(events.filter(phase => phase === "uploading").length).toBeGreaterThan(2);
  expect(messages).toContain("传输素材 1/1：99%");
  expect(messages).toContain("素材已传入浏览器，等待平台确认上传并填写内容");
});

it("前一轮尚在执行时回报新任务未启动，不再静默丢弃继续发布", async () => {
  const { runner, events, messages } = setup();
  (runner as unknown as { active: boolean }).active = true;
  await runner.run({ ...command(), executionId: "resumed" });
  expect(events).toContain("needs_action");
  expect(messages.at(-1)).toContain("上一轮发布");
});
it("同一执行命令重复送达时不把正在运行的任务标为需要处理", async () => {
  const { runner, events } = setup();
  (runner as unknown as { active: boolean; running: string }).active = true;
  (runner as unknown as { running: string }).running = "e";
  await runner.run(command());
  expect(events).not.toContain("needs_action");
});
it("知乎配图先建立草稿并等待编辑页，再传输图片和填正文", async () => {
  const draft = "https://zhuanlan.zhihu.com/p/123456/edit";
  const { runner, actions, setTabUrl } = setup(false, undefined, false, undefined, "https://zhuanlan.zhihu.com/p/123456");
  const original = chrome.tabs.sendMessage;
  vi.spyOn(chrome.tabs, "sendMessage").mockImplementation((async (id: number, message: unknown) => {
    const action = (message as { action?: string }).action;
    if (action === "prime") setTabUrl(draft);
    return original(id, message);
  }) as typeof chrome.tabs.sendMessage);
  await runner.run({ ...command(), channel: "zhihu", body: "开头\n[素材:图片]\n结尾" });
  expect(actions.slice(0, 4)).toEqual(["prepare", "prime", "prepare", "image-chunk"]);
  expect(actions.indexOf("fill")).toBeGreaterThan(actions.indexOf("image-end"));
  expect(actions.filter(action => action === "submit")).toHaveLength(1);
});
it("抖音先经创作者首页核对身份，发布页首次未读到时只刷新重试一次", async () => {
  const { runner, actions } = setup();
  const original = chrome.tabs.sendMessage;
  const originalGet = chrome.tabs.get;
  let prepares = 0;
  const reload = vi.fn(async () => {});
  chrome.tabs.reload = reload;
  chrome.tabs.get = (async (id: number) => ({ ...await originalGet(id), status: "complete" })) as typeof chrome.tabs.get;
  vi.spyOn(chrome.tabs, "sendMessage").mockImplementation(async (id: number, message: any) => {
    if (message.action === "prepare" && ++prepares === 1) return { error: "尚未读取到抖音登录身份" };
    return original(id, message);
  });
  await runner.run({ ...command(), channel: "douyin", expectedAccountId: douyinAccount });
  expect(reload).toHaveBeenCalledOnce();
  expect(prepares).toBe(2);
  expect(actions.filter((action) => action === "submit")).toHaveLength(1);
});
it("抖音只核对时先在首页取身份，再等作品管理页脚本", async () => {
  const { runner, events, actions, get } = setup();
  const original = chrome.tabs.sendMessage;
  const readyUrls: string[] = [];
  vi.spyOn(chrome.tabs, "sendMessage").mockImplementation(async (id: number, message: any) => {
    if (message.type === "PUBLISH_READY") readyUrls.push((await get(id)).url);
    return original(id, message);
  });
  await runner.run({ ...command(), channel: "douyin", expectedAccountId: douyinAccount, submittedAt: Date.now(), inspectOnly: true });
  expect(readyUrls).not.toContain("https://creator.douyin.com/creator-micro/home");
  expect(readyUrls).toContain("https://creator.douyin.com/creator-micro/content/manage");
  expect(actions).toEqual(["inspect"]);
  expect(events).toEqual(["published"]);
});
it("提交许可不确定时不点击，也不重试提交", async () => {
  const { runner, events, actions } = setup(true);
  await runner.run(command());
  expect(events).toEqual(["uploading", "submitting", "unknown"]);
  expect(actions).not.toContain("submit");
});
it("恢复任务只核对结果，不填写或提交", async () => {
  const { runner, events, actions } = setup();
  await runner.run({ ...command(), submittedAt: Date.now(), inspectOnly: true });
  expect(actions).toEqual(["inspect"]);
  expect(events).toEqual(["published"]);
});
it('发布后身份延迟就绪会继续核对，只提交一次', async () => {
  vi.useFakeTimers();
  let attempts = 0;
  const { runner, events, actions } = setup(false, () => ++attempts < 3 ? { pending: 'identity' } : { phase: 'published', noteUrl: `https://www.xiaohongshu.com/explore/${'b'.repeat(24)}` });
  const pending = runner.run(command());
  await vi.advanceTimersByTimeAsync(6000); await pending;
  expect(events).toEqual(['uploading', 'submitting', 'published']);
  expect(actions.filter(a => a === 'submit')).toHaveLength(1);
  expect(actions.filter(a => a === 'inspect')).toHaveLength(3);
});
it('导航中消息暂时中断可恢复，恢复任务不提交', async () => {
  vi.useFakeTimers();
  let attempts = 0;
  const { runner, events, actions } = setup(false, () => { if (++attempts === 1) throw new Error('Receiving end does not exist'); return { phase: 'reviewing', noteUrl: `https://www.xiaohongshu.com/explore/${'b'.repeat(24)}` }; });
  const pending = runner.run({ ...command(), submittedAt: Date.now(), inspectOnly: true });
  await vi.advanceTimersByTimeAsync(3000); await pending;
  expect(events).toEqual(['reviewing']); expect(actions).toEqual(['inspect', 'inspect']);
});
it('身份一直未就绪有界退出为待核对，不重新提交', async () => {
  vi.useFakeTimers();
  const { runner, events, actions, messages } = setup(false, () => ({ pending: 'identity' }));
  const pending = runner.run({ ...command(), submittedAt: Date.now(), inspectOnly: true });
  await vi.advanceTimersByTimeAsync(31000); await pending;
  expect(events).toEqual(['unknown']); expect(actions).toEqual(Array(12).fill('inspect'));
  // 身份**真的**没读到才说身份 —— 这一句原先被四种不相干的失败共用
  expect(messages[0]).toContain('笔记管理页的当前账号身份尚未就绪');
});

/**
 * 2026-09-23 实机:用户在 Gravity 看到「笔记管理页的当前账号身份尚未就绪」,
 * 照着这句去查身份 —— 而现场是**列表里根本没有这篇文章**。
 *
 * 四种失败原先都把 `pending` 写成 `identity`(知乎的编辑器页 / 作品页 / 列表页,
 * 抖音的发布页),编排层只有一个值可翻译,于是只能一律说成身份问题。
 * 这条锁的是「说了哪一句」:原因不同,文案就得不同,证据要跟着出来。
 */
it.each([
  [{ pending: 'no-match', detail: '列表里 3 条作品都不包含标题「测试」' }, '没有在笔记管理页找到唯一匹配的作品（列表里 3 条作品都不包含标题「测试」）'],
  [{ pending: 'elsewhere', detail: '标签页还停在知乎编辑器（zhuanlan.zhihu.com/write）' }, '核对标签页没有停在笔记管理页（标签页还停在知乎编辑器'],
  [{ pending: 'identity', detail: '尚未读取到创作者当前账号 ID' }, '笔记管理页的当前账号身份尚未就绪（尚未读取到创作者当前账号 ID）'],
] as const)('核对没结论时按原因与证据说清，不一律说成身份问题：%j', async (result, expected) => {
  vi.useFakeTimers();
  const { runner, events, messages } = setup(false, () => result);
  const pending = runner.run({ ...command(), submittedAt: Date.now(), inspectOnly: true });
  await vi.advanceTimersByTimeAsync(31000); await pending;
  expect(events).toEqual(['unknown']);
  expect(messages[0]).toContain(expected);
  expect(messages[0]).toContain('不要重新发布，不会自动重发');
});

/**
 * `chrome.tabs.update` 回来 **≠** 导航已经发生,而 `ready()` 只问「这一页有没有内容脚本」——
 * 正在被导航离开的旧页面同样会答 true。于是第一次 inspect 打在旧页面上,而旧页的
 * `inspect` 一律返 pending,12 次机会全耗在那儿(2026-09-23 实机)。
 *
 * 这条锁的是:**地址没到就直说**,不空转、也不把「没到」说成身份问题。
 */
it('核对页没打开就停下并说清地址，不空转 12 次', async () => {
  vi.useFakeTimers();
  const { runner, events, actions, messages, setTabUrl } = setup();
  // 现场:标签页还停在发布页(内容脚本在、`ready()` 会答 true),地址从没动过
  setTabUrl('https://creator.xiaohongshu.com/publish/publish');
  vi.spyOn(chrome.tabs, 'create').mockImplementation((async () => ({ id: 1 })) as unknown as typeof chrome.tabs.create);
  const pending = runner.run({ ...command(), submittedAt: Date.now(), inspectOnly: true });
  await vi.advanceTimersByTimeAsync(21000); await pending;
  expect(events).toEqual(['unknown']);
  expect(actions).not.toContain('inspect');
  expect(messages[0]).toContain('标签页没能打开 creator.xiaohongshu.com/new/note-manager');
});

/**
 * 整条消息有**硬上限**:服务端只留 240 字(`extensionPublishRepo` 的 `slice(0, 240)`),
 * 而且是**从结尾截**的 —— 被截掉的正好是「不要重新发布,不会自动重发」。
 *
 * 证据越报越多(落点 + 页面现场),这条线就越要有人盯着:这一条用**最坏情况**去顶上限
 * (最长的地址 + 最长的证据),顶不住了就说明该减证据,而不是让那句警告消失。
 */
it('证据再多也不能把「不要重新发布」挤出 240 字上限', () => {
  const detail = "列表上没有任何作品链接；?type=article 还在；/p/ 链接 0 可见/0 总数；正文开头「内容管理 - 创作中心 - 知乎 - 有问题，就会有答案」；命中「请先登录」；共 37 个链接，如 javascript:void(0)、https://www.zhihu.com；iframe 2 个";
  const message = inspectFailureMessage("zhihu", "0.8.5", { reason: "no-match", detail }, "https://zhuanlan.zhihu.com/p/2086030032510755609?just_published=1");
  expect(message).toContain("不要重新发布，不会自动重发");
  expect(message.length).toBeLessThanOrEqual(240);
  // 落点里的 query 是噪声(知乎会挂 just_published=1、xsec_token 之类),去掉;
  // 但**协议头要留着** —— 用户会把这一串直接粘进「手动补录链接」,少了 https:// 会被判不合法
  expect(message).toContain("提交后落在 https://zhuanlan.zhihu.com/p/2086030032510755609");
});

/**
 * 核对失败时,「提交后落在哪」必须跟着出去。
 *
 * 这一条是 2026-09-23 实机之后补的:插件报「核对不到」,而它其实**知道**提交后落在了
 * `zhuanlan.zhihu.com/p/<id>` —— 那个地址用户拿去浏览器一查就知道发出去没有,也是他
 * 手动补录链接时要填的东西。原先这个信息在核对阶段被丢掉了,那句「核对不到」就成了空话。
 */
it('核对失败时把「提交后落在哪」带出去 —— 那是用户唯一能拿去查的东西', async () => {
  vi.useFakeTimers();
  const { runner, messages } = setup(false, () => ({ pending: 'no-match', detail: '列表里没有这篇' }));
  const pending = runner.run(command());
  await vi.advanceTimersByTimeAsync(40000); await pending;
  expect(messages.at(-1)).toContain('提交后落在 https://creator.xiaohongshu.com/publish/success');
  expect(messages.at(-1)).toContain('列表里没有这篇');
});

/**
 * `submit` 上的真错误**不能吞**。
 *
 * 那句 `.catch(() => {})` 是给「点完发布整页跳转、回复通道断掉」写的 —— 可它把真错误
 * 一起吞了:灰按钮、正文没保存、账号不一致,全都表现成「点了、什么都没发生」,然后继续
 * 等 30 秒地址栏,报一句「未确认平台已接收提交」(2026-09-23 实机:停在
 * `…/p/<id>/edit`,文章其实只是草稿)。
 *
 * 更直接的证据是:**上一轮刚加的「按钮是灰的」那句诊断就是这么消失的** —— 写对了,
 * 却永远到不了用户眼前。
 */
it("提交阶段的真错误要说出来，不能被「导航中断」那个 catch 吞掉", async () => {
  const { runner, events, messages } = setup(false, undefined, false, { error: "知乎的「发布」按钮是灰的（不可点），已停止；请手动发布这一篇" });
  await runner.run(command());
  expect(events).toEqual(["uploading", "submitting", "unknown"]);
  expect(messages.at(-1)).toContain("「发布」按钮是灰的");
  expect(messages.at(-1)).not.toContain("未确认平台已接收提交");
});
it("小红书点击后仍留在编辑页时说明人工核对与详情页补录路径", async () => {
  vi.useFakeTimers();
  const { runner, events, actions, messages } = setup(false, undefined, false, undefined, "https://creator.xiaohongshu.com/publish/publish?from=tab_switch");
  const sendMessage = chrome.tabs.sendMessage;
  vi.spyOn(chrome.tabs, "sendMessage").mockImplementation((async (id: number, message: unknown) =>
    (message as { action?: string }).action === "submission" ? { value: false } : sendMessage(id, message)) as typeof chrome.tabs.sendMessage);
  const pending = runner.run(command());
  await vi.advanceTimersByTimeAsync(190_000); await pending;
  expect(actions.filter(action => action === "submit")).toHaveLength(1);
  expect(events.at(-1)).toBe("unknown");
  expect(messages.at(-1)).toContain("含审核中");
  expect(messages.at(-1)).toContain("勿重复点击发布");
  expect(messages.at(-1)).not.toContain("手动点一次发布");
  expect(messages.at(-1)).toContain("核对已提交作品（不会重发）");
});

/**
 * **先验再要许可**:验不过就停在「需要处理」,不写 submittedAt。
 *
 * 许可(`submitting` 事件)一旦发出,服务端就把这次发布记成「可能已经提交出去了」——
 * 任务卡在队列里、面板的发布按钮变灰、**必须先删掉才能重试**。而「点不了」这件事是可以
 * 提前发现的:2026-09-23 实机连着三轮都在为「压根没点下去」删 job。
 */
it("点之前验不过就不要许可 —— 任务不写 submittedAt，不用先删再发", async () => {
  const { runner, events, actions, messages } = setup(false, undefined, false, { action: "verify", error: "当前页面不支持发布(https://zhuanlan.zhihu.com);请确认打开的是对应渠道的创作页" });
  await runner.run(command());
  expect(events).toEqual(["uploading", "needs_action"]);
  expect(actions).toContain("verify");
  expect(actions).not.toContain("submit");
  expect(messages.at(-1)).toContain("当前页面不支持发布");
});

/** 而「导航中断」那一类**仍然要吞** —— 点完发布本来就会跳页,不跳才不正常 */
it("提交时通道中断是预期的，照旧往下核对", async () => {
  const { runner, events, actions } = setup(false, undefined, false, { transport: true });
  await runner.run(command());
  expect(events).toEqual(["uploading", "submitting", "published"]);
  expect(actions.filter((a) => a === "submit")).toHaveLength(1);
});

/**
 * 知乎:落点 `/p/<id>` **本身就是回执**,不再去读那个读不到的列表。
 *
 * 2026-09-23 实机:那个账号的内容管理页永远是空的(用户自己看也是空的),列表核对永远
 * 走不通 —— 文章明明发出去了(未登录窗口能读到标题正文),Gravity 里却永远停在
 * 「结果待确认」。判据与理由见 `creatorTab.ts` 的 `publishedUrlFrom`。
 */
it("知乎落点 /p/<id> 直接记已发布，不再跳列表核对", async () => {
  const landed = "https://zhuanlan.zhihu.com/p/2086108662800578313";
  const { runner, events, actions, messages, noteUrls } = setup(false, undefined, false, undefined, landed);
  await runner.run({ ...command(), channel: "zhihu", images: [] });
  expect(events).toEqual(["uploading", "submitting", "published"]);
  expect(actions).not.toContain("inspect");                            // 没去列表
  expect(noteUrls).toEqual([landed]);                                   // 链接跟着回执一起出去
  // 文案在 2026-09-23 改过:从「按提交后落到的作品页认定」改成「按落点认定。话题是否生效、
  // 图片是否传全未经核对…」—— 加了「没核对什么」。这里只钉「按落点认定」这个判据没丢;
  // 「成功提示必须写清没核对的两项」由 publishing.contract.test.ts 单独钉。
  expect(messages.at(-1)).toContain("按落点认定");
});

/** 草稿页(`/p/<id>/edit`)不是回执 —— 落在那儿时仍按老路走列表核对 */
it("知乎落在草稿页时不短路，仍去列表核对", async () => {
  const draft = "https://zhuanlan.zhihu.com/p/2086108662800578313/edit";
  const { runner, actions } = setup(false, undefined, false, undefined, draft);
  await runner.run({ ...command(), channel: "zhihu", title: "测试", images: [] });
  expect(actions).toContain("inspect");
});

/**
 * 落点里的「刚发布」标记 —— **只做正向证据**。
 *
 * 2026-09-23 实机当场证伪过一版写法:先写成「没有标记 = 多半没真的发出去」,而下一篇
 * **确实发出去了**(作者视角能正常打开)的文章,地址里同样没有这个标记。
 * 「没看到」不等于「没有」—— 与 `docs/39 §8` 里那条「列表读不到不构成『已删除』的证据」
 * 是同一条纪律。所以:有标记就说出来,没有就**闭嘴**。
 */
it("落点带平台的「刚发布」标记时说出来", () => {
  const message = inspectFailureMessage("zhihu", "0.8.11", { reason: "no-match", detail: "列表里没有这篇" }, "https://zhuanlan.zhihu.com/p/123?just_published=1");
  expect(message).toContain("（平台打了「刚发布」标记）");
});

it("没有标记时不表态 —— 缺席不是反证", () => {
  const message = inspectFailureMessage("zhihu", "0.8.11", { reason: "no-match", detail: "列表里没有这篇" }, "https://zhuanlan.zhihu.com/p/123");
  expect(message).toContain("提交后落在 https://zhuanlan.zhihu.com/p/123；");
  expect(message).not.toContain("标记");
  expect(message).not.toContain("没真的发出去");
});

/** 没有这个标记可判的渠道(小红书/抖音)不表态 —— 别编一个「没打标记」出来吓人 */
it("该渠道没有「刚发布」标记可判时不表态", () => {
  const message = inspectFailureMessage("xiaohongshu", "0.8.6", { reason: "no-match", detail: "列表里没有这篇" }, "https://creator.xiaohongshu.com/publish/success");
  expect(message).not.toContain("标记");
});

/**
 * **发布前也要等地址真的到位** —— 不只是核对那趟。
 *
 * 2026-09-23 实机:用户浏览器里开着刚发布的那篇文章,重新发布时标签页被复用、导航到
 * `/write`,而 `ready()` 问了**旧页面**(它也认自己的地址)并得到「就绪」,`prepare` 于
 * 是打在旧页面上,报「这是已发布的作品页,不能在这里发布」—— 看上去像发布入口不对,
 * 其实是页面还没换过来。
 */
it("地址还没换到发布页时不发任何动作，换过来了才开始", async () => {
  vi.useFakeTimers();
  const { runner, actions, setTabUrl } = setup();
  // 旧页面:同一个域、别的地址(内容脚本在,`ready()` 会答 true)
  setTabUrl("https://creator.xiaohongshu.com/new/note-manager");
  vi.spyOn(chrome.tabs, "create").mockImplementation((async () => ({ id: 1 })) as unknown as typeof chrome.tabs.create);

  const pending = runner.run(command());
  await vi.advanceTimersByTimeAsync(3000);
  expect(actions).toEqual([]);            // 还在旧页上 —— 一个动作都不许发

  setTabUrl("https://creator.xiaohongshu.com/publish/publish");
  await vi.advanceTimersByTimeAsync(1000);
  expect(actions[0]).toBe("prepare");     // 地址到位之后才开始
  await vi.advanceTimersByTimeAsync(5000); await pending;
});

/** 地址到了才往下走 —— 桩里维护的标签地址停在发布页时,上面那条会红;跳到列表页后这条会绿 */
it('核对页地址到位后照常核对', async () => {
  const { runner, events, actions } = setup();
  await runner.run({ ...command(), submittedAt: Date.now(), inspectOnly: true });
  expect(events).toEqual(['published']);
  expect(actions).toEqual(['inspect']);
});
it('无详情链接的审核回执正常上报，核对流程不重新提交', async () => {
  const { runner, events, actions } = setup(false, () => ({ phase: 'reviewing', message: '审核中' }));
  await runner.run({ ...command(), submittedAt: Date.now(), inspectOnly: true });
  expect(events).toEqual(['reviewing']);
  expect(actions).toEqual(['inspect']);
});
it.each([
  ['Receiving end does not exist', '页面脚本未连接'],
  ['No tab with id: 1', '核对标签页已关闭'],
  ['The message port closed before a response was received.', '页面消息通道中断'],
])('保留页面连接错误类型并标记实际插件版本：%s', async (error, expected) => {
  vi.useFakeTimers();
  const { runner, events, actions, messages } = setup(false, () => { throw new Error(error); });
  const pending = runner.run({ ...command(), submittedAt: Date.now(), inspectOnly: true });
  await vi.advanceTimersByTimeAsync(31000); await pending;
  expect(events).toEqual(['unknown']);
  expect(messages[0]).toContain('[插件 0.5.10]');
  expect(messages[0]).toContain(expected);
  expect(actions).not.toContain('submit');
});
it('响应超时不混同为脚本未连接', async () => {
  vi.useFakeTimers();
  const { runner, messages } = setup();
  const original = chrome.tabs.sendMessage;
  vi.spyOn(chrome.tabs, 'sendMessage').mockImplementation(((tabId: number, message: any) => message.action === 'inspect' ? new Promise(() => {}) : original(tabId, message)) as any);
  const pending = runner.run({ ...command(), submittedAt: Date.now(), inspectOnly: true });
  await vi.advanceTimersByTimeAsync(271000); await pending;
  expect(messages[0]).toContain('页面响应超时');
});

/**
 * 有的渠道**填到一半会整页导航**(知乎写完标题就跳 /p/<id>/edit),内容脚本随之销毁、
 * 回复通道断开 —— 表现是「页面消息通道中断」,而**正文压根没填进去**。
 *
 * 这条锁的是补填逻辑:重来一轮(重新 ready + prepare + fill),而且**提交仍然只点一次**。
 */
it("填写时页面整页跳转(通道中断)会重新准备并补填,提交仍只点一次", async () => {
  const { runner, events, actions } = setup(false, undefined, true);
  await runner.run({ ...command(), images: [] });
  expect(actions.filter(a => a === "fill")).toHaveLength(2);
  // 第二次填之前必须重新 prepare —— 新页面的内容脚本状态是干净的
  expect(actions.lastIndexOf("prepare")).toBeGreaterThan(actions.indexOf("fill"));
  expect(actions.filter(a => a === "submit")).toHaveLength(1);
  expect(events).toEqual(["uploading", "submitting", "published"]);
});

/**
 * 取消:没有在跑的那一趟**不假装能取消**(2026-09-24,docs/41 §3.7)。
 * 真正要紧的那道闸在 `run()` 里 —— 阶段边界检查 + 提交前最后一次检查;那条路只有在真实
 * 发布流程里才走得到(见 docs/41 §8 的真机清单)。
 */
it("取消:没有在跑的发布如实拒绝", () => {
  const publisher = new BrowserPublisher(() => {});
  expect(publisher.cancel("e")).toEqual({ ok: false, reason: "这一趟发布已经不在跑了" });
});

it("后台核对已删除的审核笔记时更新未知结果，不上传、不提交、不抢占当前页", async () => {
  vi.useFakeTimers();
  const s=setup(false,()=>null);
  const remove=vi.fn(async()=>{});
  Object.assign(chrome,{windows:{create:vi.fn(async(options:any)=>{s.setTabUrl(options.url);return {id:9};}),remove}});
  chrome.tabs.query=vi.fn(async(options:any)=>options.windowId ? [{id:1,url:"https://creator.xiaohongshu.com/new/note-manager"}] : [{id:2,active:true,url:"https://creator.xiaohongshu.com/publish/publish"}]) as typeof chrome.tabs.query;
  const pending=s.runner.run({...command(),submittedAt:1,inspectOnly:true,backgroundInspect:true});
  await vi.advanceTimersByTimeAsync(40_000);await pending;
  expect(s.events).toEqual(["unknown"]);
  expect(s.messages.at(-1)).toContain("可能已删除");
  expect(s.actions).not.toContain("submit");expect(s.actions).not.toContain("fill");
  expect(chrome.windows.create).toHaveBeenCalledWith(expect.objectContaining({focused:false,state:"minimized"}));
  expect(s.update).not.toHaveBeenCalled();expect(remove).toHaveBeenCalledWith(9);
});

it("B站筛选暂时断连后继续只读核对，审核中不误报成功", async () => {
  vi.useFakeTimers();
  const url = "https://www.bilibili.com/video/BV1kYpF6FEqw/";
  const { runner, events, actions, noteUrls } = setup(false, () => ({ phase: "reviewing", noteUrl: url }), false, undefined, "https://member.bilibili.com/platform/upload/video/frame");
  const original = chrome.tabs.sendMessage;
  let filters = 0;
  chrome.tabs.sendMessage = (async (id: number, message: any) => {
    if (message.action === "receipt-filter" && ++filters === 1) throw new Error("message port closed");
    return original(id, message);
  }) as typeof chrome.tabs.sendMessage;
  const pending = runner.run({ ...command(), channel: "bilibili", expectedAccountId: "12345", images: [] });
  await vi.advanceTimersByTimeAsync(10_000);
  await pending;
  expect(filters).toBe(2);
  expect(events.at(-1)).toBe("reviewing");
  expect(events).not.toContain("published");
  expect(actions.filter(action => action === "submit")).toHaveLength(1);
  expect(noteUrls).toEqual([url]);
});

it("B站提交未确认且仍在投稿页时保留短信验证现场，绝不重复投稿", async () => {
  vi.useFakeTimers();
  const { runner, events, actions } = setup(false, () => ({ phase: "reviewing" }), false, undefined, "https://member.bilibili.com/platform/upload/video/frame");
  const original = chrome.tabs.sendMessage;
  chrome.tabs.sendMessage = (async (id: number, message: any) => message.action === "submission" ? { value: false } : original(id, message)) as typeof chrome.tabs.sendMessage;
  const pending = runner.run({ ...command(), channel: "bilibili", expectedAccountId: "12345", images: [] });
  await vi.advanceTimersByTimeAsync(190_000);
  await pending;
  expect(events.at(-1)).toBe("unknown");
  expect(actions).not.toContain("receipt-filter");
  expect(chrome.tabs.update).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ url: expect.stringContaining('upload-manager') }));
  expect(actions.filter(action => action === "submit")).toHaveLength(1);
});

it("B站无人操作核对不会上传素材或再点投稿", async () => {
  vi.useFakeTimers();
  const { runner, events, actions } = setup(false, () => ({ phase: "published", noteUrl: "https://www.bilibili.com/video/BV1kYpF6FEqw/" }));
  const pending = runner.run({ ...command(), channel: "bilibili", expectedAccountId: "12345", images: [], inspectOnly: true, submittedAt: Date.now() });
  await vi.advanceTimersByTimeAsync(5000);
  await pending;
  expect(events).toEqual(["published"]);
  expect(actions).not.toContain("submit");
  expect(actions).not.toContain("fill");
  expect(actions).not.toContain("image-chunk");
});

it.each(['upload', 'publish', 'post/video', 'publish-media'])('抖音未识别验证且停在%s时，超时也不覆盖投稿现场', async path => {
  vi.useFakeTimers();
  const url = `https://creator.douyin.com/creator-micro/content/${path}`;
  const { runner, events, actions, update, messages } = setup(false, () => ({ pending: 'elsewhere', detail: '仍在编辑页' }), false, undefined, url);
  const original = chrome.tabs.sendMessage;
  chrome.tabs.sendMessage = (async (id: number, message: any) => {
    // 验证框在跨域 iframe 或内容脚本暂不可用时，不能依赖提示文字保护现场。
    if (message.action === 'interruption') throw new Error('message port closed before a response was received');
    return original(id, message);
  }) as typeof chrome.tabs.sendMessage;
  const pending = runner.run({ ...command(), channel: 'douyin', expectedAccountId: douyinAccount, images: [] });
  await vi.advanceTimersByTimeAsync(190_000);
  await pending;
  expect(events.at(-1)).toBe('unknown');
  expect(messages.at(-1)).toContain('已保留投稿页面');
  expect(actions.filter(action => action === 'submit')).toHaveLength(1);
  expect(update).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ url: expect.stringContaining('/content/manage') }));
  expect((await chrome.tabs.get(1)).url).toBe(url);
});

it.each(['bilibili', 'douyin'] as const)('%s提交后出现安全验证立即保留现场，不继续核对或重发', async channel => {
  const { runner, events, actions, update, messages } = setup(false, undefined, false, undefined,
    channel === 'bilibili' ? 'https://member.bilibili.com/platform/upload/video/frame' : 'https://creator.douyin.com/creator-micro/content/post/video');
  const original = chrome.tabs.sendMessage;
  chrome.tabs.sendMessage = (async (id: number, message: any) => message.action === 'interruption'
    ? { value: '平台要求安全验证，已保留当前页面' } : original(id, message)) as typeof chrome.tabs.sendMessage;
  await runner.run({ ...command(), channel, expectedAccountId: channel === 'bilibili' ? '12345' : douyinAccount, images: [] });
  expect(events.at(-1)).toBe('unknown');
  expect(messages.at(-1)).toContain('安全验证');
  expect(actions.filter(action => action === 'submit')).toHaveLength(1);
  expect(actions).not.toContain('inspect');
  expect(update).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ url: expect.stringMatching(/upload-manager|content\/manage/) }));
});

it.each(['bilibili', 'douyin'] as const)('%s验证后后台只读核对回写原任务，关闭临时窗口且不操作原验证页', async channel => {
  vi.useFakeTimers();
  const {runner,events,actions,update,setTabUrl}=setup(false,()=>({phase:'reviewing'}));
  const remove=vi.fn(async()=>{});
  Object.assign(chrome, { windows: {create:vi.fn(async(options:{url:string})=>{setTabUrl(options.url);return {id:77};}),remove} });
  Object.assign(chrome.tabs, {query:vi.fn(async()=>[{id:1}])});
  const pending=runner.run({...command(),channel,expectedAccountId:channel==='bilibili'?'12345':douyinAccount,images:[],inspectOnly:true,backgroundInspect:true,submittedAt:Date.now()});
  await vi.advanceTimersByTimeAsync(10_000);await pending;
  expect(events).toEqual(['reviewing']);
  expect(actions).toContain('inspect');
  for(const action of ['prepare','fill','submit','image-chunk']) expect(actions).not.toContain(action);
  expect(remove).toHaveBeenCalledWith(77);
  expect(update.mock.calls.every(([id])=>id===1)).toBe(true);
});
