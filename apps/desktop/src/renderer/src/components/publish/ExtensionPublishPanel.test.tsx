// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { ExtensionPublishPanel } from "./ExtensionPublishPanel";
const variant = { id: "v", title: "标题", body: "正文", hashtags: [] };
let publish: ReturnType<typeof vi.fn>, capture: ReturnType<typeof vi.fn>;
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: vi.fn(function (this: HTMLDialogElement) { this.setAttribute("open", ""); }) });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: vi.fn(function (this: HTMLDialogElement) { this.removeAttribute("open"); }) });
  publish = vi.fn(() => new Promise(() => {}));
  capture = vi.fn(async () => ({ status: "saved", url: "https://www.xiaohongshu.com/explore/" + "b".repeat(24), message: "作品已保存" }));
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    accounts: { list: async () => [{ id: "a", channel: "xiaohongshu", displayName: "本人" }] },
    assets: { list: async () => [{ id: "img", type: "image", title: "图片", filePath: "/image.png" }] },
    collection: { status: async () => ({ online: true, pairCode: "pair" }) },
    publish: { videoVersion: async ()=>'a'.repeat(64), confirmVideo:vi.fn(async()=>{}), listJobs: async () => [], viaExtension: publish, captureFromBrowser: capture, enqueue: vi.fn(async () => ({})) },
    // 「排进自动发布」那条要知道该渠道的开关开着没有 —— 默认开着,免得所有老用例都多一句
    // 「排进去也不会马上发」的提示
    autoPublish: { get: async () => ({ enabledByChannel: { xiaohongshu: true, zhihu: true } }) },
  } });
});
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });
async function approveVideo() {
  const input = await screen.findByLabelText("我已核对成片，符合本次预期和制作要求") as HTMLInputElement;
  await waitFor(() => expect(input.disabled).toBe(false));
  if (!input.checked) fireEvent.click(input);
}
it("B站未完成无人值守验收时只保留交互发布，历史开关不能开放入队", async () => {
  Object.assign(window.gravity.accounts, { list: async () => [{ id: "b", channel: "bilibili", displayName: "B站账号" }] });
  Object.assign(window.gravity.autoPublish, { get: async () => ({ enabledByChannel: { bilibili: true } }) });
  render(<ExtensionPublishPanel taskId="t" channel="bilibili" variant={variant as never} />);
  await screen.findByText("B站账号");
  expect(screen.queryByRole("button", { name: "确认加入自动发布队列" })).toBeNull();
  expect(screen.getByRole("button", { name: "发布到B站" })).toBeTruthy();
  expect(window.gravity.publish.enqueue).not.toHaveBeenCalled();
});
it("B站选择任务视频后使用推荐字段，并保留用户修改的声明和独立标签", async () => {
  Object.assign(window.gravity.accounts, { list: async () => [{ id: "b", channel: "bilibili", displayName: "B站账号" }] });
  Object.assign(window.gravity.assets, { list: async () => [{ id: "vid", kind: "generated", taskId: "t", type: "video", title: "测试视频", filePath: "/video.mp4" }] });
  render(<ExtensionPublishPanel taskId="t" channel="bilibili" variant={{ ...variant, hashtags: ["软件测试"] } as never} />);
  await screen.findByText("B站账号");
  expect(screen.queryByRole("radio", { name: "图文" })).toBeNull();
  expect(screen.queryByRole("option", { name: "内容为转载" })).toBeNull();
  fireEvent.change(screen.getByRole("combobox", { name: "发布账号" }), { target: { value: "b" } });
  fireEvent.click(screen.getByRole("radio", { name: "测试视频" }));
  const button = screen.getByRole("button", { name: "发布到B站" }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.change(screen.getByRole("combobox", { name: "B站分区" }), { target: { value: "科技数码" } });
  expect(button.disabled).toBe(true);
  fireEvent.change(screen.getByRole("combobox", { name: "创作声明" }), { target: { value: "内容无需标注" } });
  await approveVideo();
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  await waitFor(() => expect(publish).toHaveBeenCalledWith(expect.objectContaining({
    taskId: "t", accountId: "b", payload: expect.objectContaining({
      body: "正文", hashtags: ["软件测试"], videoPath: "/video.mp4", coverPaths: [],
      bilibili: { category: "科技数码", declaration: "内容无需标注" },
    }),
  })));
});
it("抖音视频方案默认选中视频素材，画面计划不作为配文", async () => {
  Object.assign(window.gravity.accounts, { list: async () => [{ id: "d", channel: "douyin", displayName: "抖音账号" }] });
  Object.assign(window.gravity.assets, { list: async () => [{ id: "vid", kind: "generated", taskId: "t", type: "video", title: "短视频", filePath: "/video.mp4" }] });
  render(<ExtensionPublishPanel taskId="t" channel="douyin" variant={{ ...variant, body: "", mediaKind: "video", mediaPlan: ["开场画面", "收尾画面"] } as never} />);
  await screen.findByText("抖音账号");
  expect((screen.getByRole("radio", { name: "视频" }) as HTMLInputElement).checked).toBe(true);
  expect(screen.getByText("选择视频（单选）")).toBeTruthy();
  expect(screen.getByText(/配文可留空/)).toBeTruthy();
});
it("已发布任务刷新父组件记录时不会反复清空并重载发布助手", async () => {
  const job = { id: "published-job", taskId: "t", accountId: "a", publishRecordId: "record", payload: { variantId: "v", title: "标题", extension: { phase: "published" } } };
  const listJobs = vi.fn(async () => [job]);
  const recorded = vi.fn();
  Object.assign(window.gravity.publish, { listJobs });
  function Parent() {
    const [records, setRecords] = useState([{ id: "record", taskId: "t", channel: "xiaohongshu", publishedAt: 1 }]);
    return <ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} records={records as never} onRecorded={() => {
      recorded();
      setRecords(current => [...current]);
    }} />;
  }
  render(<Parent />);
  await waitFor(() => expect(recorded).toHaveBeenCalledOnce());
  expect(listJobs).toHaveBeenCalledOnce();
  expect(screen.getByText(/当前记录：标题/)).toBeTruthy();
});
it('同一任务不同文案版本的多次发布明确选择记录，读取详情页只关联所选任务', async () => {
  const old = { id: 'old', taskId: 't', accountId: 'a', payload: { variantId: 'v', title: '旧文章', extension: { submittedAt: 1, phase: 'unknown' } } };
  const newer = { ...old, id: 'new', payload: { ...old.payload, variantId: 'another-variant', title: '新文章', extension: { submittedAt: 2, phase: 'reviewing' } } };
  const inspect = vi.fn(async () => newer);
  Object.assign(window.gravity.publish, { listJobs: async () => [old, newer], inspectExtension: inspect, getExtension: async () => newer });
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} />);
  fireEvent.change(await screen.findByRole('combobox', { name: '发布记录' }), { target: { value: 'new' } });
  expect(screen.getByText(/当前记录：新文章/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '读取已提交作品链接' }));
  await waitFor(() => expect(capture).toHaveBeenCalledWith(expect.objectContaining({ jobId: 'new', variantId: 'another-variant' })));
  expect(inspect).not.toHaveBeenCalled(); expect(publish).not.toHaveBeenCalled();
});
it('已提交任务可从当前作品详情页补录，不会重新发布', async () => {
  const job = { id: 'j', taskId: 't', accountId: 'a', payload: { variantId: 'v', extension: { submittedAt: 1, phase: 'unknown' } } };
  const inspect = vi.fn(async () => job);
  Object.assign(window.gravity.publish, { listJobs: async () => [job], inspectExtension: inspect, getExtension: async () => job });
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} />);
  const button = await screen.findByRole('button', { name: '读取已提交作品链接' });
  fireEvent.click(button);
  await waitFor(() => expect(capture).toHaveBeenCalledWith(expect.objectContaining({ jobId: 'j', taskId: 't' })));
  expect(inspect).not.toHaveBeenCalled(); expect(publish).not.toHaveBeenCalled();
  expect((screen.getByRole('button', {name:'发布到小红书'}) as HTMLButtonElement).disabled).toBe(true);
});
it('已提交任务取消账号选择后禁止读取详情页，不发送空账号参数', async () => {
  const job = { id: 'j', taskId: 't', accountId: 'a', payload: { variantId: 'v', extension: { submittedAt: 1, phase: 'unknown' } } };
  Object.assign(window.gravity.publish, { listJobs: async () => [job] });
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} />);
  const button = await screen.findByRole('button', { name: '读取已提交作品链接' }) as HTMLButtonElement;
  fireEvent.change(screen.getByRole('combobox', { name: '发布账号' }), { target: { value: '' } });
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(capture).not.toHaveBeenCalled();
});
it("请求尚未返回时也显示明确进度", async () => {
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} />);
  await screen.findByText("本人");
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("checkbox"));
  const button = screen.getByRole("button", { name: "发布到小红书" });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
  expect(await screen.findByText("正在向 Gravity 提交操作，请等待任务状态…")).toBeTruthy();
  expect(publish).toHaveBeenCalledOnce();
});
it("手动发布后无需选择图片或输入链接即可读取，并刷新父组件", async () => {
  const recorded = vi.fn();
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} onRecorded={recorded} />);
  await screen.findByText("本人");
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "从浏览器读取作品" }));
  expect(await screen.findByText("作品已保存")).toBeTruthy();
  expect(capture).toHaveBeenCalledWith({ taskId: "t", accountId: "a", variantId: "v" });
  expect(recorded).toHaveBeenCalledOnce(); expect(publish).not.toHaveBeenCalled();
});
it("旧作品确认删除后，自动重发与手动读取都携带同一旧记录关联", async () => {
  const old = { id: "old-job", taskId: "t", accountId: "a", publishRecordId: "old-record", payload: { variantId: "v", title: "标题", extension: { submittedAt: 1, phase: "published" } } };
  Object.assign(window.gravity.publish, { listJobs: async () => [old] });
  const records = [{ id: "old-record", taskId: "t", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/old", publishedAt: 1, deletedAt: 2 }];
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} records={records as never} />);
  await screen.findByText("本人");
  fireEvent.change(screen.getByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "关联本次重新发布" }));
  await waitFor(() => expect(capture).toHaveBeenCalledWith({ taskId: "t", accountId: "a", variantId: "v", replacesRecordId: "old-record" }));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "重新发布到小红书" }));
  await waitFor(() => expect(publish).toHaveBeenCalledWith(expect.objectContaining({ taskId: "t", accountId: "a", replacesRecordId: "old-record" })));
});
it("重新发布命中未提交完成的旧任务时直接继续，不再创建后静默停住", async () => {
  const pending = { id: "retry-job", taskId: "t", accountId: "a", payload: { variantId: "v", title: "标题", replacesRecordId: "old-record", extension: { phase: "needs_action" } } };
  const resumed = { ...pending, payload: { ...pending.payload, extension: { phase: "preparing" } } };
  const resumeExtension = vi.fn(async () => resumed);
  Object.assign(window.gravity.publish, { listJobs: async () => [pending], resumeExtension });
  const records = [{ id: "old-record", taskId: "t", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/old", publishedAt: 1, deletedAt: 2 }];
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} records={records as never} />);
  await screen.findByText("本人");
  fireEvent.change(screen.getByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  // **不选配图**:继续的是服务端存着的那份 payload,配图用不上 —— 按钮不该拿它当门槛。
  // (重开任务后选择会被重置,若还要求配图,这条路会直接灰着且没有理由可看。)
  const button = await screen.findByRole("button", { name: "继续上次未完成的发布" });
  expect((button as HTMLButtonElement).disabled, "继续已有任务不该要求先选配图").toBe(false);
  fireEvent.click(button);
  await waitFor(() => expect(resumeExtension).toHaveBeenCalledWith("retry-job"));
  expect(publish).not.toHaveBeenCalled();
});
it("原作品仍有效时禁止重发，但可从浏览器幂等核对同一作品链接", async () => {
  const records = [{ id: "live", taskId: "t", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/live", publishedAt: 1 }];
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} records={records as never} />);
  await screen.findByText("本人");
  fireEvent.click(screen.getByRole("checkbox"));
  expect((screen.getByRole("button", { name: "发布到小红书" }) as HTMLButtonElement).disabled).toBe(true);
  const recheck = screen.getByRole("button", { name: "核对已发布作品链接" }) as HTMLButtonElement;
  expect(recheck.disabled).toBe(false);
  fireEvent.click(recheck);
  await waitFor(() => expect(capture).toHaveBeenCalledWith({ taskId: "t", accountId: "a", variantId: "v" }));
  expect(await screen.findByText(/未新增发布记录/)).toBeTruthy();
  expect(publish).not.toHaveBeenCalled();
});
it("原作品仍有效时不允许直接发布，但读取保持可用（读取后当场确认替换）", async () => {
  const records = [{ id: "live", taskId: "t", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/live", publishedAt: 1 }];
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} records={records as never} />);
  await screen.findByText("本人");
  fireEvent.change(screen.getByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  expect((screen.getByRole("button", { name: "发布到小红书" }) as HTMLButtonElement).disabled).toBe(true);
  // 合并后按钮文案是「核对已发布作品链接」(已有有效记录时的那条分支),语义不变:读取保持可用
  expect((screen.getByRole("button", { name: "核对已发布作品链接" }) as HTMLButtonElement).disabled).toBe(false);
});
it("核对已有作品时用**记录里记的那一版**,不是屏幕上当前选中的那一版", async () => {
  // 这条钉的是真机上撞到的那个 400:一个任务一次生成 2~3 个方案,用户发的是别的那一版,
  // 回来时界面停在默认的第 1 版(`variant` = "v"),核对就拿着第 1 版的标题去比对已发布
  // 的作品,服务端按 variantId 取标题取到的是另一版 →「作品身份、标题或链接与当前任务不符」。
  // 记录自己记住了当初发的是哪一版,就以它为准。
  const records = [{ id: "live", taskId: "t", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/live", publishedAt: 1, variantId: "发出去的那一版" }];
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} records={records as never} />);
  await screen.findByText("本人");
  const recheck = await screen.findByRole("button", { name: "核对已发布作品链接" }) as HTMLButtonElement;
  await waitFor(() => expect(recheck.disabled).toBe(false));
  fireEvent.click(recheck);
  await waitFor(() => expect(capture).toHaveBeenCalledWith({ taskId: "t", accountId: "a", variantId: "发出去的那一版" }));
});
it("老记录没有 variantId 时退回发布任务里存的那一版,仍不是屏幕上那一版", async () => {
  const job = { id: "published-job", taskId: "t", accountId: "a", publishRecordId: "live", payload: { variantId: "发出去的那一版", title: "原发布标题", extension: { submittedAt: 1, phase: "published" } } };
  Object.assign(window.gravity.publish, { listJobs: async () => [job] });
  const records = [{ id: "live", taskId: "t", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/live", publishedAt: 1 }];
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} records={records as never} />);
  const recheck = await screen.findByRole("button", { name: "核对已发布作品链接" }) as HTMLButtonElement;
  await waitFor(() => expect(recheck.disabled).toBe(false));
  fireEvent.click(recheck);
  await waitFor(() => expect(capture).toHaveBeenCalledWith({ taskId: "t", accountId: "a", variantId: "发出去的那一版" }));
});
it("已发布的插件任务核对现有链接时走作品详情页读取，不重复核对发布任务", async () => {
  const job = { id: "published-job", taskId: "t", accountId: "a", publishRecordId: "live", payload: { variantId: "published-variant", title: "原发布标题", extension: { submittedAt: 1, phase: "published" } } };
  const inspect = vi.fn(async () => job);
  Object.assign(window.gravity.publish, { listJobs: async () => [job], inspectExtension: inspect });
  const records = [{ id: "live", taskId: "t", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/live", publishedAt: 1 }];
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} records={records as never} />);
  const recheck = await screen.findByRole("button", { name: "核对已发布作品链接" }) as HTMLButtonElement;
  await waitFor(() => expect(recheck.disabled).toBe(false));
  fireEvent.click(recheck);
  await waitFor(() => expect(capture).toHaveBeenCalledWith({ taskId: "t", accountId: "a", variantId: "published-variant" }));
  expect(inspect).not.toHaveBeenCalled();
});
it("已有作品且账号无法唯一确定时明确提示先选择账号", async () => {
  Object.assign(window.gravity.accounts, { list: async () => [
    { id: "a", channel: "xiaohongshu", displayName: "账号一" },
    { id: "b", channel: "xiaohongshu", displayName: "账号二" },
  ] });
  const records = [{ id: "live", taskId: "t", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/live", publishedAt: 1 }];
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} records={records as never} />);
  const recheck = await screen.findByRole("button", { name: "核对已发布作品链接" }) as HTMLButtonElement;
  await screen.findByText(/暂不能核对：请选择这篇作品对应的小红书账号/);
  expect(recheck.disabled).toBe(true);
  fireEvent.change(screen.getByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  expect(recheck.disabled).toBe(false);
});

it("按传入的渠道选账号 —— 知乎任务不列小红书账号", async () => {
  // 这条钉的是 P0-a 修的那个 bug:面板原先把 `channel === "xiaohongshu"` 写死在账号过滤里,
  // 于是即便入口放开了,知乎任务的账号下拉里列的仍会是小红书账号。
  Object.assign(window.gravity.accounts, {
    list: async () => [
      { id: "xhs", channel: "xiaohongshu", displayName: "我的小红书号" },
      { id: "zh", channel: "zhihu", displayName: "我的知乎号" },
    ],
  });
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={variant as never} />);

  const select = await screen.findByRole("combobox", { name: "发布账号" });
  const options = Array.from(select.querySelectorAll("option")).map((o) => o.textContent);
  expect(options).toContain("我的知乎号");
  expect(options, "知乎任务里不该出现小红书账号").not.toContain("我的小红书号");
  // 文案也要跟着渠道走,否则会显示成「发布到小红书」
  expect(screen.getByText("通过内置浏览器发布到知乎")).toBeTruthy();
});

it("知乎任务核对链接指向创作中心列表页 —— 详情页被风控挡着，那条路读不到", async () => {
  // 原先这句文案只有小红书那套说法(「打开这篇作品的普通详情页」),知乎用户照着做只会在打不开的
  // 详情页上打转 —— 知乎读的是**创作中心的文章列表**(2026-09-23 真机上就卡在这儿)。
  Object.assign(window.gravity.accounts, { list: async () => [{ id: "zh", channel: "zhihu", displayName: "我的知乎号" }] });
  const records = [{ id: "live", taskId: "t", channel: "zhihu", url: "https://zhuanlan.zhihu.com/p/2086108662800578313", publishedAt: 1 }];
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={variant as never} records={records as never} />);
  // 用**这句独有的前缀**匹配:同一个面板里还有另一处也提到了创作中心(见下一条用例)
  expect(screen.getByText(/已登记作品：请在浏览器打开知乎创作中心 → 内容管理（列表页）/)).toBeTruthy();
  expect(screen.queryByText(/普通详情页/)).toBeNull();
});

it("「原作品还登记着」那块也按渠道指路 —— 别把人送去打不开的详情页", async () => {
  // 同一处漏网:这块讲「已手动重发新作品 → 打开新作品详情页点读取」,对知乎同样指错页面。
  Object.assign(window.gravity.accounts, { list: async () => [{ id: "zh", channel: "zhihu", displayName: "我的知乎号" }] });
  const records = [{ id: "live", taskId: "t", channel: "zhihu", url: "https://zhuanlan.zhihu.com/p/1", publishedAt: 1 }];
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={variant as never} records={records as never} />);
  expect(screen.getByText(/原作品还登记着/)).toBeTruthy();
  expect(screen.getByText(/已手动重发新作品 → 在浏览器打开知乎创作中心 → 内容管理（列表页）/)).toBeTruthy();
  expect(screen.queryByText(/打开新作品详情页/)).toBeNull();
});

/** 切到某个渠道:换账号与素材库 */
function useChannel(channel: string, assets: unknown[]) {
  Object.assign(window.gravity.accounts, { list: async () => [{ id: "a", channel, displayName: "本人" }] });
  Object.assign(window.gravity.assets, { list: async () => assets });
}

const MIXED_ASSETS = [
  { id: "img", kind: "generated", taskId: "t", type: "image", title: "配图", filePath: "/image.png" },
  { id: "vid", kind: "generated", taskId: "t", type: "video", title: "成片", filePath: "/video.mp4" },
];
it("抖音配图只列出当前任务生成的图片", async () => {
  useChannel("douyin", [
    { id: "own", taskId: "t", kind: "generated", type: "image", title: "本任务图片", filePath: "/own.png" },
    { id: "other", taskId: "other", kind: "generated", type: "image", title: "其他任务图片", filePath: "/other.png" },
    { id: "loose", kind: "generated", type: "image", title: "未关联图片", filePath: "/loose.png" },
  ]);
  render(<ExtensionPublishPanel taskId="t" channel="douyin" variant={variant as never} />);
  expect(await screen.findByLabelText("本任务图片")).toBeTruthy();
  expect(screen.queryByLabelText("其他任务图片")).toBeNull();
  expect(screen.queryByLabelText("未关联图片")).toBeNull();
});
it("B站图文不会进入视频投稿流程", async () => {
  render(<ExtensionPublishPanel taskId="t" channel="bilibili" variant={{ ...variant, mediaKind: "images" } as never} />);
  expect(screen.getByRole("button", { name: "打开B站图文投稿" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "发布到B站" })).toBeNull();
  expect(publish).not.toHaveBeenCalled();
});
it('抖音手动提交对照明确改变按钮并把选择保存到任务',async()=>{
 useChannel('douyin',MIXED_ASSETS);
 render(<ExtensionPublishPanel taskId="t" channel="douyin" variant={variant as never}/>);
 fireEvent.click(await screen.findByLabelText('配图'));
 fireEvent.change(screen.getByRole('combobox',{name:'发布账号'}),{target:{value:'a'}});
 fireEvent.click(screen.getByRole('checkbox',{name:'由我在平台点击发布（对照测试）'}));
 expect(screen.queryByRole('button',{name:'发布到抖音'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'上传填表，去平台发布'}));
 await waitFor(()=>expect(publish).toHaveBeenCalledOnce());
 expect(publish.mock.calls[0][0].payload.manualSubmit).toBe(true);
});

it("抖音能选视频:选了视频就带 videoPath,且**不带图**(两者互斥)", async () => {
  useChannel("douyin", MIXED_ASSETS);
  render(<ExtensionPublishPanel taskId="t" channel="douyin" variant={variant as never} />);

  // **先勾一张图再切到视频** —— 只切模式不勾图的话,`paths` 本来就是空的,
  // 断言 coverPaths 为空等于什么都没验(第一版就是这么写的,反向验证时没红才发现)
  fireEvent.click(await screen.findByLabelText("配图"));
  // 媒体类型切换只在支持视频的渠道出现
  fireEvent.click(await screen.findByLabelText("视频"));
  fireEvent.click(await screen.findByLabelText("成片"));
  fireEvent.change(screen.getByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  await approveVideo();
  fireEvent.click(screen.getByRole("button", { name: "发布到抖音" }));

  await waitFor(() => expect(publish).toHaveBeenCalledOnce());
  const payload = publish.mock.calls[0][0].payload;
  expect(payload.videoPath).toBe("/video.mp4");
  // 互斥:发视频时**不带图**,否则服务端的校验会拒(见 validatePublishPayload 的分流)
  expect(payload.coverPaths).toEqual([]);
});

it("小红书提供图文视频切换，默认图文仍按原张数限制", async () => {
  // 小红书:minImages 1 / maxImages 9 —— 文案与旧版一致,但它现在**来自约束表**而不是写死
  useChannel("xiaohongshu", MIXED_ASSETS);
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} />);
  expect(await screen.findByText(/选择配图（1–9张/)).toBeTruthy();
  expect(screen.getByLabelText("视频")).toBeTruthy();
});

it("知乎正文没有素材位置时不显示图片勾选框", async () => {
  useChannel("zhihu", MIXED_ASSETS);
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={variant as never} />);
  expect(await screen.findByText(/正文没有素材位置/)).toBeTruthy();
  expect(screen.queryByLabelText("配图")).toBeNull();
});

it("知乎文章把内容形态传给插件，避免默认走错编辑器", async () => {
  useChannel("zhihu", MIXED_ASSETS);
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" format="article" variant={variant as never} />);
  fireEvent.change(await screen.findByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "发布到知乎" }));
  await waitFor(() => expect(publish).toHaveBeenCalledOnce());
  expect(publish.mock.calls[0][0].payload.format).toBe("article");
});

it("知乎问答没有目标问题，插件不代发 —— 不能悄悄发成文章", async () => {
  useChannel("zhihu", MIXED_ASSETS);
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" format="answer" variant={variant as never} />);
  expect((await screen.findAllByText(/目标问题/)).length).toBeGreaterThan(0);
  fireEvent.change(screen.getByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  const button = screen.getByRole("button", { name: "发布到知乎" }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(true));
  fireEvent.click(button);
  expect(publish).not.toHaveBeenCalled();
  expect(window.gravity.publish.enqueue).not.toHaveBeenCalled();
});

it("知乎长文没选正文配图时不发布，也不会跳过素材位置", async () => {
  useChannel("zhihu", MIXED_ASSETS);
  const article = { ...variant, body: "第一段\n[素材:步骤图]\n第二段\n[素材:结果图]" };
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" format="article" variant={article as never} />);
  fireEvent.change(await screen.findByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  const button = screen.getByRole("button", { name: "发布到知乎" }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(true));
  // 原因必须是「缺图」，不能是别的更早的门槛 —— 否则这条用例等于没验到图片上。
  // 也不能说成「同一图片重复选择」：空占位不是用户选了两张一样的图。
  const statuses = () => screen.getAllByRole('status').map(element => element.textContent ?? '');
  await waitFor(() => expect(statuses().some(text => text.includes('请为正文中的每个素材位置选择图片'))).toBe(true));
  expect(statuses().some(text => text.includes('同一图片重复选择'))).toBe(false);
  fireEvent.click(button);
  expect(publish).not.toHaveBeenCalled();
  expect(window.gravity.publish.enqueue).not.toHaveBeenCalled();
});

it("知乎逐处点击素材链接选图，按正文顺序传给插件", async () => {
  useChannel("zhihu", MIXED_ASSETS);
  const first = { id: "first", type: "image", title: "步骤图", filePath: "/first.png" };
  const second = { id: "second", type: "image", title: "结果图", filePath: "/second.png" };
  let currentAssets: unknown[] = [];
  const list = vi.fn(async () => currentAssets);
  const addFile = vi.fn().mockImplementationOnce(async () => currentAssets = [first]).mockImplementationOnce(async () => currentAssets = [first, second]);
  Object.assign(window.gravity.assets, { list, addFile });
  const article = { ...variant, body: "第一段\n[素材:步骤图]\n第二段\n[素材：结果图]" };
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={article as never} />);
  fireEvent.click(screen.getByRole("button", { name: /素材：步骤图/ }));
  fireEvent.click(await screen.findByRole("button", { name: "从电脑导入" }));
  await screen.findByRole("button", { name: /已选 步骤图/ });
  fireEvent.click(screen.getByRole("button", { name: /素材：结果图/ }));
  fireEvent.click(await screen.findByRole("button", { name: "从电脑导入" }));
  await screen.findByRole("button", { name: /已选 结果图/ });
  fireEvent.change(await screen.findByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "发布到知乎" }));
  await waitFor(() => expect(publish).toHaveBeenCalledOnce());
  expect(publish.mock.calls[0][0].payload.coverPaths).toEqual(["/first.png", "/second.png"]);
  expect(publish.mock.calls[0][0].payload.body).toBe("第一段\n[素材:步骤图]\n\n第二段\n[素材：结果图]");
});

it("知乎素材库选图与电脑导入可混用，插件仍按正文位置收到图片", async () => {
  const library = { id: "library", type: "screenshot", title: "素材库截图", filePath: "/library.png" };
  const imported = { id: "imported", type: "image", title: "电脑配图", filePath: "/imported.png" };
  useChannel("zhihu", [library]);
  let currentAssets = [library];
  const addFile = vi.fn(async () => currentAssets = [library, imported]);
  Object.assign(window.gravity.assets, { list: async () => currentAssets, addFile });
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={{ ...variant, body: "[素材:开场]\n正文\n[素材:总结]" } as never} />);
  fireEvent.click(screen.getByRole("button", { name: /素材：总结/ }));
  fireEvent.click(await screen.findByRole("button", { name: "使用图片：素材库截图" }));
  fireEvent.click(screen.getByRole("button", { name: /素材：开场/ }));
  fireEvent.click(screen.getByRole("button", { name: "从电脑导入" }));
  await screen.findByRole("button", { name: /已选 电脑配图/ });
  fireEvent.change(await screen.findByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "发布到知乎" }));
  await waitFor(() => expect(publish).toHaveBeenCalledOnce());
  expect(publish.mock.calls[0][0].payload.coverPaths).toEqual(["/imported.png", "/library.png"]);
  expect(addFile).toHaveBeenCalledOnce();
});

it("知乎发布读取文案里保存的图片位置绑定，格式化正文后仍按位置排列", async () => {
  const first = { id: "first", type: "image", title: "第一张", filePath: "/first.png" };
  const second = { id: "second", type: "screenshot", title: "第二张", filePath: "/second.png" };
  useChannel("zhihu", [first, second]);
  const body = "## 标题\n\n[素材:第一处]\n[素材:第二处]";
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={{ ...variant, body, materialImages: { body, assetIds: ["second", "first"] } } as never} />);
  await screen.findByRole("button", { name: /素材：第一处.*已选 第二张/ });
  fireEvent.change(await screen.findByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "发布到知乎" }));
  await waitFor(() => expect(publish).toHaveBeenCalledOnce());
  expect(publish.mock.calls[0][0].payload.coverPaths).toEqual(["/second.png", "/first.png"]);
});

it("知乎正文改动后清除旧位置的选图，避免误配到新段落", async () => {
  useChannel("zhihu", MIXED_ASSETS);
  Object.assign(window.gravity.assets, { addFile: vi.fn(async () => [{ id: "new", type: "image", title: "配图", filePath: "/image.png" }]) });
  const article = { ...variant, body: "第一段\n[素材:步骤图]\n第二段" };
  const view = render(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={article as never} />);
  fireEvent.click(screen.getByRole("button", { name: /素材：步骤图/ }));
  fireEvent.click(await screen.findByRole("button", { name: "从电脑导入" }));
  expect(await screen.findByRole("button", { name: /已选 配图/ })).toBeTruthy();

  view.rerender(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={{ ...article, body: "第一段\n[素材:结果图]\n第二段" } as never} />);
  expect(screen.getByRole("button", { name: /素材：结果图.*点此选图/ })).toBeTruthy();
});

it("正文预览新上传的图片直接用于知乎发布，传送正文没有标题符号或多余空行", async () => {
  useChannel("zhihu", MIXED_ASSETS);
  const article = { ...variant, body: "## 方法\n\n正文。\n\n[素材：]\n\n## 边界\n\n限制。" };
  const uploaded = { id: "new", type: "screenshot", title: "新上传图片", filePath: "/new.png" };
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={article as never} zhihuImages={[uploaded] as never} />);
  fireEvent.change(await screen.findByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "发布到知乎" }));
  await waitFor(() => expect(publish).toHaveBeenCalledOnce());
  expect(publish.mock.calls[0][0].payload.coverPaths).toEqual(["/new.png"]);
  expect(publish.mock.calls[0][0].payload.body).toBe("方法\n正文。\n[素材：]\n\n边界\n限制。");
});

const LIVE = { id: "live", taskId: "t", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/" + "a".repeat(24), publishedAt: 1 };
const READ_BACK = "https://www.xiaohongshu.com/explore/" + "b".repeat(24);

it("自动发布成功后原作品被删、用户手动重发：读取按钮仍可用，走读作品页而不是扫创作者后台", async () => {
  // 这正是「自动发布 → 平台上删掉 → 手动重发」的形状：job 已 published 且 submittedAt 齐全,
  // 旧记录还没被标已删。此前按钮是「核对已提交作品」且被禁用,用户根本走不到读取。
  const done = { id: "j", taskId: "t", accountId: "a", publishRecordId: "live", payload: { variantId: "v", title: "标题", extension: { submittedAt: 1, phase: "published", noteUrl: LIVE.url } } };
  const inspect = vi.fn();
  Object.assign(window.gravity.publish, { listJobs: async () => [done], inspectExtension: inspect, getExtension: async () => done });
  capture.mockImplementationOnce(async () => ({
    status: "needs_confirmation", noteUrl: READ_BACK, noteTitle: "标题", expectedTitle: "标题",
    replacesRecordId: "live", previousUrl: LIVE.url, previousPublishedAt: 1, titleMismatch: false,
  }));
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} records={[LIVE] as never} />);
  await screen.findByText("本人");
  fireEvent.change(screen.getByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  const read = await screen.findByRole("button", { name: "核对已发布作品链接" });
  expect((read as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(read);
  expect(await screen.findByText(/这条将替换/)).toBeTruthy();
  expect(capture).toHaveBeenCalledOnce();
  expect(inspect).not.toHaveBeenCalled();
});

it("读到的作品不等于当前有效记录时，就地确认替换，不必回任务详情比对 URL", async () => {
  capture.mockImplementationOnce(async () => ({
    status: "needs_confirmation", noteUrl: READ_BACK, noteTitle: "标题", expectedTitle: "标题",
    replacesRecordId: "live", previousUrl: LIVE.url, previousPublishedAt: 1, titleMismatch: false,
  }));
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} records={[LIVE] as never} />);
  await screen.findByText("本人");
  fireEvent.change(screen.getByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "核对已发布作品链接" }));
  expect(await screen.findByText(/这条将替换/)).toBeTruthy();
  expect(screen.getByText("确认并保存")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "确认并保存" }));
  await waitFor(() => expect(capture).toHaveBeenLastCalledWith(expect.objectContaining({
    taskId: "t", accountId: "a", variantId: "v", replacesRecordId: "live", replacementConfirmed: true,
  })));
  expect(await screen.findByText("作品已保存")).toBeTruthy();
});

it("待确认期间改主意可以取消，不写任何东西", async () => {
  capture.mockImplementationOnce(async () => ({
    status: "needs_confirmation", noteUrl: READ_BACK, noteTitle: "标题", expectedTitle: "标题",
    replacesRecordId: "live", previousUrl: LIVE.url, previousPublishedAt: 1, titleMismatch: false,
  }));
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} records={[LIVE] as never} />);
  await screen.findByText("本人");
  fireEvent.change(screen.getByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "核对已发布作品链接" }));
  await screen.findByText(/这条将替换/);
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(screen.queryByText(/这条将替换/)).toBeNull();
  expect(capture).toHaveBeenCalledTimes(1);
});

it("标题被手动改过时不一票否决，由用户在读取现场确认后关联", async () => {
  capture.mockImplementationOnce(async () => ({
    status: "needs_confirmation", noteUrl: READ_BACK, noteTitle: "改过的标题", expectedTitle: "标题",
    replacesRecordId: null, previousUrl: null, previousPublishedAt: null, titleMismatch: true,
  }));
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} />);
  await screen.findByText("本人");
  fireEvent.change(screen.getByRole("combobox", { name: "发布账号" }), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "从浏览器读取作品" }));
  expect(await screen.findByText(/作品标题与当前方案标题不一致/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "确认并保存" }));
  await waitFor(() => expect(capture).toHaveBeenLastCalledWith(expect.objectContaining({ titleConfirmed: true })));
});

it("原作品仍有效而禁用时，说明被什么挡住并给出删除确认的去处", async () => {
  // 2026-09-23:此前只给灰按钮和「结果待确认」,用户既不知道被什么挡住、也不知道去哪解开。
  const records = [{ id: "live", taskId: "t", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/live", publishedAt: 1 }];
  const locate = vi.fn();
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} records={records as never} onLocateDeletionConfirm={locate} />);
  await screen.findByText("本人");
  expect(screen.getByText(/只允许一篇有效作品/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "去确认删除" }));
  expect(locate).toHaveBeenCalledOnce();
});

it("没有有效作品时不出现删除确认提示", async () => {
  render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never} />);
  await screen.findByText("本人");
  expect(screen.queryByText(/只允许一篇有效作品/)).toBeNull();
  expect(screen.queryByRole("button", { name: "去确认删除" })).toBeNull();
});

/**
 * 「排进自动发布」(docs/41 §2.3 意图①的落点)。
 *
 * 为什么要有它:「删除,稍后重发」把任务退回 `ready`,而审核中心只收 `review` ——
 * 退回来的任务在界面上**没有任何地方**能重新排进队列,「稍后重发」只剩人在场直发这一条路。
 * 2026-09-28 实测撞上:用户以为排了一条,而库里一条排队任务都没有。
 */
const zhihuAccount = [{ id: "z", channel: "zhihu", displayName: "我的知乎号", consentAt: 1, consentVersion: null }];

it("排进自动发布:载荷与审核中心同形状，排完显示计划时刻", async () => {
  const queued = { id: "q1", taskId: "t", accountId: "z", channel: "zhihu", status: "queued", scheduledAt: 1790234946220, payload: { variantId: "v", title: "标题" } };
  let listed: unknown[] = [];
  const enqueue = vi.fn(async () => { listed = [queued]; return {}; });
  Object.assign(window.gravity.accounts, { list: async () => zhihuAccount });
  Object.assign(window.gravity.publish, { enqueue, listJobs: async () => listed });
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={variant as never} />);
  await screen.findByText("我的知乎号");

  fireEvent.click(screen.getByRole("button", { name: "确认加入自动发布队列" }));
  await waitFor(() => expect(enqueue).toHaveBeenCalledWith({
    taskId: "t", accountId: "z",
    payload: { variantId: "v", title: "标题", body: "正文", hashtags: [], coverPaths: [] },
  }));
  // 排完要显示它的计划时刻 —— 「已排入队列」而看不到排的是哪一刻等于没说
  await waitFor(() => expect(screen.getAllByRole("status").some(element => element.textContent?.includes("已排在自动发布队列"))).toBe(true));
});

it("⚠️ 已经排着一条就不许再排 —— 点两下会发出两篇", async () => {
  const queued = { id: "q1", taskId: "t", accountId: "z", channel: "zhihu", status: "queued", scheduledAt: 1790234946220, payload: { variantId: "v", title: "标题" } };
  Object.assign(window.gravity.accounts, { list: async () => zhihuAccount });
  Object.assign(window.gravity.publish, { listJobs: async () => [queued] });
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={variant as never} />);
  await screen.findByText("我的知乎号");
  expect((await screen.findByRole("button", { name: "确认加入自动发布队列" }) as HTMLButtonElement).disabled).toBe(true);
});

it("⚠️ 插件没连也能排队 —— 排队的意义正是「条件不满足就等着」", async () => {
  Object.assign(window.gravity.accounts, { list: async () => zhihuAccount });
  Object.assign(window.gravity.collection, { status: async () => ({ online: false, pairCode: "" }) });
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={variant as never} />);
  await screen.findByText("我的知乎号");
  // 直发那条被插件离线挡住,而排队那条不该被挡
  expect((screen.getByRole("button", { name: "发布到知乎" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "确认加入自动发布队列" }) as HTMLButtonElement).disabled).toBe(false);
});

it("渠道开关没开时如实说「排进去也不会马上发」", async () => {
  Object.assign(window.gravity.accounts, { list: async () => zhihuAccount });
  Object.assign(window.gravity.autoPublish, { get: async () => ({ enabledByChannel: { zhihu: false } }) });
  render(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={variant as never} />);
  expect(await screen.findByText(/排进去也不会马上发/)).toBeTruthy();
});

it("没有无人值守执行器的渠道不给这个入口", async () => {
  // 抖音两条执行器都没有 —— 给了入口就是让任务排进一个永远不会跑它的队列
  Object.assign(window.gravity.accounts, { list: async () => [{ id: "d", channel: "douyin", displayName: "我的抖音号" }] });
  render(<ExtensionPublishPanel taskId="t" channel="douyin" variant={variant as never} />);
  await screen.findByText("我的抖音号");
  expect(screen.queryByRole("button", { name: "确认加入自动发布队列" })).toBeNull();
});

it("B站只展示本任务生成的视频，排除通用导入和其他任务素材", async () => {
  Object.assign(window.gravity.accounts, { list: async () => [{ id: "b", channel: "bilibili", displayName: "B站账号" }] });
  Object.assign(window.gravity.assets, { list: async () => [
    { id: "own", kind: "generated", taskId: "t", channel: "bilibili", title: "本任务成片", type: "video", filePath: "/own.mp4", tags: [] },
    { id: "dy", kind: "generated", taskId: "d", channel: "douyin", title: "抖音成片", type: "video", filePath: "/dy.mp4", tags: [] },
    { id: "other", kind: "generated", taskId: "other", channel: "bilibili", title: "另一B站任务", type: "video", filePath: "/other.mp4", tags: [] },
    { id: "legacy", kind: "generated", title: "旧版未关联视频", type: "video", filePath: "/legacy.mp4", tags: [] },
    { id: "import", kind: "real", title: "通用导入视频", type: "video", filePath: "/import.mp4", tags: [] },
    { id: "reference", kind: "real", source: "reference", title: "参考视频", type: "video", filePath: "/reference.mp4", tags: [] },
    { id: "mock", kind: "generated", taskId: "t", channel: "bilibili", title: "占位视频", type: "video", filePath: "/mock.mp4", tags: ["placeholder"] },
  ] });
  render(<ExtensionPublishPanel taskId="t" channel="bilibili" variant={variant as never} />);
  expect(await screen.findByRole("radio", { name: "本任务成片" })).toBeTruthy();
  expect(screen.queryByRole("radio", { name: "通用导入视频" })).toBeNull();
  for (const name of ["抖音成片", "另一B站任务", "旧版未关联视频", "参考视频", "占位视频"]) expect(screen.queryByRole("radio", { name })).toBeNull();
});

it("B站技术选型视频可使用预填信息发布，外部视频不可选择", async () => {
  Object.assign(window.gravity.accounts, { list: async () => [{ id: "b", channel: "bilibili", displayName: "B站账号" }] });
  Object.assign(window.gravity.assets, { list: async () => [
    { id: "v", kind: "generated", taskId: "t", channel: "bilibili", type: "video", title: "生成成片", filePath: "/generated.mp4", tags: [] },
    { id: "u", kind: "material", type: "video", title: "导入视频", filePath: "/user.mp4", tags: [] },
  ] });
  render(<ExtensionPublishPanel taskId="t" channel="bilibili" variant={{ ...variant, title: "项目技术选型", body: "画面:文档。口播:先排约束再选技术。" } as never} />);
  fireEvent.click(await screen.findByRole("radio", { name: "生成成片" }));
  expect((screen.getByLabelText("B站分区") as HTMLSelectElement).value).toBe("科技数码");
  expect((screen.getByLabelText("创作声明") as HTMLSelectElement).value).toBe("含AI生成内容");
  expect((screen.getByRole("button", { name: "发布到B站" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole("radio", { name: "导入视频" })).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "生成成片" }));
  await approveVideo();
  fireEvent.click(screen.getByRole("button", { name: "发布到B站" }));
  await waitFor(() => expect(publish).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({
    body: "先排约束再选技术。", bilibili: { category: "科技数码", declaration: "含AI生成内容" },
  }) })));
});

it("B站提取首段口播并识别生成视频，保留用户修改的投稿信息", async () => {
  Object.assign(window.gravity.accounts, { list: async () => [{ id: "b", channel: "bilibili", displayName: "B站账号" }] });
  Object.assign(window.gravity.assets, { list: async () => [{ id: "v", kind: "generated", taskId: "t", channel: "bilibili", type: "video", title: "人物試片", filePath: "/test.mp4", tags: [] }] });
  render(<ExtensionPublishPanel taskId="t" channel="bilibili" variant={{ ...variant, body: '【00:00】画面:封面.png。口播:"正式台词。"[素材:待补]' } as never} />);
  await screen.findByRole("radio", { name: "人物試片" });
  fireEvent.change(screen.getByLabelText("发布账号"), { target: { value: "b" } });
  expect((screen.getByLabelText("视频简介") as HTMLTextAreaElement).value).toBe("正式台词。");
  fireEvent.click(screen.getByRole("radio", { name: "人物試片" }));
  fireEvent.change(screen.getByLabelText("B站分区"), { target: { value: "科技数码" } });
  expect((screen.getByLabelText("创作声明") as HTMLSelectElement).value).toBe("含AI生成内容");
  expect((screen.getByRole("button", { name: "发布到B站" }) as HTMLButtonElement).disabled).toBe(true);
  await approveVideo();
  fireEvent.change(screen.getByLabelText("投稿标题"), { target: { value: "自动发布测试" } });
  expect((screen.getByRole("button", { name: "发布到B站" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("视频简介"), { target: { value: "这是一条 AI 人物口播测试视频。" } });
  await approveVideo();
  fireEvent.click(screen.getByRole("button", { name: "发布到B站" }));
  await waitFor(() => expect(window.gravity.publish.viaExtension).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ title: "自动发布测试", body: "这是一条 AI 人物口播测试视频。" }) })));
});

it("审核无链接稿确认已删除后解锁重新发布，并沿用原任务载荷",async()=>{
 const receipt={id:"review-job",taskId:"t",accountId:"a",channel:"xiaohongshu",payload:{variantId:"v",title:"标题",body:"正文",hashtags:[],coverPaths:["/image.png"],extension:{executionId:"old",phase:"unknown",submittedAt:1,message:"可能已删除"}}};
 const deleted={...receipt,payload:{...receipt.payload,extension:{executionId:"new",phase:"needs_action",deletionConfirmedAt:2,message:"已确认删除"}}};
 const confirmSubmittedDeleted=vi.fn(async()=>deleted);
 const resumeExtension=vi.fn(async()=>({...deleted,payload:{...deleted.payload,extension:{executionId:"third",phase:"preparing"}}}));
 Object.assign(window.gravity.publish,{listJobs:async()=>[receipt],getExtension:async()=>receipt,confirmSubmittedDeleted,resumeExtension});
 render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant as never}/>);
 const check=await screen.findByLabelText("我已在小红书删除这条作品");
 fireEvent.click(check);fireEvent.click(screen.getByRole("button",{name:"删除，稍后重发"}));
 const retry=await screen.findByRole("button",{name:"重新发布到小红书"});
 await waitFor(()=>expect((retry as HTMLButtonElement).disabled).toBe(false));
 fireEvent.click(retry);
 await waitFor(()=>expect(resumeExtension).toHaveBeenCalledWith("review-job"));
 expect(confirmSubmittedDeleted).toHaveBeenCalledWith("review-job","old",false);
 expect(publish).not.toHaveBeenCalled();
});
it('当前方案素材交接后可排序，重新打开恢复顺序和账号，同任务旧方案可手动选用',async()=>{
 Object.assign(window.gravity.accounts,{list:async()=>[{id:'dy',channel:'douyin',displayName:'我的抖音'}]});
 Object.assign(window.gravity.assets,{list:async()=>[
  {id:'one',kind:'generated',type:'image',taskId:'t',channel:'douyin',title:'第一张',filePath:'/one.png',tags:['variant:v']},
  {id:'two',kind:'generated',type:'image',taskId:'t',channel:'douyin',title:'第二张',filePath:'/two.png',tags:['variant:v']},
  {id:'other',kind:'generated',type:'image',taskId:'t',channel:'douyin',title:'其他方案',filePath:'/other.png',tags:['variant:other']},
 ]});
 const props={taskId:'t',channel:'douyin' as const,variant:{...variant,mediaKind:'images' as const}};
 const view=render(<ExtensionPublishPanel {...props} mediaHandoff={{paths:['/one.png','/two.png'],kind:'image',nonce:1}}/>);
 await screen.findByText(/已带入当前方案的2 张配图/);
 expect((screen.getByRole('checkbox',{name:'其他方案'}) as HTMLInputElement).checked).toBe(false);
 fireEvent.click(screen.getByRole('button',{name:'第 2 张前移'}));
 expect(await screen.findByText('已将「第二张」从第 2 张移到第 1 张，发布时按此顺序上传。')).toBeTruthy();
 expect((screen.getByRole('button',{name:'第 1 张前移'}) as HTMLButtonElement).disabled).toBe(true);
 expect(screen.getByRole('list',{name:'发布配图顺序'}).querySelector('[data-moved=true]')?.textContent).toContain('第二张');
 await waitFor(()=>expect(JSON.parse(localStorage.getItem('gravity:workshop:publish-draft:t:v')!).paths).toEqual(['/two.png','/one.png']));
 view.unmount();render(<ExtensionPublishPanel {...props}/>);
 await screen.findByText('我的抖音');
 expect((screen.getByRole('combobox',{name:'发布账号'}) as HTMLSelectElement).value).toBe('dy');
 expect(screen.getByRole('list',{name:'发布配图顺序'}).textContent).toContain('1. 第二张');
 expect(publish).not.toHaveBeenCalled();
});
it('待确认投稿展示原始内容，核对进度不会再次发布或采用修改后的文案',async()=>{
 const old={id:'pending',taskId:'t',accountId:'a',payload:{variantId:'v',title:'实际投稿标题',body:'实际投稿正文',hashtags:[],coverPaths:['/image.png'],extension:{phase:'unknown',submittedAt:100}}};
 const inspect=vi.fn(async()=>old);
 Object.assign(window.gravity.publish,{listJobs:async()=>[old],getExtension:async()=>old,inspectExtension:inspect});
 render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={{...variant,title:'后来修改的标题',body:'后来修改的正文'}}/>);
 const button=await screen.findByRole('button',{name:'检查原投稿进度（不会重发）'});
 expect(screen.getByText('实际投稿正文')).toBeTruthy();expect(screen.queryByText('后来修改的正文')).toBeNull();
 fireEvent.click(button);await waitFor(()=>expect(inspect).toHaveBeenCalledWith('pending'));expect(publish).not.toHaveBeenCalled();
});

it('定时发布将用户选定时间与当前文案一起入队',async()=>{
 const enqueue=vi.fn().mockResolvedValue({});
 Object.assign(window.gravity.accounts,{list:async()=>zhihuAccount});
 Object.assign(window.gravity.publish,{enqueue,listJobs:async()=>[]});
 render(<ExtensionPublishPanel taskId="t" channel="zhihu" variant={variant as never}/>);
 await screen.findByText('我的知乎号');
 fireEvent.click(screen.getByLabelText('定时发布'));
 const date=new Date(Date.now()+86400000);
 const value=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}T18:30`;
 fireEvent.change(screen.getByLabelText(/日期与时间/),{target:{value}});
 fireEvent.click(screen.getByText('确认定时发布'));
 await waitFor(()=>expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({taskId:'t',accountId:'z',scheduledAt:new Date(value).getTime()})));
});

it('小红书换文案后仍可选择本任务旧方案配图，排除其他任务素材',async()=>{
 Object.assign(window.gravity.assets,{list:async()=>[
  {id:'old',kind:'generated',type:'image',taskId:'t',channel:'xiaohongshu',title:'计划书转方案与PPT',filePath:'/old.png',tags:['variant:old']},
  {id:'foreign',kind:'generated',type:'image',taskId:'another-task',channel:'xiaohongshu',title:'其他任务专用图',filePath:'/foreign.png',tags:['variant:v']},
 ]});
 render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={variant}/>);
 const old=await screen.findByRole('checkbox',{name:'计划书转方案与PPT'});
 expect((old as HTMLInputElement).checked).toBe(false);
 expect(screen.queryByRole('checkbox',{name:'其他任务专用图'})).toBeNull();
 expect(screen.getByText(/本任务 · 历史素材/)).toBeTruthy();
 fireEvent.click(old);
 expect((old as HTMLInputElement).checked).toBe(true);
 expect(publish).not.toHaveBeenCalled();
});
it('可一键带入已确认成品，参考图不出现在发布候选且不会自动发布',async()=>{
 Object.assign(window.gravity.assets,{list:async()=>[
  {id:'brief',taskId:'t',type:'text',tags:['creative-draft'],body:JSON.stringify({plan:{body:variant.body}})},
  {id:'out',taskId:'t',kind:'generated',type:'image',title:'已确认成品',filePath:'/confirmed.png',tags:['creative-output','brief:brief']},
  {id:'review',taskId:'t',createdAt:1,tags:['creative-review'],body:'{"outputId":"out","accepted":true}'},
  {id:'ref',taskId:'t',type:'image',source:'reference',title:'仅借鉴参考',filePath:'/ref.png'},
 ]});
 render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={{...variant,notes:'参考制作单：brief'}}/>);
 fireEvent.click(await screen.findByRole('button',{name:'使用已确认的成品'}));
 expect((screen.getByRole('checkbox',{name:'已确认成品'}) as HTMLInputElement).checked).toBe(true);
 expect(screen.queryByRole('checkbox',{name:'仅借鉴参考'})).toBeNull();expect(publish).not.toHaveBeenCalled();
});

it('小红书视频保留原稿，使用独立配文、MP4 和手动提交标记',async()=>{
 Object.assign(window.gravity.assets,{list:async()=>[{id:'vid',type:'video',title:'自己的实拍',filePath:'/own.mp4'}]});
 render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={{...variant,mediaKind:'video',mediaPlan:['开场分镜','收尾分镜']}}/>);
 await screen.findByText('自己的实拍');
 expect((screen.getByRole('radio',{name:'视频'}) as HTMLInputElement).checked).toBe(true);
 fireEvent.click(screen.getByRole('radio',{name:'自己的实拍'}));
 fireEvent.change(screen.getByLabelText('视频配文'),{target:{value:'下班后的普通一天。'}});
 fireEvent.click(screen.getByRole('checkbox',{name:'由我在平台点击发布'}));
 await approveVideo();
  fireEvent.click(screen.getByRole('button',{name:'上传填表，去平台发布'}));
 await waitFor(()=>expect(publish).toHaveBeenCalledWith(expect.objectContaining({payload:expect.objectContaining({format:'video_script',body:'下班后的普通一天。',coverPaths:[],videoPath:'/own.mp4',manualSubmit:true})})));
 expect(variant.body).toBe('正文');
});
it('小红书视频的超长标题或配文在提交前提示，不自动截断',async()=>{
 Object.assign(window.gravity.assets,{list:async()=>[{id:'vid',type:'video',title:'自己的实拍',filePath:'/own.mp4'}]});
 render(<ExtensionPublishPanel taskId="t" channel="xiaohongshu" variant={{...variant,mediaKind:'video'}}/>);
 await screen.findByText('自己的实拍');fireEvent.click(screen.getByRole('radio',{name:'自己的实拍'}));
 fireEvent.change(screen.getByLabelText('视频标题'),{target:{value:'字'.repeat(21)}});
 expect((screen.getByRole('button',{name:'发布到小红书'}) as HTMLButtonElement).disabled).toBe(true);
 expect((screen.getByLabelText('视频标题') as HTMLInputElement).value).toHaveLength(21);
 expect(publish).not.toHaveBeenCalled();
});

it("多个账号时预选本档案默认账号，但已有发布任务保持原账号", async () => {
  Object.assign(window.gravity.accounts, { list: async () => [
    { id: "a", channel: "xiaohongshu", displayName: "原账号" },
    { id: "default", channel: "xiaohongshu", displayName: "默认账号", isDefault: true },
  ] });
  const first = render(<ExtensionPublishPanel taskId="new-task" channel="xiaohongshu" variant={variant as never} />);
  await waitFor(() => expect((screen.getByRole("combobox", { name: "发布账号" }) as HTMLSelectElement).value).toBe("default"));
  first.unmount();
  Object.assign(window.gravity.publish, { listJobs: async () => [{ id: "existing", taskId: "existing-task", accountId: "a", payload: { extension: { phase: "needs_action" } } }] });
  render(<ExtensionPublishPanel taskId="existing-task" channel="xiaohongshu" variant={variant as never} />);
  await waitFor(() => expect((screen.getByRole("combobox", { name: "发布账号" }) as HTMLSelectElement).value).toBe("a"));
});
