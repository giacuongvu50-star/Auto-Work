import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
const m = vi.hoisted(() => ({ auth: vi.fn(), active: vi.fn(), tenant: vi.fn(), select: vi.fn(), where: vi.fn(), order: vi.fn(), limit: vi.fn(), insert: vi.fn(), values: vi.fn(), upsert: vi.fn() }));
vi.mock("@/lib/api/requireAuth", () => ({ requireAuth: m.auth }));
vi.mock("@/lib/db/activeProfile", () => ({ activeProfileId: m.active }));
vi.mock("@/lib/db/tenantDb", () => ({ withTenant: m.tenant }));
import { GET } from "../chat/sessions/route";
import { POST } from "../chat/sessions/[sessionId]/switch/route";
const req = new Request("http://localhost/api/v1/chat/sessions");
const params = { params: Promise.resolve({ sessionId: "s-old" }) };
beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ user: { id: "u-1" } }); m.active.mockResolvedValue("p-1");
  m.select.mockReturnValue({ from: () => ({ where: m.where }) });
  m.where.mockReturnValue({ orderBy: m.order, limit: m.limit });
  m.order.mockResolvedValue([{ id: "s-old", title: "旧对话", createdAt: 1 }]);
  m.limit.mockResolvedValue([{ profileId: "p-1" }]);
  m.insert.mockReturnValue({ values: m.values }); m.values.mockReturnValue({ onConflictDoUpdate: m.upsert });
  const db = { select: m.select, insert: m.insert, transaction: (fn: (tx: unknown) => unknown) => fn(db) };
  m.tenant.mockImplementation((_user, fn) => fn(db));
});
describe("历史接口", () => {
  it("列表需要登录", async () => {
    m.auth.mockResolvedValue({ response: new Response(null, { status: 401 }) });
    expect((await GET(req)).status).toBe(401); expect(m.tenant).not.toHaveBeenCalled();
  });
  it("无档案时不查其他档案的会话", async () => {
    m.active.mockResolvedValue(null);
    expect(await (await GET(req)).json()).toEqual({ sessions: [], profileId: null }); expect(m.select).not.toHaveBeenCalled();
  });
  it("列表按活跃档案过滤并倒序", async () => {
    expect(await (await GET(req)).json()).toEqual({ sessions: [{ id: "s-old", title: "旧对话", createdAt: 1 }], profileId: "p-1" });
    const dialect = new PgDialect();
    expect(dialect.sqlToQuery(m.where.mock.calls[0][0]).params).toEqual(["p-1"]);
    expect(dialect.sqlToQuery(m.order.mock.calls[0][0]).sql).toContain('"created_at" desc');
  });
  it("同档案切换更新指针", async () => {
    expect((await POST(req, params)).status).toBe(200);
    expect(m.values).toHaveBeenCalledWith({ key: "active_session_id", value: "s-old" });
  });
  it("不存在会话不改指针", async () => {
    m.limit.mockResolvedValue([]); expect((await POST(req, params)).status).toBe(404); expect(m.insert).not.toHaveBeenCalled();
  });
  it("跨档案不改指针", async () => {
    m.limit.mockResolvedValue([{ profileId: "p-other" }]); expect((await POST(req, params)).status).toBe(403); expect(m.insert).not.toHaveBeenCalled();
  });
  it("未选档案不切换孤儿会话", async () => {
    m.active.mockResolvedValue(null); expect((await POST(req, params)).status).toBe(403); expect(m.insert).not.toHaveBeenCalled();
  });
});
