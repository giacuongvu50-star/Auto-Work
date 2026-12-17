import { describe, expect, it, vi } from "vitest";
import { checkPublishLinkStatus } from "./publishLinkStatus";

const response = (status: number) => vi.fn(async () => ({ ok: status >= 200 && status < 300, status }) as Response);

describe("publish link status", () => {
  it("accepts successful responses", async () => {
    expect(await checkPublishLinkStatus("https://example.com/post", "zhihu", response(200))).toBe("active");
  });

  // 小红书**连请求都不发**:无登录态 HEAD 一律 302 → /404,连 xiaohongshu.com 首页都是
  // 404(2026-09-23 实测),探测零信息量。发出去只是白等 5 秒,还可能被当成限流。
  it("小红书记录不探测,直接给 unverifiable —— 一次请求都不发", async () => {
    const request = response(404);
    expect(await checkPublishLinkStatus("https://www.xiaohongshu.com/explore/note", "xiaohongshu", request)).toBe("unverifiable");
    expect(request, "小红书不该发探测请求").not.toHaveBeenCalled();
  });

  it("keeps reliable 404 and 410 responses broken for other channels", async () => {
    expect(await checkPublishLinkStatus("https://example.com/post", "zhihu", response(404))).toBe("broken");
    expect(await checkPublishLinkStatus("https://example.com/post", "zhihu", response(410))).toBe("broken");
  });

  it("treats rate limits, server errors and network failures as unknown", async () => {
    expect(await checkPublishLinkStatus("https://example.com/post", "zhihu", response(429))).toBe("unknown");
    expect(await checkPublishLinkStatus("https://example.com/post", "zhihu", response(503))).toBe("unknown");
    expect(await checkPublishLinkStatus("https://example.com/post", "zhihu", vi.fn(async () => { throw new Error("offline"); }))).toBe("unknown");
  });
});
