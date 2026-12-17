import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ db: vi.fn(() => { throw new Error("非法请求不应访问业务数据库"); }) }));
vi.mock("@/lib/api/requireAuth", () => ({ requireAuth: async () => ({ user: { id: "user" } }) }));
vi.mock("@/lib/admin/requireAdmin", () => ({ requireWrite: async () => ({ user: { id: "admin" } }) }));
vi.mock("@/lib/admin/audit", () => ({ audited: (_actor: string, _action: string, _target: string, fn: () => unknown) => fn() }));
vi.mock("@/lib/db/client", () => ({ getDb: mocks.db }));
vi.mock("@/lib/db/tenantDb", () => ({ withTenant: mocks.db }));
import { POST as bind } from "./channel-accounts/[id]/bind/route";
import { POST as publish } from "./channel-accounts/[id]/publish/route";
import { POST as clone } from "./profiles/clone-from-template/route";
import { PATCH as plan } from "./admin/users/[id]/plan/route";
import { POST as clear } from "./admin/alerts/clear-dedupe/route";
const params = { params: Promise.resolve({ id: "id" }) };
const routes = [bind, publish, clone, plan, clear];
const request = (body: unknown) => new Request("http://localhost/api/v1/test", { method: "POST", body: JSON.stringify(body) });
beforeEach(() => { mocks.db.mockClear(); });
it.each([null, [], "text", 12, true].map(body => [body]))("非对象请求 %j 返回 400，不抛异常或访问数据库", async body => {
  for (const route of routes) expect((await route(request(body), params)).status).toBe(400);
  expect(mocks.db).not.toHaveBeenCalled();
});
it("必要字符串和发布模式不能通过类型断言绕过校验", async () => {
  expect((await bind(request({ displayName: 3, platformUserId: [] }), params)).status).toBe(400);
  expect((await publish(request({ body: {}, publishMode: "now" }), params)).status).toBe(400);
  expect((await publish(request({ body: "正文", publishMode: "invalid" }), params)).status).toBe(400);
  expect((await clone(request({ templateSlug: {}, profileName: 3, line: "product" }))).status).toBe(400);
  expect((await clear(request({ tenantId: {}, templateKey: [], dedupeKey: 3 }))).status).toBe(400);
  expect(mocks.db).not.toHaveBeenCalled();
});
