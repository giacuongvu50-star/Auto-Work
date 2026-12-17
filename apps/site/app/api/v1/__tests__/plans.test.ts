import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

/**
 * §3 内容审核测试:plans route(/api/v1/plans)—— 某策略最新计划 + 计划 + 任务 保存。
 */
const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("plans routes(/api/v1/plans)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe("GET /plans", () => {
    it("未登录 → 401", async () => {
      const { GET } = await import("../plans/route");
      const res = await GET(
        new Request("http://localhost/api/v1/plans?strategyId=s-1"),
      );
      expect(res.status).toBe(401);
    });

    it("缺 strategyId → 400", async () => {
      const { token } = await seedUser();
      const { GET } = await import("../plans/route");
      const res = await GET(authedRequest("http://localhost/api/v1/plans", {}, token));
      expect(res.status).toBe(400);
    });

    it("合法 + 无数据 → plan:null", async () => {
      const { token } = await seedUser();
      const { GET } = await import("../plans/route");
      const res = await GET(
        authedRequest("http://localhost/api/v1/plans?strategyId=strategy-1", {}, token),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.plan).toBeNull();
    });
  });

  describe("POST /plans", () => {
    it("无活跃档案 → 400", async () => {
      const { token } = await seedUser();
      const { POST } = await import("../plans/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/plans", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            plan: { id: "pl-1", strategyId: "s-1", startDate: "2026-09-01", days: 30 },
            tasks: [],
          }),
        }, token),
      );
      expect(res.status).toBe(400);
    });

    it("合法 → 200 + 写 plan 表", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      await pg().query(`INSERT INTO "tenant_${userId}".strategies (id, profile_id, kind, channel_priority, goals_30d, cadence, data, created_at) VALUES ('s-1', 'p-1', 'product', '[]', '[]', '[]', '{}', 1)`);
      const { POST } = await import("../plans/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/plans", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            plan: { id: "pl-1", strategyId: "s-1", startDate: "2026-09-01", days: 30 },
            tasks: [],
          }),
        }, token),
      );
      expect(res.status).toBe(200);
      const rows = await pg().query<{ id: string; profile_id: string; days: number }>(
        `SELECT id, profile_id, days FROM "${`tenant_${userId}`}".plans WHERE id = 'pl-1'`,
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0].profile_id).toBe("p-1");
      expect(rows.rows[0].days).toBe(30);
    });
  });
});
