import { beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ rows: [] as unknown[][], writes: vi.fn() }));
vi.mock("@/lib/api/requireAuth", () => ({ requireAuth: async () => ({ user: { id: "u" } }) }));
vi.mock("@/lib/db/activeProfile", () => ({ activeProfileId: async () => "p" }));
vi.mock("@/lib/db/workspaceContext", () => ({ withRequestTenant: async (_r: unknown, _u: unknown, fn: (db: unknown) => unknown) => {
  const tx = { select: () => ({ from: () => ({ where: () => ({ limit: async () => mock.rows.shift() ?? [] }) }) }), insert: () => ({ values: (value: unknown) => { mock.writes(value); return { onConflictDoNothing: async () => {} }; } }) };
  return fn({ transaction: (fn: (db: unknown) => unknown) => fn(tx) });
} }));
import { POST } from "./route";
const plan = { id: "plan", strategyId: "s", profileId: "p", startDate: "2026-10-21" };
const task = { id: "task", planId: "plan", profileId: "p", channel: "xiaohongshu", format: "note" };
const request = (body: unknown) => new Request("http://localhost/api/v1/plans", { method: "POST", body: JSON.stringify(body) });
beforeEach(() => { mock.rows = []; mock.writes.mockClear(); });
it("rejects mismatched task plan and non-array tasks before writing", async () => {
  for (const tasks of [{}, [{ ...task, planId: "other" }]]) expect((await POST(request({ plan, tasks }))).status).toBe(400);
  expect(mock.writes).not.toHaveBeenCalled();
});
it("rejects a stale workspace even before selecting a strategy", async () => {
  expect((await POST(request({ plan: { ...plan, profileId: "old" }, tasks: [] }))).status).toBe(409);
  expect(mock.writes).not.toHaveBeenCalled();
});
it("rejects a missing or foreign strategy", async () => {
  expect((await POST(request({ plan, tasks: [] }))).status).toBe(409);
  expect(mock.writes).not.toHaveBeenCalled();
});
it("rejects reused IDs belonging to another plan or workspace", async () => {
  mock.rows = [[{ id: "s", profileId: "p" }], [{ profileId: "other", strategyId: "s" }]];
  expect((await POST(request({ plan, tasks: [] }))).status).toBe(409);
  mock.rows = [[{ id: "s", profileId: "p" }], [], [{ profileId: "p", planId: "other" }]];
  expect((await POST(request({ plan, tasks: [task] }))).status).toBe(409);
  expect(mock.writes).not.toHaveBeenCalled();
});
it("saves valid plan and tasks after ownership checks", async () => {
  mock.rows = [[{ id: "s", profileId: "p" }], [], []];
  expect((await POST(request({ plan, tasks: [task] }))).status).toBe(200);
  expect(mock.writes).toHaveBeenCalledTimes(2);
});
