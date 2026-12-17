import { describe, expect, it } from "vitest";
import { refreshRouteFor } from "./refreshStats";
import { CHANNELS, type Channel } from "@gravity/core";
import { hasCapability } from "@gravity/core/platforms/registry";

/**
 * 账号刷新走哪条路(2026-09-28 抽出来)。
 *
 * 原先这里只有一句 `channel === "xiaohongshu"`,**其余一律走适配器** —— 没有任何能力判断。
 * 抖音因此在实机上表现为:先弹出一个 Chromium 窗口(`headless: false`),再调 stub,
 * 最后把「抖音需要企业资质认证,商业评估后立项」甩给用户。那句话本身还是错位的
 * (企业资质说的是开放平台 API,与「读账号数据」无关)。
 */
describe("refreshRouteFor", () => {
  it("小红书走扩展 —— 读用户自己浏览器里已登录的后台,不另开浏览器", () => {
    expect(refreshRouteFor("xiaohongshu")).toBe("extension");
  });

  it("抖音使用已配对插件，不启动独立浏览器", () => {
    expect(refreshRouteFor("douyin")).toBe("extension");
  });

  it("有 playwright 适配器的走适配器", () => {
    expect(refreshRouteFor("zhihu")).toBe("adapter");
  });

  it("B 站已有本人主页数据读取路径", () => {
    expect(refreshRouteFor("bilibili")).toBe("adapter");
  });

  it("判据跟着账号数据能力位走", () => {
    for (const c of CHANNELS as Channel[]) {
      if (c === "xiaohongshu" || c === "douyin") continue;
      expect(refreshRouteFor(c) === "adapter", `${c}`).toBe(hasCapability(c, "accountStats"));
    }
  });
});
