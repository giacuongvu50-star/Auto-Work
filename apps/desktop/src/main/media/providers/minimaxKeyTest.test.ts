import { describe, expect, it, vi } from "vitest";
import { testMiniMaxKey } from "./minimaxKeyTest";

describe("testMiniMaxKey", () => {
  it("returns error when key is missing", async () => {
    const fetcher = vi.fn();
    const res = await testMiniMaxKey("", fetcher);
    expect(res).toEqual({ ok: false, message: "未配置 MiniMax Key" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("returns ok on domestic api.minimaxi.com HTTP 200 with status_code 0", async () => {
    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe("https://api.minimaxi.com/v1/files/list?purpose=t2a_async_input");
      expect((init?.headers as Record<string, string>)?.Authorization).toBe("Bearer mm-live-key");
      return new Response(JSON.stringify({ files: [], base_resp: { status_code: 0, status_msg: "success" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const res = await testMiniMaxKey("mm-live-key", fetcher);
    expect(res.ok).toBe(true);
    expect(res.message).toContain("api.minimaxi.com");
    expect(res.message).toContain("未产生费用");
  });

  it("explains domestic vs international mismatch on HTTP 200 + status_code 1004 / 2049", async () => {
    for (const code of [1004, 2049]) {
      const fetcher = vi.fn(async () =>
        new Response(JSON.stringify({ base_resp: { status_code: code, status_msg: "login fail" } }), { status: 200 }),
      );
      const res = await testMiniMaxKey("mm-intl-key", fetcher);
      expect(res.ok).toBe(false);
      expect(res.message).toContain("api.minimaxi.com");
      expect(res.message).toContain("minimax.io");
    }
  });

  it("explains auth failure on HTTP 401", async () => {
    const fetcher = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: "invalid api key" } }), { status: 401 }),
    );
    const res = await testMiniMaxKey("bad-key", fetcher);
    expect(res.ok).toBe(false);
    expect(res.message).toContain("鉴权失败");
  });

  it("reports insufficient balance clearly on status_code 1008", async () => {
    const fetcher = vi.fn(async () =>
      new Response(JSON.stringify({ base_resp: { status_code: 1008, status_msg: "insufficient balance" } }), {
        status: 200,
      }),
    );
    const res = await testMiniMaxKey("mm-empty-balance", fetcher);
    expect(res.ok).toBe(false);
    expect(res.message).toContain("余额不足");
  });

  it("treats rate limit (1002 / 429) as valid key with clear note", async () => {
    const fetcher = vi.fn(async () =>
      new Response(JSON.stringify({ base_resp: { status_code: 1002, status_msg: "rate limit" } }), { status: 429 }),
    );
    const res = await testMiniMaxKey("mm-rate-limited", fetcher);
    expect(res.ok).toBe(true);
    expect(res.message).toContain("限流");
  });

  it("returns sanitized network error on fetch rejection", async () => {
    const fetcher = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    const res = await testMiniMaxKey("mm-key", fetcher, () => "连接超时");
    expect(res).toEqual({ ok: false, message: "网络错误：连接超时" });
  });
});
