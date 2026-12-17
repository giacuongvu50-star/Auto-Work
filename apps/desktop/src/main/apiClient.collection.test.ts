import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("./storage", () => ({ getSetting: (key: string) => key === "api_base_url" ? "https://gravity.test/api/v1" : "12345678-1234-4234-8234-123456789abc" }));
import { apiV1, setApiToken } from "./apiClient";

afterEach(() => { vi.unstubAllGlobals(); setApiToken(null); });
describe("采集复用的账号 API 客户端", () => {
  it("新增账号发送服务端必需的 ID，并解包 account 响应", async () => {
    const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const row = JSON.parse(init!.body as string);
      return new Response(JSON.stringify({ account: { ...row, profileId: "server-profile" } }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetcher);
    const account = await apiV1.addMediaAccount({ profileId: "p", channel: "xiaohongshu", displayName: "主号", profileUrl: null, lastHealthCheckAt: null, consentAt: null, consecutiveFailures: 0, autoDisabled: false });
    expect(account.id).toBeTypeOf("string");
    expect(account.createdAt).toBeTypeOf("number");
    expect(account.profileId).toBe("server-profile");
  });
});
