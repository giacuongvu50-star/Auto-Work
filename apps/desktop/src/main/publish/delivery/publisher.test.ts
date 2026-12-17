import { describe, expect, it } from "vitest";
import { expiredWaitDeadline, extensionDispatchBlock } from "./publisher";
import type { PublishJob } from "@gravity/core";

/**
 * `extensionDispatchBlock` —— 插件路径**该不该在现在发**(docs/41 §3.2/§3.3)。
 *
 * 抽成纯函数就是为了这几条闸门:每一条都对应一次线上事故的教训(开关没开却发、账号被停用还在发、
 * 没同意就发、超频发),而它们埋在 tick 的循环里时没有任何单测盯得住。
 */
type Job = Pick<PublishJob, "channel" | "accountId" | "payload">;
const PAYLOAD = { variantId: "v", title: "标题", body: "正文", hashtags: [], coverPaths: [] };
const job = (dispatch?: "adapter" | "extension", channel: Job["channel"] = "xiaohongshu"): Job =>
  ({ channel, accountId: "acc-1", payload: { ...PAYLOAD, dispatch } });

const ctx = (over: Partial<Parameters<typeof extensionDispatchBlock>[1]> = {}) => ({
  pluginAvailable: true,
  channelEnabled: true,
  account: { autoDisabled: false },
  accountNeedsConsent: false,
  todayCount: 0,
  freqPerDay: 3,
  ...over,
});

describe("extensionDispatchBlock", () => {
  it("一切就绪就发(返 null)", () => {
    expect(extensionDispatchBlock(job("extension"), ctx())).toBeNull();
  });

  it("不声明插件路径的任务不归这条路 —— 老数据(没有 dispatch)按 adapter 处理", () => {
    expect(extensionDispatchBlock(job(), ctx())).toBe("not-extension");
    expect(extensionDispatchBlock(job("adapter"), ctx())).toBe("not-extension");
  });

  it("渠道开关没开、账号被停用、还没同意、超频 —— 各自说清", () => {
    expect(extensionDispatchBlock(job("extension"), ctx({ channelEnabled: false }))).toBe("channel-off");
    expect(extensionDispatchBlock(job("extension"), ctx({ account: undefined }))).toBe("no-account");
    expect(extensionDispatchBlock(job("extension"), ctx({ account: { autoDisabled: true } }))).toBe("account-disabled");
    expect(extensionDispatchBlock(job("extension"), ctx({ accountNeedsConsent: true }))).toBe("needs-consent");
    expect(extensionDispatchBlock(job("extension"), ctx({ todayCount: 3 }))).toBe("quota");
  });

  /**
   * 「插件没就绪」与其它几种**处置不同**:别的都是「这条任务现在不该发」,而它是「谁都发不了,
   * 等条件好了再来」—— 任务留在 queued,不标失败、不挪计划时刻(docs/41 §3.3)。
   */
  it("插件没就绪放在最后判 —— 别让「浏览器没开」盖住「这条任务压根不该发」", () => {
    expect(extensionDispatchBlock(job("extension"), ctx({ pluginAvailable: false }))).toBe("plugin-offline");
    // 渠道关着 + 插件也没开:应该说「渠道关着」,那条才是用户该去动的地方
    expect(extensionDispatchBlock(job("extension"), ctx({ pluginAvailable: false, channelEnabled: false }))).toBe("channel-off");
  });

  it("浏览器明确没登录时不派发，留在队列等登录恢复", () => {
    expect(extensionDispatchBlock(job("extension"), ctx({ login: { known: true, loggedIn: false } }))).toBe("login-required");
    expect(extensionDispatchBlock(job("extension"), ctx({ login: { known: true, loggedIn: true } }))).toBeNull();
    // 老插件/探测失败时不能据此拦发布
    expect(extensionDispatchBlock(job("extension"), ctx({ login: { known: false, loggedIn: false } }))).toBeNull();
  });
});

/**
 * 「等条件」的超时提示(docs/41 §3.3)。等是对的,**无限安静地等**不是 ——
 * 用户过两天看到一条「待发」,计划时刻是上周二,没人告诉过他没发成。
 * Phase C 起超时只写提示，不把任务转人工；连接/登录恢复后仍会继续。
 */
describe("expiredWaitDeadline", () => {
  const 中午 = new Date(2026, 8, 24, 12, 0, 0, 0).getTime();
  const 当天23点 = new Date(2026, 8, 24, 23, 0, 0, 0).getTime();
  const 次日凌晨 = new Date(2026, 8, 25, 0, 30, 0, 0).getTime();

  it("默认等到当天结束:当天之内一直等,跨天才转人工", () => {
    expect(expiredWaitDeadline(中午, 当天23点, null)).toBeNull();
    expect(expiredWaitDeadline(中午, 次日凌晨, null)).toBe(new Date(2026, 8, 24, 23, 59, 59, 999).getTime());
  });

  it("配了小时数就按小时数", () => {
    expect(expiredWaitDeadline(中午, 中午 + 3_600_000, 2)).toBeNull();
    expect(expiredWaitDeadline(中午, 中午 + 3 * 3_600_000, 2)).toBe(中午 + 2 * 3_600_000);
  });

  it("⚠️ 刚到点的任务不能立刻被判过期 —— 它一次都还没试过", () => {
    // 这条盯的是 0 / NaN 那类兜底:阈值一旦算成「计划时刻」本身,每条任务一到点就标已超时,
    // 提示失去意义。
    expect(expiredWaitDeadline(中午, 中午, null)).toBeNull();
    expect(expiredWaitDeadline(中午, 中午 + 1, Number(""))).toBeNull();
    expect(expiredWaitDeadline(中午, 中午 + 1, Number("乱填"))).toBeNull();
  });
});
