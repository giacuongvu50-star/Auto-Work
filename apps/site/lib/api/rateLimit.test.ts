import { afterEach, describe, expect, it, vi } from "vitest";
import {
  __resetRateLimitStoreForTests,
  checkRate,
  getClientIp,
  rateLimitGate,
  recordRate,
} from "./rateLimit";

function fakeReq(ip: string | null): Request {
  const headers = new Headers();
  if (ip !== null) headers.set("x-forwarded-for", ip);
  return new Request("http://localhost/api/test", { headers });
}

afterEach(() => __resetRateLimitStoreForTests());

describe("rateLimit 工具函数", () => {
  describe("getClientIp", () => {
    it("x-forwarded-for 第一段", () => {
      const req = new Request("http://localhost/test", {
        headers: { "x-forwarded-for": "1.2.3.4, 10.0.0.1, 192.168.1.1" },
      });
      expect(getClientIp(req)).toBe("1.2.3.4");
    });

    it("只有 x-real-ip", () => {
      const req = new Request("http://localhost/test", {
        headers: { "x-real-ip": "5.6.7.8" },
      });
      expect(getClientIp(req)).toBe("5.6.7.8");
    });

    it("都没有 → 兜底 0.0.0.0", () => {
      const req = new Request("http://localhost/test");
      expect(getClientIp(req)).toBe("0.0.0.0");
    });

    it("x-forwarded-for 空字符串 → 兜底", () => {
      const req = new Request("http://localhost/test", {
        headers: { "x-forwarded-for": "" },
      });
      expect(getClientIp(req)).toBe("0.0.0.0");
    });
  });

  describe("checkRate(failureOnly=false)", () => {
    const cfg = { name: "test:limit", limit: 3, windowMs: 60_000 };

    it("第一次调用 → allow + count=1", () => {
      const d = checkRate("1.1.1.1", cfg, { ok: false });
      expect(d.allow).toBe(true);
      expect(d.count).toBe(1);
      expect(d.retryAfterSec).toBe(0);
    });

    it("第 N 次调用 → count 累加", () => {
      for (let i = 1; i <= 3; i++) {
        const d = checkRate("1.1.1.1", cfg, { ok: false });
        expect(d.allow).toBe(true);
        expect(d.count).toBe(i);
      }
    });

    it("超 limit → 拒绝 + retryAfterSec > 0", () => {
      for (let i = 0; i < 3; i++) checkRate("1.1.1.1", cfg, { ok: false });
      const d = checkRate("1.1.1.1", cfg, { ok: false });
      expect(d.allow).toBe(false);
      expect(d.retryAfterSec).toBeGreaterThan(0);
    });

    it("不同 IP 隔离(同 route 不同 IP 不互相影响)", () => {
      checkRate("1.1.1.1", cfg, { ok: false });
      checkRate("1.1.1.1", cfg, { ok: false });
      checkRate("1.1.1.1", cfg, { ok: false });
      const d = checkRate("2.2.2.2", cfg, { ok: false });
      expect(d.allow).toBe(true);
      expect(d.count).toBe(1);
    });

    it("不同 route 隔离(同 IP 不同 route 不互相影响)", () => {
      const cfgA = { name: "routeA", limit: 2, windowMs: 60_000 };
      const cfgB = { name: "routeB", limit: 2, windowMs: 60_000 };
      checkRate("1.1.1.1", cfgA, { ok: false });
      checkRate("1.1.1.1", cfgA, { ok: false });
      const d = checkRate("1.1.1.1", cfgB, { ok: false });
      expect(d.allow).toBe(true);
      expect(d.count).toBe(1);
    });

    it("窗口过期后桶清零", () => {
      const now = 1_000_000;
      checkRate("1.1.1.1", cfg, { ok: false }, now);
      checkRate("1.1.1.1", cfg, { ok: false }, now);
      checkRate("1.1.1.1", cfg, { ok: false }, now);
      // 窗口外 → 新桶
      const d = checkRate("1.1.1.1", cfg, { ok: false }, now + cfg.windowMs + 1);
      expect(d.allow).toBe(true);
      expect(d.count).toBe(1);
    });
  });

  describe("checkRate(failureOnly=true)", () => {
    const cfg = { name: "test:failureOnly", limit: 3, windowMs: 60_000, failureOnly: true };

    it("成功 → 直接放行 + 不计数", () => {
      // 预占 3 次失败
      checkRate("1.1.1.1", cfg, { ok: false });
      checkRate("1.1.1.1", cfg, { ok: false });
      checkRate("1.1.1.1", cfg, { ok: false });
      // 下次成功 → 应该放行 + 清桶(下次失败可以重新开始)
      const okD = checkRate("1.1.1.1", cfg, { ok: true });
      expect(okD.allow).toBe(true);
      expect(okD.count).toBe(0);
      // 下次失败 → count=1(全新桶)
      const failD = checkRate("1.1.1.1", cfg, { ok: false });
      expect(failD.count).toBe(1);
    });
  });

  describe("rateLimitGate", () => {
    const cfg = { name: "test:gate", limit: 2, windowMs: 60_000 };

    it("未超限 → 返回 null(handler 继续)", () => {
      expect(rateLimitGate(fakeReq("1.1.1.1"), cfg)).toBeNull();
    });

    it("超限 → 返回 429 + Retry-After 头", async () => {
      rateLimitGate(fakeReq("1.1.1.1"), cfg);
      rateLimitGate(fakeReq("1.1.1.1"), cfg);
      const denied = rateLimitGate(fakeReq("1.1.1.1"), cfg);
      expect(denied).not.toBeNull();
      expect(denied!.status).toBe(429);
      expect(denied!.headers.get("retry-after")).toMatch(/^\d+$/);
      // Response body 是 ReadableStream(非字符串),需要 res.text() 或 res.json()
      const body = await denied!.json() as { error: string; retryAfterSec: number };
      expect(body.error).toMatch(/频繁/);
      expect(body.retryAfterSec).toBeGreaterThan(0);
    });
  });

  describe("recordRate helper", () => {
    it("failureOnly 模式 + ok=true → 清桶", () => {
      const cfg = { name: "test:record", limit: 5, windowMs: 60_000, failureOnly: true };
      // 预占 3 次
      rateLimitGate(fakeReq("1.1.1.1"), cfg);
      rateLimitGate(fakeReq("1.1.1.1"), cfg);
      rateLimitGate(fakeReq("1.1.1.1"), cfg);
      // 标记成功
      recordRate(fakeReq("1.1.1.1"), cfg, { ok: true });
      // 下次预占应该能进(count=1)
      const next = rateLimitGate(fakeReq("1.1.1.1"), cfg);
      expect(next).toBeNull();
    });

    it("failureOnly 真实登录链路:入口预占 + 失败回报只算一次,限额 5 就能失败 5 次", () => {
      // 评审 #286 blocker:之前失败会被计两次(入口 +1,recordRate 又 +1),限额 5 实际第 3 次就锁
      const cfg = { name: "test:login-chain", limit: 5, windowMs: 60_000, failureOnly: true };
      for (let i = 0; i < 5; i++) {
        expect(rateLimitGate(fakeReq("1.1.1.1"), cfg)).toBeNull();
        recordRate(fakeReq("1.1.1.1"), cfg, { ok: false });
      }
      expect(rateLimitGate(fakeReq("1.1.1.1"), cfg)?.status).toBe(429);
    });

    it("非 failureOnly 模式 → recordRate 是 no-op", () => {
      const cfg = { name: "test:noop", limit: 3, windowMs: 60_000 };
      // 已经预占 2 次
      rateLimitGate(fakeReq("1.1.1.1"), cfg);
      rateLimitGate(fakeReq("1.1.1.1"), cfg);
      // 即使标记 ok 也不影响(非 failureOnly 不计数 ok/fail)
      recordRate(fakeReq("1.1.1.1"), cfg, { ok: true });
      // 下次预占 → count=3(还没超 limit)
      const next = rateLimitGate(fakeReq("1.1.1.1"), cfg);
      expect(next).toBeNull();
    });
  });

  describe("惰性清理", () => {
    it("访问触发清理过期桶,避免 STORE 无限增长", () => {
      const cfg = { name: "test:cleanup", limit: 1, windowMs: 1000 };
      const now = 1_000_000;
      checkRate("1.1.1.1", cfg, { ok: false }, now);
      checkRate("2.2.2.2", cfg, { ok: false }, now);
      checkRate("3.3.3.3", cfg, { ok: false }, now);
      // 时间过了窗口
      const d = checkRate("4.4.4.4", cfg, { ok: false }, now + 2000);
      expect(d.allow).toBe(true);
      // 之前三个桶都被惰性清理(只是不能直接断言 STORE 状态)
      // 但能验证下次访问 → 全是 fresh 桶
      const again = checkRate("1.1.1.1", cfg, { ok: false });
      expect(again.count).toBe(1); // 重新计数
    });
  });

  describe("RateLimitStore 抽象(M3 Redis swap 准备)", () => {
    it("setRateLimitStore 后 incr 走自定义 store,reset 影响自定义 store", async () => {
      // 自定义 store mock:本地计数器,incr 后 count +1,超 limit 返 allow:false
      const mockCounts = new Map<string, number>();
      const mockStore = {
        incr(key: string, limit: number) {
          const count = (mockCounts.get(key) ?? 0) + 1;
          mockCounts.set(key, count);
          return {
            allow: count <= limit,
            count,
            limit,
            retryAfterSec: count > limit ? 5 : 0,
          };
        },
        clear(key: string) {
          mockCounts.delete(key);
        },
        reset() {
          mockCounts.clear();
        },
      };
      const { setRateLimitStore } = await import("./rateLimit");
      const cfg = { name: "test:mock", limit: 2, windowMs: 60_000 } as const;
      setRateLimitStore(mockStore);
      expect(checkRate("9.9.9.9", cfg, { ok: false }).allow).toBe(true); // count=1
      expect(checkRate("9.9.9.9", cfg, { ok: false }).allow).toBe(true); // count=2
      expect(checkRate("9.9.9.9", cfg, { ok: false }).allow).toBe(false); // count=3, 超 limit=2
      expect(mockCounts.get("test:mock:9.9.9.9")).toBe(3); // mock store 状态正确
      __resetRateLimitStoreForTests();
      // reset 走 mock store → 下次 incr 应该从 1 开始
      expect(checkRate("9.9.9.9", cfg, { ok: false }).count).toBe(1);
    });
  });
});
