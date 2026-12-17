import { mkdtempSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DouyinAdapter, douyinProfileUrlFromRequest } from "./douyin";

/**
 * 抖音的扫码绑定(2026-09-28 接通)。
 *
 * 浏览器自动化里能单测的部分不多,但**这两块必须测**:
 *
 * 1. **「登录成功」的判据** —— 判早了会拿到一个没登录的空 context(cookie 是空的,
 *    之后每次用都报登录失效,而绑定当时显示「成功」);判不出来则 5 分钟超时,
 *    账号被标 `autoDisabled`,用户看到的是「超时」。这条判据跑在页面里,
 *    但它是个纯函数 —— 把它抓出来在 Node 里喂各种 location 就能测。
 * 2. **浏览器运行时不删 profile** —— 清理应由调用方在启动 Chrome 前完成。
 */

/** 抓住传给 `waitForFunction` 的判据,好在 Node 里直接喂 location */
function fakePage(opts: { finalUrl?: string; pass?: boolean; resourceUrls?: string[] } = {}) {
  const calls: { predicate?: (arg: string) => boolean; arg?: string } = {};
  const listeners: ((req: { url: () => string }) => void)[] = [];
  return {
    calls,
    // playwright 的 `page.on("request")`;测试里用 emitRequest 手动喂一条
    on: vi.fn((evt: string, fn: (req: { url: () => string }) => void) => { if (evt === "request") listeners.push(fn); }),
    off: vi.fn((evt: string, fn: (req: { url: () => string }) => void) => {
      const i = listeners.indexOf(fn);
      if (evt === "request" && i >= 0) listeners.splice(i, 1);
    }),
    emitRequest: (url: string) => { for (const fn of [...listeners]) fn({ url: () => url }); },
    goto: vi.fn(async () => {}),
    evaluate: vi.fn(async () => opts.resourceUrls ?? []),
    url: vi.fn(() => opts.finalUrl ?? "https://creator.douyin.com/"),
    close: vi.fn(async () => {}),
    waitForFunction: vi.fn(async (predicate: (arg: string) => boolean, arg: string) => {
      calls.predicate = predicate;
      calls.arg = arg;
      if (opts.pass === false) throw new Error("timeout");
      return true;
    }),
  };
}

function fakeCtx(page: ReturnType<typeof fakePage>) {
  // 真目录:验证适配器不会在 Chrome 运行时删除其 profile。
  const userDataDir = mkdtempSync(join(tmpdir(), "gravity-douyin-bind-"));
  writeFileSync(join(userDataDir, "Cookies"), "上一个账号的登录态");
  const clearCookies = vi.fn(async () => {});
  return {
    userDataDir,
    clearCookies,
    ctx: { userDataDir, context: { pages: () => [page], clearCookies, newPage: async () => page } } as never,
  };
}

/** 判据在浏览器里跑,靠的是全局 `location`;Node 里没有,临时定义一个 */
function withLocation<T>(loc: { hostname: string; pathname: string }, fn: () => T): T {
  Object.defineProperty(globalThis, "location", { value: loc, configurable: true, writable: true });
  try { return fn(); } finally { delete (globalThis as Record<string, unknown>).location; }
}

afterEach(() => { vi.restoreAllMocks(); });

describe("DouyinAdapter.loginAndBind", () => {
  it("channel 是 douyin", () => {
    expect(new DouyinAdapter().channel).toBe("douyin");
  });

  it("成功后返回 cookiePath = userDataDir(cookie 由 persistent context 自落盘)", async () => {
    const page = fakePage({ pass: true });
    const { ctx, userDataDir } = fakeCtx(page);
    const r = await new DouyinAdapter().loginAndBind(ctx, { timeoutMs: 1000, identityWaitMs: 0, mainSiteWaitMs: 0 });
    expect(r.ok).toBe(true);
    // `AdapterResult` 不是判别联合(只有 `ok: boolean`),`r.ok &&` 不会把 value 收窄
    expect(r.value?.cookiePath).toBe(userDataDir);
    // 开的是登录入口页 —— 抖音未登录时这一页直接出二维码,没有独立的 /login
    expect(page.goto).toHaveBeenCalledWith("https://creator.douyin.com/", expect.anything());
  });

  it("Chrome 运行时保留 profile 目录，仅清除上下文 cookie", async () => {
    const page = fakePage({ pass: true });
    const { ctx, userDataDir, clearCookies } = fakeCtx(page);
    expect(existsSync(join(userDataDir, "Cookies")), "前置条件:目录里本来有东西").toBe(true);
    await new DouyinAdapter().loginAndBind(ctx, { timeoutMs: 1000, identityWaitMs: 0, mainSiteWaitMs: 0 });
    expect(existsSync(userDataDir), "运行中的 Chrome profile 不可被删除").toBe(true);
    expect(clearCookies).toHaveBeenCalledWith({ domain: ".douyin.com" });
  });

  it("超时要说清还有短信这一步 —— 否则用户只会以为是二维码没扫上", async () => {
    const page = fakePage({ pass: false });
    const { ctx } = fakeCtx(page);
    const r = await new DouyinAdapter().loginAndBind(ctx, { timeoutMs: 60_000, identityWaitMs: 0 });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.needsUserAction).toMatch(/短信/);
  });

  describe("「登录成功」的判据(实机:未登录停在 `/`,登录后跳 /creator-micro/home)", () => {
    async function predicate() {
      const page = fakePage({ pass: true });
      const { ctx } = fakeCtx(page);
      await new DouyinAdapter().loginAndBind(ctx, { timeoutMs: 1000, identityWaitMs: 0, mainSiteWaitMs: 0 });
      const { predicate: fn, arg } = page.calls;
      if (!fn || arg === undefined) throw new Error("没抓到判据");
      return (hostname: string, pathname: string) => withLocation({ hostname, pathname }, () => fn(arg));
    }

    it("落到 /creator-micro/* 才算登录成功", async () => {
      const ok = await predicate();
      expect(ok("creator.douyin.com", "/creator-micro/home"), "实机登录后就是这一页").toBe(true);
      expect(ok("creator.douyin.com", "/creator-micro/content/upload")).toBe(true);
    });

    it("⚠️ 未登录那一页地址不变 —— 它绝不能算成功", async () => {
      const ok = await predicate();
      // 这是抖音与小红书最大的差别:小红书有独立的 /login,抖音是**同一个地址**出二维码。
      // 判据要是写成「不在 /login 上就算登录了」,这里会当场误判。
      expect(ok("creator.douyin.com", "/")).toBe(false);
      expect(ok("creator.douyin.com", "")).toBe(false);
    });

    it("⚠️ 别的抖音域不算 —— 主站登录态不等于创作者后台登录态", async () => {
      const ok = await predicate();
      expect(ok("www.douyin.com", "/creator-micro/home")).toBe(false);
      expect(ok("douyin.com", "/creator-micro/home")).toBe(false);
      // 相似域名不能放过(`creator.douyin.com.evil.test` 这类)
      expect(ok("creator.douyin.com.evil.test", "/creator-micro/home")).toBe(false);
      expect(ok("", "/creator-micro/home")).toBe(false);
    });
  });
});

/**
 * 绑定时顺手认出本人主页链接(2026-09-28)。
 *
 * 为什么值得做:主页链接是发布时 `expectedAccountId` 的**唯一来源**,而它此前只能手填 ——
 * 填错一个字符,几天后发布会报「账号不一致」,没人会想到问题出在绑定表单里。
 * 绑定那一刻正开着一个**已登录**的浏览器,是认出它最可靠的时机。
 */
describe("douyinProfileUrlFromRequest", () => {
  // 实机抓到的那条(2026-09-28);sec_uid 按真实形态造,不用真人的
  const REAL = "https://creator.douyin.com/aweme/v1/creator/check/user/?sec_uid=MS4wLjABAAAAexampleExampleExample-_09&msToken=abc&a_bogus=def";

  it("从那条请求里取出主页链接", () => {
    expect(douyinProfileUrlFromRequest(REAL))
      .toBe("https://www.douyin.com/user/MS4wLjABAAAAexampleExampleExample-_09");
  });

  it("⚠️ 只认那一个 pathname —— 不是「任何带 sec_uid 的请求」", () => {
    // 页面因为别的原因提到某个用户 id 时,那不是当前登录身份。认错是**静默**的错误,
    // 所以宁可认不出(用户去数据中心手填),也不能认一个可能是别人的。
    for (const u of [
      "https://creator.douyin.com/aweme/v1/creator/other/?sec_uid=MS4wLjABAAAAexampleExampleExample-_09",
      "https://www.douyin.com/aweme/v1/creator/check/user/?sec_uid=MS4wLjABAAAAexampleExampleExample-_09",
      "https://mon.zijieapi.com/monitor_browser/collect/batch/?biz_id=web_bdms_cn&sec_uid=MS4wLjABAAAAexampleExampleExample-_09",
    ]) {
      expect(douyinProfileUrlFromRequest(u), u).toBeNull();
    }
  });

  it("没有 sec_uid、形状不对、或根本不是 URL —— 一律 null,不编一个", () => {
    expect(douyinProfileUrlFromRequest("https://creator.douyin.com/aweme/v1/creator/check/user/")).toBeNull();
    // 形状校验走 core 的解析器:太短的一律不认
    expect(douyinProfileUrlFromRequest("https://creator.douyin.com/aweme/v1/creator/check/user/?sec_uid=abc")).toBeNull();
    expect(douyinProfileUrlFromRequest("不是个 URL")).toBeNull();
  });

  it("绑定成功时把它一起带回去", async () => {
    const page = fakePage({ pass: true });
    const { ctx } = fakeCtx(page);
    const adapter = new DouyinAdapter();
    const bind = adapter.loginAndBind(ctx, { timeoutMs: 1000, identityWaitMs: 0 });
    page.emitRequest(REAL);
    expect((await bind).value?.profileUrl).toBe("https://www.douyin.com/user/MS4wLjABAAAAexampleExampleExample-_09");
  });

  it("监听错过早期请求时，从页面已有资源记录补出本人主页", async () => {
    const page = fakePage({ pass: true, resourceUrls: [REAL] });
    const { ctx } = fakeCtx(page);
    const r = await new DouyinAdapter().loginAndBind(ctx, { timeoutMs: 1000, identityWaitMs: 0 });
    expect(r.value?.profileUrl).toBe("https://www.douyin.com/user/MS4wLjABAAAAexampleExampleExample-_09");
  });

  it("主站第二跳只认本人入口，不把地址栏里的任意作者当本人", async () => {
    const self = "https://www.douyin.com/user/MS4wLjABAAAAexampleExampleExample-_09";
    const page = fakePage({ pass: true, finalUrl: "https://www.douyin.com/", resourceUrls: [self] });
    const { ctx } = fakeCtx(page);
    const found = await new DouyinAdapter().loginAndBind(ctx, { timeoutMs: 1000, identityWaitMs: 0, mainSiteWaitMs: 100 });
    expect(found.value?.profileUrl).toBe(self);

    const otherPage = fakePage({ pass: true, finalUrl: self });
    const other = fakeCtx(otherPage);
    const unknown = await new DouyinAdapter().loginAndBind(other.ctx, { timeoutMs: 1000, identityWaitMs: 0, mainSiteWaitMs: 0 });
    expect(unknown.value?.profileUrl).toBeUndefined();
  });

  /**
   * ⚠️ 2026-09-28 实机:账号绑上了(`autoDisabled=false`)而 `profile_url` **是空的**。
   *
   * 原因是时序 —— 地址一进 `/creator-micro/*`,登录判据就通过并立刻 return,而
   * `check/user` 是 SPA 启动之后才发的。**登录成功之后必须再等一会儿那条请求**,
   * 否则这个功能在真机上等于不存在。
   */
  it("⚠️ 登录判成功之后还要等那条请求 —— 它是 SPA 启动后才发的", async () => {
    const page = fakePage({ pass: true });
    const { ctx } = fakeCtx(page);
    const bind = new DouyinAdapter().loginAndBind(ctx, { timeoutMs: 1000, identityWaitMs: 3_000 });
    // 判据通过之后才发出来 —— 不等的话这里就丢了(实机上 `profile_url` 就是这么空的)
    await new Promise((r) => setTimeout(r, 300));
    page.emitRequest(REAL);
    expect((await bind).value?.profileUrl).toBe("https://www.douyin.com/user/MS4wLjABAAAAexampleExampleExample-_09");
  });

  it("一直等不到也要**绑定成功** —— 认不出主页链接不该让绑定失败", async () => {
    const page = fakePage({ pass: true });
    const { ctx } = fakeCtx(page);
    const r = await new DouyinAdapter().loginAndBind(ctx, { timeoutMs: 1000, identityWaitMs: 300, mainSiteWaitMs: 0 });
    expect(r.ok, "等不到身份不影响绑定").toBe(true);
    // 不带这个字段(而不是带空串),调用方据此保持原值
    expect(r.value?.profileUrl).toBeUndefined();
  });
});
