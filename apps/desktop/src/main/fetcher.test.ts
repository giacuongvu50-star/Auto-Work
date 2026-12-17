import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `fetchPageText` 的 signal 行为测试(评审 #154 真实 dogfooding)。
 *
 * 链路前提:`service.ts:sendMessage` 35s 兜底 → `tools.ts:executeTool` → 透传到
 * `fetchPageText(url, signal)` → 这里必须立即结束抓取,避免主进程请求挂在 35s+。
 *
 * 用 `vi.mock("electron")` 替换 BrowserWindow,只断言 fetchPageText 的信号
 * 透传行为,不真起隐藏窗口。
 */

class FakeBrowserWindow {
  destroyed = false;
  loadURL = vi.fn().mockResolvedValue(undefined);
  webContents = {
    setWindowOpenHandler: vi.fn(),
    on: vi.fn(),
    executeJavaScript: vi.fn(),
  };
  destroy(): void {
    this.destroyed = true;
  }
}

let fakeInstances: FakeBrowserWindow[] = [];

vi.mock("electron", () => ({
  BrowserWindow: vi.fn().mockImplementation(function () {
    const inst = new FakeBrowserWindow();
    fakeInstances.push(inst);
    return inst;
  }),
}));

let fetcher: typeof import("./fetcher");

beforeEach(async () => {
  vi.resetModules();
  fakeInstances = [];
  vi.doMock("electron", () => ({
    BrowserWindow: vi.fn().mockImplementation(function () {
      const inst = new FakeBrowserWindow();
      fakeInstances.push(inst);
      return inst;
    }),
  }));
  fetcher = await import("./fetcher");
});

afterEach(() => {
  vi.doUnmock("electron");
});

describe("fetchPageText signal 透传", () => {
  it("signal 已 abort → fetch 立即被调一次但 reject,转 ok=false", async () => {
    const realFetch = globalThis.fetch;
    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
      // fetch 仍被调,但 signal 已 abort → 立即 reject
      if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
      throw new Error("should not reach");
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    try {
      const controller = new AbortController();
      controller.abort();
      const res = await fetcher.fetchPageText("https://example.com/", controller.signal);
      expect(res.ok).toBe(false);
      // 关键:fetch 立即被 abort 拒绝,不会真去网络拉资源
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("signal 中途 abort → fetch 抛 AbortError,转 ok=false", async () => {
    const realFetch = globalThis.fetch;
    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
      return await new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    try {
      const controller = new AbortController();
      const pending = fetcher.fetchPageText("https://example.com/", controller.signal);
      await new Promise((r) => setTimeout(r, 10));
      controller.abort();
      const res = await pending;
      expect(res.ok).toBe(false);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("external signal 中途 abort → fetch 立即收到 abort 事件(通过 AbortSignal.any 合并)", async () => {
    const realFetch = globalThis.fetch;
    let fetchAbortFired = false;
    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
      return await new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => {
          fetchAbortFired = true;
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    try {
      const controller = new AbortController();
      const pending = fetcher.fetchPageText("https://example.com/", controller.signal);
      await new Promise((r) => setTimeout(r, 10));
      controller.abort();
      const res = await pending;
      expect(fetchAbortFired).toBe(true);
      expect(res.ok).toBe(false);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("不传 signal 时仍走原静态路径(回归基线)", async () => {
    const realFetch = globalThis.fetch;
    const html = `<html><head><title>产品</title><meta name="description" content="d"></head><body>${"X".repeat(300)}</body></html>`;
    const fetchSpy = vi.fn(async () => new Response(html, { status: 200 }));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    try {
      const res = await fetcher.fetchPageText("https://example.com/");
      expect(res.ok).toBe(true);
      expect(res.text).toContain("产品");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("signal 已 abort → fetchRendered 立即拆窗,不挂 20s 硬超时", async () => {
    const realFetch = globalThis.fetch;
    const fetchSpy = vi.fn(); // 静态分支必然走 catch → ok:false → fallback fetchRendered
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    try {
      const controller = new AbortController();
      controller.abort();
      const start = Date.now();
      const res = await fetcher.fetchPageText("https://example.com/", controller.signal);
      const elapsed = Date.now() - start;
      expect(res.ok).toBe(false);
      // fetchRendered 应当立即 finish,不挂 20s
      expect(elapsed).toBeLessThan(500);
      // BrowserWindow 被构造一次(走兜底分支),并立即被 destroy
      expect(fakeInstances.length).toBe(1);
      expect(fakeInstances[0].destroyed).toBe(true);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
describe("product page content", () => {
  it("rejects installer links before network or browser rendering", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    try {
      const result = await fetcher.fetchPageText("https://example.com/setup.exe?download=1");
      expect(result.unsupported).toBe(true);
      expect(spy).not.toHaveBeenCalled();
      expect(fakeInstances).toHaveLength(0);
    } finally { spy.mockRestore(); }
  });
  it("rejects binary responses at extensionless download endpoints", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("binary", { headers: { "content-type": "application/octet-stream" } }));
    try {
      expect((await fetcher.fetchPageText("https://example.com/download?id=1")).unsupported).toBe(true);
      expect(fakeInstances).toHaveLength(0);
    } finally { spy.mockRestore(); }
  });
  it("extracts relevant links and more than the former 4000 character limit", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(`<title>Product</title><a href="/guide">快速入门</a><p>${"正文".repeat(2600)}</p>`, { headers: { "content-type": "text/html" } }));
    try {
      const result = await fetcher.fetchPageText("https://example.com/");
      expect(result.text!.length).toBeGreaterThan(4000);
      expect(result.links).toEqual([{ url: "https://example.com/guide", label: "快速入门" }]);
    } finally { spy.mockRestore(); }
  });
});

describe("renderer deadlines", () => {
  it("resolves and destroys the window even when extraction never returns", async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("short"));
    try {
      const pending = fetcher.fetchPageText("https://example.com/");
      await vi.advanceTimersByTimeAsync(0);
      const window = fakeInstances[0];
      window.webContents.executeJavaScript.mockImplementation(() => new Promise(() => {}));
      const loaded = window.webContents.on.mock.calls.find(([event]) => event === "did-finish-load")?.[1];
      loaded();
      await vi.advanceTimersByTimeAsync(20_000);
      // Static text may be retained, but the renderer must not keep the call pending.
      expect((await pending).text).toContain("short");
      expect(window.destroyed).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally { spy.mockRestore(); vi.useRealTimers(); }
  });
  it("does not return stale static success after the user cancels rendering", async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("short"));
    try {
      const controller = new AbortController();
      const pending = fetcher.fetchPageText("https://example.com/", controller.signal);
      await vi.advanceTimersByTimeAsync(0);
      controller.abort();
      expect(await pending).toMatchObject({ ok: false, error: "抓取已取消" });
      expect(fakeInstances[0].destroyed).toBe(true);
    } finally { spy.mockRestore(); vi.useRealTimers(); }
  });
});
