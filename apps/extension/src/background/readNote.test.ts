vi.mock("./creator-work-metrics", () => ({ readCreatorWorkMetrics: vi.fn(async () => null) }));
import { afterEach, expect, it, vi } from "vitest";
import { COLLECTION_VERSION } from "../../../../packages/core/src/collection/accounts/collection";
import { readNoteTab } from "./readNote";
import { readDouyinSelfIdentity } from "./douyin-self-identity";
import { readDouyinCreatorIdentity } from "./douyin-creator-identity-read";
import { readDouyinCreatorMetrics } from "./douyin-creator-metrics";

vi.mock("./douyin-self-identity", () => ({ readDouyinSelfIdentity: vi.fn(async () => null) }));
vi.mock("./douyin-creator-identity-read", () => ({ readDouyinCreatorIdentity: vi.fn(async () => null) }));
vi.mock("./douyin-creator-metrics", () => ({ readDouyinCreatorMetrics: vi.fn(async () => null) }));

/**
 * 「采集」这条读法的选页 + 轮询循环,一直没有测试 —— 它是四条读法里唯一走
 * `CollectionRunner` 状态机的那条,而这里新加了「身份过期就刷新一次」的兜底,
 * 所以先把这条路径钉住。
 */
const noteId = "2086108662800578313";
const task = {
  protocolVersion: COLLECTION_VERSION, taskId: "t", profileId: "p", accountId: "a", publishRecordId: "r",
  platform: "zhihu" as const, expectedAccountId: "77-83-6-35-27", noteId,
  url: `https://zhuanlan.zhihu.com/p/${noteId}`,
};
const batch = { taskId: "t", metrics: {} } as never;
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.mocked(readDouyinSelfIdentity).mockResolvedValue(null); vi.mocked(readDouyinCreatorIdentity).mockResolvedValue(null); vi.mocked(readDouyinCreatorMetrics).mockResolvedValue(null); });

function stubChrome(sendMessage: ReturnType<typeof vi.fn>) {
  const reload = vi.fn(async () => {});
  vi.stubGlobal("chrome", {
    tabs: {
      query: async () => [{ id: 7, url: task.url }],
      sendMessage, reload,
      get: async () => ({ id: 7, status: "complete" }),
      update: vi.fn(async () => {}), remove: vi.fn(async () => {}),
    },
    windows: { update: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
  });
  return { reload };
}

it("身份过期时把那一页刷新一次再读 —— 页面开着超过 180 秒就不再观察登录态", async () => {
  // 2026-09-24 真机:回填核对就是这么失败的(手动刷新之后立刻通过)。采集这条同理 ——
  // 它优先复用**用户已经开着的**那个标签页,那个页面可能已经开着很久了。
  const sendMessage = vi.fn()
    .mockResolvedValueOnce({ error: "无法确认知乎登录身份（登录态观察未命中；顶栏 /people/ 链接 0 条）" })
    .mockResolvedValue({ batch });
  const { reload } = stubChrome(sendMessage);
  await expect(readNoteTab(task)).resolves.toBe(batch);
  expect(reload).toHaveBeenCalledWith(7);
  expect(sendMessage).toHaveBeenCalledTimes(2);
});

it("其他失败不刷新 —— 兜底只针对身份过期,别拿刷新掩盖真问题", async () => {
  const sendMessage = vi.fn(async () => ({ error: "请打开目标知乎内容页" }));
  const { reload } = stubChrome(sendMessage);
  await expect(readNoteTab(task)).rejects.toThrow("请打开目标知乎内容页");
  expect(reload).not.toHaveBeenCalled();
});

it("抖音登录身份读不到时也自动刷新一次，再尝试读取当前浏览器会话", async () => {
  const douyinTask = { ...task, platform: "douyin" as const, noteId: "7300000000000000000", url: "https://www.douyin.com/video/7300000000000000000" };
  const sendMessage = vi.fn()
    .mockResolvedValueOnce({ error: "无法确认抖音登录身份：本人资料响应未观察到" })
    .mockResolvedValue({ batch });
  const { reload } = stubChrome(sendMessage);
  vi.stubGlobal("chrome", {
    tabs: { query: async () => [{ id: 7, url: douyinTask.url }], sendMessage, reload, get: async () => ({ id: 7, status: "complete" }), update: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
    windows: { update: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
  });
  await expect(readNoteTab(douyinTask)).resolves.toBe(batch);
  expect(reload).toHaveBeenCalledExactlyOnceWith(7);
});

it("抖音作品页只显示 /user/self 时，以同一浏览器的本人主页身份重试", async () => {
  const douyinTask = { ...task, platform: "douyin" as const, expectedAccountId: "MS4wLjABAAAAabcdefghijklmnop", noteId: "7300000000000000000", url: "https://www.douyin.com/video/7300000000000000000" };
  const sendMessage = vi.fn()
    .mockResolvedValueOnce({ error: "无法确认抖音登录身份：本人资料响应未观察到" })
    .mockResolvedValueOnce({ error: "无法确认抖音登录身份：本人资料响应未观察到" })
    .mockResolvedValue({ batch });
  const reload = vi.fn(async () => {});
  vi.mocked(readDouyinSelfIdentity).mockResolvedValue(douyinTask.expectedAccountId);
  vi.stubGlobal("chrome", {
    tabs: { query: async () => [{ id: 7, url: douyinTask.url }], sendMessage, reload, get: async () => ({ id: 7, status: "complete" }), update: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
    windows: { update: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
  });
  await expect(readNoteTab(douyinTask)).resolves.toBe(batch);
  expect(readDouyinSelfIdentity).toHaveBeenCalledTimes(1);
  expect(sendMessage).toHaveBeenLastCalledWith(7, { type: "READ_NOTE", task: douyinTask, verifiedDouyinId: douyinTask.expectedAccountId });
});

it("本人主页身份与所选账号不一致时停止采集", async () => {
  const douyinTask = { ...task, platform: "douyin" as const, expectedAccountId: "MS4wLjABAAAAabcdefghijklmnop", noteId: "7300000000000000000", url: "https://www.douyin.com/video/7300000000000000000" };
  const sendMessage = vi.fn(async () => ({ error: "无法确认抖音登录身份：本人资料响应未观察到" }));
  vi.mocked(readDouyinSelfIdentity).mockResolvedValue("MS4wLjABAAAAzzzzzzzzzzzzzzzz");
  vi.stubGlobal("chrome", {
    tabs: { query: async () => [{ id: 7, url: douyinTask.url }], sendMessage, reload: vi.fn(async () => {}), get: async () => ({ id: 7, status: "complete" }), update: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
    windows: { update: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
  });
  await expect(readNoteTab(douyinTask)).rejects.toThrow("插件浏览器登录的抖音账号与 Gravity 所选账号不一致");
  expect(sendMessage).toHaveBeenCalledTimes(2);
});

it("公开页省略零值时，凭创作者身份和唯一管理页卡片补齐精确值", async () => {
  const accountId = "MS4wLjABAAAAabcdefghijklmnop";
  const douyinTask = { ...task, platform: "douyin" as const, expectedAccountId: accountId, noteId: "7300000000000000000", url: "https://www.douyin.com/video/7300000000000000000" };
  const missing = { value: null, rawText: "赞", precision: "missing" as const, missingReason: "unrecognized" as const };
  const exactZero = { value: 0, rawText: "0", precision: "exact" as const, missingReason: null };
  const publicBatch = { protocolVersion: COLLECTION_VERSION, taskId: "t", batchId: "1", profileId: "p", accountId: "a", publishRecordId: "r", platform: "douyin", sourceAccountId: accountId, loggedAccountId: accountId, noteId: douyinTask.noteId, capturedAt: Date.now(), adapterVersion: "douyin-visible-3", scope: "lifetime", metrics: { likes: missing, comments: exactZero, favorites: { ...missing, rawText: "收藏" } } };
  const work = { text: "完整文案", publishedAt: "2026年09月30日 11:29" };
  const sendMessage = vi.fn(async () => ({ batch: publicBatch, douyinWork: work }));
  vi.mocked(readDouyinCreatorIdentity).mockResolvedValue(accountId);
  vi.mocked(readDouyinCreatorMetrics).mockResolvedValue({ likes: exactZero, comments: exactZero, favorites: exactZero });
  vi.stubGlobal("chrome", { tabs: { query: async () => [{ id: 7, url: douyinTask.url }], sendMessage, update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } });
  const result = await readNoteTab(douyinTask);
  expect(result.metrics).toMatchObject({ likes: { value: 0, precision: "exact" }, comments: { value: 0 }, favorites: { value: 0, precision: "exact" } });
  expect(readDouyinCreatorMetrics).toHaveBeenCalledWith(work);
  vi.mocked(readDouyinCreatorIdentity).mockResolvedValue(null);
  const fallback = await readNoteTab(douyinTask);
  expect(fallback.metrics.likes).toMatchObject({ value: 0, precision: "exact" });
  expect(fallback.metrics.favorites).toMatchObject({ value: 0, precision: "exact" });
  vi.mocked(readDouyinCreatorIdentity).mockResolvedValue("MS4wLjABAAAAothercreatorid");
  await expect(readNoteTab(douyinTask)).rejects.toThrow("账号与 Gravity 所选账号不一致");
});

it.each([true, false])('读取失败只回收自己创建的作品页，openedByUs=%s', async openedByUs => {
  vi.useFakeTimers();
  const remove = vi.fn(async () => {});
  vi.stubGlobal('chrome', { tabs: {
    query: async () => openedByUs ? [] : [{ id: 7, url: task.url }],
    create: async () => ({ id: 9 }), remove, update: vi.fn(async () => {}),
    sendMessage: vi.fn(async () => ({ error: '作品不可访问' })),
    reload: vi.fn(async () => {}), get: async () => ({ status: 'complete' }),
  } });
  try {
    const result = expect(readNoteTab(task)).rejects.toThrow();
    await vi.runAllTimersAsync(); await result;
    if (openedByUs) expect(remove).toHaveBeenCalledExactlyOnceWith(9);
    else expect(remove).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});
it('取消读取也回收自己创建的作品页', async () => {
  const controller = new AbortController();
  const remove = vi.fn(async () => {});
  vi.stubGlobal('chrome', { tabs: {
    query: async () => [], create: async () => { controller.abort(); return { id: 9 }; }, remove,
  } });
  await expect(readNoteTab(task, { signal: controller.signal })).rejects.toThrow('取消');
  expect(remove).toHaveBeenCalledExactlyOnceWith(9);
});
