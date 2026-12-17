import { runSessionWork, invalidateSessionWork } from './sessionWork';
import { afterEach, describe, expect, it, vi } from "vitest";

/** 这些 mock 必须在 import 被测模块之前 hoist 完成 */
vi.mock("./storage", () => ({ getSetting: (key: string) => key === "api_base_url" ? "http://127.0.0.1:3000/api/v1" : "12345678-1234-4234-8234-123456789abc" }));

import { ApiError, ApiTimeoutError, ApiUnavailableError, apiV1, setApiToken } from "./apiClient";
import { sanitizeErrorMessage } from "./errorSanitize";

/**
 * `request()` 的**错误出口**测试(2026-09-18)。
 *
 * 起因:客户端服务地址指向一个没在跑的本地端口,点「重生成」只弹一句
 * `fetch failed` —— undici 的原话,没有主语也没有下一步。而重算的第一步
 * (`getActiveProfile()`)就是一次服务端调用,界面显示「策略重算失败 fetch failed」,
 * 用户以为是自己的 API Key 配错了。
 *
 * 四种出口必须互相分得清:
 *   连不上(网络层) → ApiUnavailableError(status 0),文案指向设置页;
 *   401            → ApiError(status 401),auth.ts 靠这个清令牌;
 *   其他非 2xx     → ApiError(原状态码);
 *   取消           → AbortError 原样抛,不算「服务端不可用」。
 */

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setApiToken(null);
});

describe("请求截止时间", () => {
  it("读取响应体也计入超时，不留下定时器", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) })));
    const outcome = apiV1.listAssets().catch(error => error);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await outcome).toBeInstanceOf(ApiTimeoutError);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("写入超时提示核对结果，绝不重发", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn((_url: string, _init: RequestInit) => new Promise(() => {})); vi.stubGlobal("fetch", fetch);
    const outcome = apiV1.switchProfile("p").catch(error => error);
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await outcome).message).toContain("核对保存结果");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });
});

const rejectFetch = (err: unknown) => vi.stubGlobal("fetch", vi.fn(() => Promise.reject(err)));

describe("request() 连不上服务端", () => {
  it("网络层失败(ECONNREFUSED)→ ApiUnavailableError,文案给出去哪查", async () => {
    rejectFetch(
      new TypeError("fetch failed", {
        cause: new AggregateError([
          new Error("connect ECONNREFUSED ::1:3000"),
          new Error("connect ECONNREFUSED 127.0.0.1:3000"),
        ]),
      }),
    );

    const err = (await apiV1.getActiveProfile().catch((e: unknown) => e)) as ApiUnavailableError;
    expect(err).toBeInstanceOf(ApiUnavailableError);
    expect(err).toBeInstanceOf(ApiError); // 仍是 ApiError,不破坏既有的 instanceof 判定
    expect(err.status).toBe(0);
    expect(err.message).toContain("无法连接服务端");
    expect(err.message).toContain("http://127.0.0.1:3000"); // 哪个地址连不上要写在脸上
    expect(err.message).toContain("设置页");
  });

  it("文案经 renderer 脱敏后仍完整可用(不被打回「操作失败」)", async () => {
    rejectFetch(new TypeError("fetch failed"));
    const err = (await apiV1.getActiveProfile().catch((e: unknown) => e)) as ApiUnavailableError;
    expect(sanitizeErrorMessage(err)).toBe(err.message);
  });

  it("取消(AbortError)原样抛 —— 停止生成不该被报成「服务端不可用」", async () => {
    rejectFetch(new DOMException("aborted", "AbortError"));
    const err = (await apiV1.getActiveProfile().catch((e: unknown) => e)) as Error;
    expect(err.name).toBe("AbortError");
    expect(err).not.toBeInstanceOf(ApiUnavailableError);
  });
});

describe("request() 拿到了响应", () => {
  it("401 仍是带状态码的 ApiError —— auth.ts 靠它判断「令牌失效」", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    const err = (await apiV1.getActiveProfile().catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err).not.toBeInstanceOf(ApiUnavailableError); // 服务端答复了,只是说「你不行」
    expect(err.status).toBe(401);
  });

  it("500 用服务端给的 error 文案,不算「连不上」", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "服务端未配置 DEEPSEEK_API_KEY" }), { status: 500 })),
    );
    const err = (await apiV1.getActiveProfile().catch((e: unknown) => e)) as ApiError;
    expect(err.status).toBe(500);
    expect(err.message).toBe("服务端未配置 DEEPSEEK_API_KEY");
  });
});

/**
 * 2026-11-06:恢复「生成已中断」的任务时,把 contentId: null 发给 PATCH 路由,
 * 服务端判「内容编号不合法」,恢复按钮永远失败。这里锁住两端:
 * 任务响应的 null 必须收敛成 undefined;状态写入只在有草稿时携带 contentId。
 */
describe("任务响应的线上形状", () => {
  const jsonResponse = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  const patchBody = (fetch: ReturnType<typeof vi.fn>, index = 0) =>
    JSON.parse(String((fetch.mock.calls[index] as unknown as [string, RequestInit])[1]?.body));

  it("没有草稿时 PATCH 体里不出现 contentId(undefined / null 都不行)", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    await apiV1.setTaskStatus("task", "todo");
    await apiV1.setTaskStatus("task", "todo", undefined);
    await apiV1.setTaskStatus("task", "todo", null as unknown as string); // 旧数据/未归一化调用方的运行时兜底
    expect(fetch).toHaveBeenCalledTimes(3);
    for (const index of [0, 1, 2]) expect(patchBody(fetch, index)).toEqual({ status: "todo" });
  });

  it("有草稿时照常带上 contentId", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    await apiV1.setTaskStatus("task", "review", "content-1");
    expect(patchBody(fetch)).toEqual({ status: "review", contentId: "content-1" });
  });

  it("getPlanTask:数据库行的 null 收敛成 undefined", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({
      task: { id: "task", planId: "plan", date: "2026-11-06", channel: "douyin", format: "video_script", topic: "主题", goal: "目标", status: "generating", contentId: null, angle: null },
    })));
    const { task } = await apiV1.getPlanTask("task");
    expect(task?.contentId).toBeUndefined();
    expect(task?.angle).toBeUndefined();
  });

  it("listPlanTasks:批量任务同样收敛", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({
      tasks: [
        { id: "a", planId: "plan", date: "2026-11-06", channel: "douyin", format: "video_script", topic: "主题", goal: "目标", status: "todo", contentId: null, angle: null },
        { id: "b", planId: "plan", date: "2026-11-06", channel: "douyin", format: "video_script", topic: "主题", goal: "目标", status: "review", contentId: "content-b", angle: "钩子" },
      ],
    })));
    const { tasks } = await apiV1.listPlanTasks("plan");
    expect(tasks[0].contentId).toBeUndefined();
    expect(tasks[0].angle).toBeUndefined();
    expect(tasks[1]).toMatchObject({ contentId: "content-b", angle: "钩子" });
  });

  it("getState:activePlan 里的任务同样收敛", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({
      line: null, profile: null, diagnosis: null, strategy: null, activeSessionId: null, messages: [], lastPageText: null,
      activePlan: {
        plan: { id: "plan", strategyId: "s", startDate: "2026-11-06", days: 1, createdAt: 1 },
        tasks: [{ id: "task", planId: "plan", date: "2026-11-06", channel: "douyin", format: "video_script", topic: "主题", goal: "目标", status: "generating", contentId: null, angle: null }],
      },
    })));
    const { activePlan } = await apiV1.getState();
    expect(activePlan?.tasks[0].contentId).toBeUndefined();
    expect(activePlan?.tasks[0].angle).toBeUndefined();
  });

  it("listPublishOverview:关联任务同样收敛", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({
      overview: [{
        record: { id: "record", taskId: "task", profileId: "p", channel: "douyin", url: "https://example.com", publishedAt: 1 },
        task: { id: "task", planId: "plan", date: "2026-11-06", channel: "douyin", format: "video_script", topic: "主题", goal: "目标", status: "generating", contentId: null, angle: null },
        latestMetric: null,
      }],
    })));
    const { overview } = await apiV1.listPublishOverview();
    expect(overview[0].task?.contentId).toBeUndefined();
    expect(overview[0].task?.angle).toBeUndefined();
  });
});

it('退出再登录后旧异步任务不能借用新身份发起写入',async()=>{
 let release!:()=>void;
 const wait=new Promise<void>(r=>release=r);
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 const pending=runSessionWork(async()=>{await wait;return apiV1.switchProfile('old-profile');});
 invalidateSessionWork();setApiToken('new-session-token');release();
 await expect(pending).rejects.toThrow('登录会话已变化');
 expect(fetch).not.toHaveBeenCalled();
});
