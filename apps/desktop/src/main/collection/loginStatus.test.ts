import { afterEach, describe, expect, it, vi } from "vitest";
import { LoginStatusCollector } from "./loginStatus";

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("桌面端登录状态聚合", () => {
  it("向扩展发一次探测并只接受对应 requestId 的结果", async () => {
    const collector = new LoginStatusCollector();
    const send = vi.fn();
    collector.connect(send);
    const pending = collector.query("zhihu");
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "LOGIN_STATUS", channel: "zhihu" }));
    const requestId = (send.mock.calls[0][0] as { requestId: string }).requestId;
    expect(collector.receive({ type: "LOGIN_STATUS_RESULT", requestId: "other", channel: "zhihu", known: true, loggedIn: true })).toBe(true);
    expect(collector.receive({ type: "LOGIN_STATUS_RESULT", requestId, channel: "zhihu", known: true, loggedIn: true })).toBe(true);
    await expect(pending).resolves.toEqual({ known: true, loggedIn: true });
  });

  it("老扩展不回应时超时为未知，不伪造成未登录", async () => {
    vi.useFakeTimers();
    const collector = new LoginStatusCollector();
    collector.connect(vi.fn());
    const pending = collector.query("xiaohongshu");
    await vi.advanceTimersByTimeAsync(2_001);
    await expect(pending).resolves.toEqual({ known: false, loggedIn: false, message: "登录状态读取超时" });
  });

  it("已知结果在十秒内复用，避免每次焦点都问扩展", async () => {
    const collector = new LoginStatusCollector();
    const send = vi.fn();
    collector.connect(send);
    const first = collector.query("bilibili");
    const requestId = (send.mock.calls[0][0] as { requestId: string }).requestId;
    collector.receive({ type: "LOGIN_STATUS_RESULT", requestId, channel: "bilibili", known: true, loggedIn: false });
    await first;
    await expect(collector.query("bilibili")).resolves.toEqual({ known: true, loggedIn: false });
    expect(send).toHaveBeenCalledTimes(1);
    await expect(collector.query("bilibili", { fresh: true })).resolves.toBeTruthy();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("断开时挂起的探测直接返回未知，不留下未处理的 Promise", async () => {
    const collector = new LoginStatusCollector();
    collector.connect(vi.fn());
    const pending = collector.query("douyin");
    collector.disconnect();
    await expect(pending).resolves.toEqual({ known: false, loggedIn: false, message: "浏览器连接已断开" });
  });
});
