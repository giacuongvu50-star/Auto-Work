import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import {
  authedRequest,
  cleanDb,
  pg,
  seedUser,
  setActiveProfile,
  setupApiTests,
  teardownApiTests,
} from "./helpers";

/**
 * Tier 6 Round 3 (A + B):assets + domain (plans / tasks / strategies / diagnoses)
 *
 * 不写满 25 个 route,聚焦高价值 + 关键守卫:
 * - 鉴权 (401)
 * - 缺参 400
 * - 跨档案隔离
 * - 软删/物理删区别
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("Tier 6 Round 3 (assets + domain)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  // ---- assets ----

  describe("GET /assets", () => {
    it("401", async () => {
      const { GET } = await import("../assets/route");
      const res = await GET(new Request("http://localhost/api/v1/assets"));
      expect(res.status).toBe(401);
    });
    it("无活跃档案 → assets:[]", async () => {
      const { token } = await seedUser("a@example.com");
      const { GET } = await import("../assets/route");
      const res = await GET(authedRequest("http://localhost/api/v1/assets", {}, token));
      expect(res.status).toBe(200);
      expect((await res.json()).assets).toEqual([]);
    });
  });

  describe("POST /assets", () => {
    it("无活跃档案 + 未声明 shared → 400", async () => {
      const { token } = await seedUser("a2@example.com");
      const { POST } = await import("../assets/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/assets",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ asset: { id: "a-1", kind: "real", type: "text", title: "t" } }),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });
    it("shared=true 允许无档案(profileId=null)", async () => {
      const { token, userId } = await seedUser("a3@example.com");
      const { POST } = await import("../assets/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/assets",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              asset: { id: "a-shared", kind: "real", type: "text", title: "共享" },
              shared: true,
            }),
          },
          token,
        ),
      );
      expect(res.status).toBe(200);
      const row = await pg().query<{ profile_id: string | null }>(
        `SELECT profile_id FROM "${`tenant_${userId}`}".assets WHERE id = 'a-shared'`,
      );
      expect(row.rows[0].profile_id).toBeNull();
    });
    it("缺 id 或 title → 400", async () => {
      const { token } = await seedUser("a4@example.com");
      const { POST } = await import("../assets/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/assets",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ asset: { kind: "real" } }),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });
  });

  describe("DELETE /assets/[assetId]", () => {
    it("无活跃档案 → 400", async () => {
      const { token } = await seedUser("a5@example.com");
      const { DELETE } = await import("../assets/[assetId]/route");
      const res = await DELETE(
        authedRequest("http://localhost/api/v1/assets/a-1", { method: "DELETE" }, token),
        { params: Promise.resolve({ assetId: "a-1" }) },
      );
      expect(res.status).toBe(400);
    });
    it("其他档案的素材 → 404(防跨档案删除)", async () => {
      const { token, userId } = await seedUser("a6@example.com");
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({}), Date.now(), Date.now()],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
        ["active_profile_id", "p-A"],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".assets(id, kind, type, title, tags, profile_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        ["a-A", "real", "text", "A 的素材", "[]", "p-B", Date.now()], // p-B 不是活跃档案
      );

      const { DELETE } = await import("../assets/[assetId]/route");
      const res = await DELETE(
        authedRequest("http://localhost/api/v1/assets/a-A", { method: "DELETE" }, token),
        { params: Promise.resolve({ assetId: "a-A" }) },
      );
      expect(res.status).toBe(404);
    });
    it("软删:deletedAt 写入,行不物理删", async () => {
      const { token, userId } = await seedUser("a7@example.com");
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({}), Date.now(), Date.now()],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
        ["active_profile_id", "p-A"],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".assets(id, kind, type, title, tags, profile_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        ["a-A", "real", "text", "A 的素材", "[]", "p-A", Date.now()],
      );

      const { DELETE } = await import("../assets/[assetId]/route");
      const res = await DELETE(
        authedRequest("http://localhost/api/v1/assets/a-A", { method: "DELETE" }, token),
        { params: Promise.resolve({ assetId: "a-A" }) },
      );
      expect(res.status).toBe(200);
      const row = await pg().query<{ deleted_at: number | null }>(
        `SELECT deleted_at FROM "${`tenant_${userId}`}".assets WHERE id = 'a-A'`,
      );
      expect(row.rows[0].deleted_at).not.toBeNull();
    });
  });

  describe("POST /assets/[assetId]/restore", () => {
    it("还原 deleted_at → null", async () => {
      const { token, userId } = await seedUser("a8@example.com");
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({}), Date.now(), Date.now()],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
        ["active_profile_id", "p-A"],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".assets(id, kind, type, title, tags, profile_id, deleted_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        ["a-A", "real", "text", "t", "[]", "p-A", Date.now() - 1000, Date.now()],
      );

      const { POST } = await import("../assets/[assetId]/restore/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/assets/a-A/restore",
          { method: "POST" },
          token,
        ),
        { params: Promise.resolve({ assetId: "a-A" }) },
      );
      expect(res.status).toBe(200);
      const row = await pg().query<{ deleted_at: number | null }>(
        `SELECT deleted_at FROM "${`tenant_${userId}`}".assets WHERE id = 'a-A'`,
      );
      expect(row.rows[0].deleted_at).toBeNull();
    });
  });

  // ---- plans / plan_tasks ----

  describe("POST /plans", () => {
    it("缺 planId 或 strategyId → 400", async () => {
      const { token } = await seedUser("p@example.com");
      const { POST } = await import("../plans/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/plans",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({}),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });
    it("合法 plan + tasks → ok + DB 写入", async () => {
      const { token, userId } = await seedUser("p2@example.com");
      await setActiveProfile(userId, "p-A");
      await pg().query(`INSERT INTO "tenant_${userId}".strategies (id, profile_id, kind, channel_priority, goals_30d, cadence, data, created_at) VALUES ('s-1', 'p-A', 'product', '[]', '[]', '[]', '{}', 1)`);
      const now = Date.now();
      const { POST } = await import("../plans/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/plans",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              plan: {
                id: "plan-1",
                strategyId: "s-1",
                startDate: "2026-01-01",
                days: 30,
                createdAt: now,
              },
              tasks: [
                {
                  id: "t-1",
                  planId: "plan-1",
                  date: "2026-01-01",
                  channel: "xiaohongshu",
                  format: "note",
                  topic: "t1",
                  goal: "g",
                  status: "todo",
                },
              ],
            }),
          },
          token,
        ),
      );
      expect(res.status).toBe(200);
      const r = await pg().query<{ n: number }>(
        `SELECT COUNT(*)::int as n FROM "${`tenant_${userId}`}".plan_tasks WHERE plan_id = 'plan-1'`,
      );
      expect(r.rows[0].n).toBe(1);
    });
  });

  describe("GET /plans/tasks", () => {
    it("缺 planId → 400", async () => {
      const { token } = await seedUser("pt@example.com");
      const { GET } = await import("../plans/tasks/route");
      const res = await GET(authedRequest("http://localhost/api/v1/plans/tasks", {}, token));
      expect(res.status).toBe(400);
    });
  });

  // ---- strategies ----

  describe("POST /strategies", () => {
    it("非法 kind → 400", async () => {
      const { token } = await seedUser("st@example.com");
      const { POST } = await import("../strategies/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/strategies",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              strategy: { id: "s-bad", profileId: "p-1", kind: "weird" },
            }),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });
  });

  describe("POST /strategies/confirm", () => {
    it("不存在的 strategyId → 404，不报告确认成功", async () => {
      const { token } = await seedUser("sc@example.com");
      const { POST } = await import("../strategies/confirm/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/strategies/confirm",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ strategyId: "ghost" }),
          },
          token,
        ),
      );
      expect(res.status).toBe(404);
    });
    it("写 confirmed_at = now", async () => {
      const { token, userId } = await seedUser("sc2@example.com");
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({}), Date.now(), Date.now()],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".strategies(id, profile_id, kind, channel_priority, goals_30d, cadence, data, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        ["s-1", "p-A", "product", "[]", "[]", "[]", JSON.stringify({}), Date.now()],
      );

      await setActiveProfile(userId, "p-A");
      const { POST } = await import("../strategies/confirm/route");
      const before = Date.now();
      await POST(
        authedRequest(
          "http://localhost/api/v1/strategies/confirm",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ strategyId: "s-1" }),
          },
          token,
        ),
      );
      const after = Date.now();
      const row = await pg().query<{ confirmed_at: number | null }>(
        `SELECT confirmed_at FROM "${`tenant_${userId}`}".strategies WHERE id = 's-1'`,
      );
      expect(Number(row.rows[0].confirmed_at)).toBeGreaterThanOrEqual(before);
      expect(Number(row.rows[0].confirmed_at)).toBeLessThanOrEqual(after);
    });
  });

  // ---- workbench/reset (already cleared KV via POST) ----

  describe("POST /workbench/reset", () => {
    it("清 4 个 KV 键(架构性)", async () => {
      const { token, userId } = await seedUser("wr@example.com");
      for (const k of ["active_line", "active_profile_id", "active_session_id", "last_page_text"]) {
        await pg().query(
          `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
          [k, "v"],
        );
      }

      const { POST } = await import("../workbench/reset/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/workbench/reset", { method: "POST" }, token),
      );
      expect(res.status).toBe(200);
      const kv = await pg().query<{ n: number }>(
        `SELECT COUNT(*)::int as n FROM "${`tenant_${userId}`}".tenant_kv`,
      );
      expect(kv.rows[0].n).toBe(0);
    });
  });
});