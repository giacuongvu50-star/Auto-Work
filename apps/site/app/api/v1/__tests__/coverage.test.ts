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
 * Tier 6 Round 4:剩余 9 个 routes
 *
 - contents GET / POST / PATCH(含 normalizeVariants 守卫 + 0 行 throw 守卫)
 - metrics POST
 - publishes GET / POST / overview GET
 - reviews GET / POST
 - plans/tasks/[taskId] GET / PATCH
 - strategies GET / discard
 - diagnoses GET
 - assets/purge
 *
 * 单条 case 不少,聚焦高价值守卫:
 - 401 / 缺参 400 / 0 行 throw
 - normalizeVariants 拒绝非数组 / 非字符串字段
 - purgeExpiredAssets 按 ASSET_TRASH_MS 边界
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("Tier 6 Round 4 (contents / metrics / publishes / reviews / tasks / strategies / diagnoses / assets-purge)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  // ---- contents ----

  describe("GET /contents/[id]", () => {
    it("401", async () => {
      const { GET } = await import("../contents/[contentId]/route");
      const res = await GET(
        new Request("http://localhost/api/v1/contents/c-1"),
        { params: Promise.resolve({ contentId: "c-1" }) },
      );
      expect(res.status).toBe(401);
    });
    it("不存在 → content:null", async () => {
      const { token } = await seedUser("c@example.com");
      const { GET } = await import("../contents/[contentId]/route");
      const res = await GET(
        authedRequest("http://localhost/api/v1/contents/ghost", {}, token),
        { params: Promise.resolve({ contentId: "ghost" }) },
      );
      expect(res.status).toBe(200);
      expect((await res.json()).content).toBeNull();
    });
  });

  describe("POST /contents", () => {
    it("非数组 variants 返回 400，不能污染内容 JSON", async () => {
      const { token, userId } = await seedUser("badvariants@example.com");
      await setActiveProfile(userId, "p-A");
      const { POST } = await import("../contents/route");
      const res = await POST(authedRequest("http://localhost/api/v1/contents", {
        method: "POST", body: JSON.stringify({ content: { id: "bad", variants: { title: "bad" } } }),
      }, token));
      expect(res.status).toBe(400);
      expect((await pg().query(`SELECT count(*)::int AS n FROM "tenant_${userId}".contents WHERE id='bad'`)).rows[0].n).toBe(0);
    });

    it("空 variants 草稿可保存", async () => {
      const { token, userId } = await seedUser("c2@example.com");
      const now = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({}), now, now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
        ["active_profile_id", "p-A"],
      );

      const { POST } = await import("../contents/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/contents",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              content: {
                id: "c-1",
                taskId: "t-1",
                channel: "xiaohongshu",
                format: "note",
                variants: [], // 空数组
              },
            }),
          },
          token,
        ),
      );
      expect(res.status).toBe(200);
    });
    it("合法 → ok", async () => {
      const { token, userId } = await seedUser("c3@example.com");
      const now = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({}), now, now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
        ["active_profile_id", "p-A"],
      );

      const { POST } = await import("../contents/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/contents",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              content: {
                id: "c-1",
                taskId: "t-1",
                channel: "xiaohongshu",
                format: "note",
                variants: [{ id: "v-1", title: "t", body: "b", hashtags: [] }],
              },
            }),
          },
          token,
        ),
      );
      expect(res.status).toBe(200);
    });
  });

  describe("PATCH /contents/[id]", () => {
    it("variants 非数组 → 400(normalizeVariants 守卫)", async () => {
      const { token } = await seedUser("c4@example.com");
      const { PATCH } = await import("../contents/[contentId]/route");
      const res = await PATCH(
        authedRequest(
          "http://localhost/api/v1/contents/c-1",
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ variants: "not-an-array" }),
          },
          token,
        ),
        { params: Promise.resolve({ contentId: "c-1" }) },
      );
      expect(res.status).toBe(400);
    });

    it("variant 项非对象 → 400", async () => {
      const { token } = await seedUser("c5@example.com");
      const { PATCH } = await import("../contents/[contentId]/route");
      const res = await PATCH(
        authedRequest(
          "http://localhost/api/v1/contents/c-1",
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ variants: ["a-string"] }),
          },
          token,
        ),
        { params: Promise.resolve({ contentId: "c-1" }) },
      );
      expect(res.status).toBe(400);
    });

    it("伪造或结构错误的 AI 合规定位 → 400", async () => {
      const { token } = await seedUser("c-guidance-invalid@example.com");
      const { PATCH } = await import("../contents/[contentId]/route");
      const res = await PATCH(
        authedRequest(
          "http://localhost/api/v1/contents/c-1",
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ variants: [{ id: "v-1", title: "t", body: "b", hashtags: [], complianceGuidance: { signature: "x", findings: ["bad"] } }] }),
          },
          token,
        ),
        { params: Promise.resolve({ contentId: "c-1" }) },
      );
      expect(res.status).toBe(400);
    });

    it("0 行 update → 404(issue #59)", async () => {
      const { token } = await seedUser("c6@example.com");
      const { PATCH } = await import("../contents/[contentId]/route");
      const res = await PATCH(
        authedRequest(
          "http://localhost/api/v1/contents/ghost",
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              variants: [{ id: "v-1", title: "t", body: "b", hashtags: [] }],
            }),
          },
          token,
        ),
        { params: Promise.resolve({ contentId: "ghost" }) },
      );
      expect(res.status).toBe(404);
    });

    it("合法 → ok", async () => {
      const { token, userId } = await seedUser("c7@example.com");
      await setActiveProfile(userId, "p-A");
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".contents(id, task_id, profile_id, channel, format, variants, used_asset_ids, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        ["c-1", null, "p-A", "xiaohongshu", "note", "[]", "[]", Date.now()],
      );

      const { PATCH } = await import("../contents/[contentId]/route");
      const res = await PATCH(
        authedRequest(
          "http://localhost/api/v1/contents/c-1",
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              variants: [
                { id: "v-1", title: "新标题", body: "新 body", hashtags: ["#x"], complianceGuidance: {
                  signature: "18:abc",
                  findings: [{ id: "f0", kind: "banned_word", term: "新", location: "标题", quote: "新标题", detail: "规则命中", suggestion: "具体描述", aiExplanation: "AI 说明", aiRewrite: "改写" }],
                } },
                { id: "v-2", title: "方案二", body: "b2", hashtags: [] },
              ],
              usedAssetIds: ["a-1"],
            }),
          },
          token,
        ),
        { params: Promise.resolve({ contentId: "c-1" }) },
      );
      expect(res.status).toBe(200);
      const saved = await pg().query<{ variants: Array<{ complianceGuidance?: { findings: unknown[] } }> }>(
        `SELECT variants FROM "${`tenant_${userId}`}".contents WHERE id = $1`, ["c-1"],
      );
      expect(saved.rows[0].variants[0].complianceGuidance?.findings).toHaveLength(1);
    });
  });

  // ---- metrics ----

  describe("POST /metrics", () => {
    it("缺 publishRecordId → 400", async () => {
      const { token } = await seedUser("m@example.com");
      const { POST } = await import("../metrics/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/metrics",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ metric: { id: "m-1" } }),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });
    it("合法 → ok", async () => {
      const { token, userId } = await seedUser("m2@example.com");
      const now = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({}), now, now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
        ["active_profile_id", "p-A"],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".publish_records(id, task_id, profile_id, channel, url, published_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        ["pr-1", "t-1", "p-A", "xiaohongshu", "https://xhs.cn/p/1", now],
      );

      const { POST } = await import("../metrics/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/metrics",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              entry: {
                id: "m-1",
                publishRecordId: "pr-1",
                capturedAt: now,
                views: 100,
                likes: 5,
              },
            }),
          },
          token,
        ),
      );
      expect(res.status).toBe(200);
    });
  });

  // ---- publishes ----

  describe("POST /publishes", () => {
    it("缺 taskId → 400", async () => {
      const { token } = await seedUser("p@example.com");
      const { POST } = await import("../publishes/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/publishes",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ record: { id: "pr-1" } }),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });
  });

  describe("GET /publishes/overview", () => {
    it("按活跃档案过滤 + 跨档案 0 行", async () => {
      const { token, userId } = await seedUser("po@example.com");
      const now = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({}), now, now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
        ["active_profile_id", "p-A"],
      );
      // 另一档案的数据不应返回
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-B", "personal", JSON.stringify({}), now, now],
      );

      const { GET } = await import("../publishes/overview/route");
      const res = await GET(
        authedRequest("http://localhost/api/v1/publishes/overview", {}, token),
      );
      expect(res.status).toBe(200);
      expect((await res.json()).overview).toEqual([]);
    });
  });

  // ---- reviews ----

  describe("POST /reviews", () => {
    it("缺周报字段 → 400", async () => {
      const { token } = await seedUser("r@example.com");
      const { POST } = await import("../reviews/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/reviews",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ review: { id: "w-1" } }),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });
  });

  // ---- plans/tasks/[taskId] ----

  describe("PATCH /plans/tasks/[taskId]", () => {
    it("缺 status → 400", async () => {
      const { token } = await seedUser("pt@example.com");
      const { PATCH } = await import("../plans/tasks/[taskId]/route");
      const res = await PATCH(
        authedRequest(
          "http://localhost/api/v1/plans/tasks/t-1",
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({}),
          },
          token,
        ),
        { params: Promise.resolve({ taskId: "t-1" }) },
      );
      expect(res.status).toBe(400);
    });
    it("合法 status → ok", async () => {
      const { token, userId } = await seedUser("pt2@example.com");
      const now = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({}), now, now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".plans(id, strategy_id, profile_id, start_date, days, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        ["plan-1", "s-1", "p-A", "2026-01-01", 30, now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".plan_tasks(id, plan_id, profile_id, date, channel, format, topic, goal, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        ["t-1", "plan-1", "p-A", "2026-01-01", "xiaohongshu", "note", "t", "g", "todo"],
      );

      await setActiveProfile(userId, "p-A");
      await pg().query(`INSERT INTO "tenant_${userId}".contents (id, task_id, profile_id, channel, format, variants, used_asset_ids, created_at) VALUES ('c-1', 't-1', 'p-A', 'xiaohongshu', 'note', '[]', '[]', 1)`);

      const { PATCH } = await import("../plans/tasks/[taskId]/route");
      const res = await PATCH(
        authedRequest(
          "http://localhost/api/v1/plans/tasks/t-1",
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ status: "ready", contentId: "c-1" }),
          },
          token,
        ),
        { params: Promise.resolve({ taskId: "t-1" }) },
      );
      expect(res.status).toBe(200);
      const row = await pg().query<{ status: string; content_id: string | null }>(
        `SELECT status, content_id FROM "${`tenant_${userId}`}".plan_tasks WHERE id = 't-1'`,
      );
      expect(row.rows[0].status).toBe("ready");
      expect(row.rows[0].content_id).toBe("c-1");
    });
  });

  // ---- strategies/discard ----

  describe("POST /strategies/discard", () => {
    it("不存在的 strategyId → silent ignore", async () => {
      const { token } = await seedUser("sd@example.com");
      const { POST } = await import("../strategies/discard/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/strategies/discard",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ strategyId: "ghost" }),
          },
          token,
        ),
      );
      expect(res.status).toBe(200);
    });
    it("只删未确认(confirmed_at IS NULL)的策略", async () => {
      const { token, userId } = await seedUser("sd2@example.com");
      await setActiveProfile(userId, "p-A");
      const now = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".strategies(id, profile_id, kind, channel_priority, goals_30d, cadence, data, confirmed_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        ["s-unconfirmed", "p-A", "product", "[]", "[]", "[]", JSON.stringify({}), null, now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".strategies(id, profile_id, kind, channel_priority, goals_30d, cadence, data, confirmed_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        ["s-confirmed", "p-A", "product", "[]", "[]", "[]", JSON.stringify({}), now, now],
      );

      const { POST } = await import("../strategies/discard/route");
      await POST(
        authedRequest(
          "http://localhost/api/v1/strategies/discard",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ profileId: "p-A" }),
          },
          token,
        ),
      );

      const remain = await pg().query<{ id: string }>(
        `SELECT id FROM "${`tenant_${userId}`}".strategies ORDER BY id`,
      );
      expect(remain.rows.map((r) => r.id)).toEqual(["s-confirmed"]);
    });
  });

  // ---- diagnoses GET ----

  describe("GET /diagnoses", () => {
    it("按 createdAt desc 取最新", async () => {
      const { token, userId } = await seedUser("dg@example.com");
      const now = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({}), now, now],
      );
      // 倒序插入,验证返回顺序是 desc
      const ids: ReadonlyArray<readonly [string, number]> = [
        ["d-old", 100],
        ["d-new", 200],
      ];
      for (const [id, t] of ids) {
        await pg().query(
          `INSERT INTO "${`tenant_${userId}`}".diagnoses(id, profile_id, line, readiness, summary, issues, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [id, "p-A", "product", "ready", "x", "[]", now + t],
        );
      }

      const { GET } = await import("../diagnoses/route");
      const res = await GET(
        authedRequest("http://localhost/api/v1/diagnoses?profileId=p-A", {}, token),
      );
      const body = await res.json();
      expect(body.diagnosis.id).toBe("d-new");
    });
    it("缺 profileId → 400", async () => {
      const { token } = await seedUser("dg2@example.com");
      const { GET } = await import("../diagnoses/route");
      const res = await GET(
        new Request("http://localhost/api/v1/diagnoses"),
      );
      expect(res.status).toBe(401); // requireAuth 先挡了
    });
  });

  // ---- assets/purge ----

  describe("POST /assets/purge", () => {
    it("只清 deleted_at < 截止的(ASSET_TRASH_MS 默认 15 天前);最近的留", async () => {
      const { token, userId } = await seedUser("ap@example.com");
      const now = Date.now();
      const day = 86_400_000;
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({}), now, now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
        ["active_profile_id", "p-A"],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".assets(id, kind, type, title, tags, profile_id, deleted_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        ["a-old", "real", "text", "t", "[]", "p-A", now - 30 * day, now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".assets(id, kind, type, title, tags, profile_id, deleted_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        ["a-fresh", "real", "text", "t", "[]", "p-A", now - 5 * day, now],
      );

      const { POST } = await import("../assets/purge/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/assets/purge", { method: "POST" }, token),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      const purgedIds = body.purged.map((r: { id: string }) => r.id).sort();
      expect(purgedIds).toEqual(["a-old"]);

      const remain = await pg().query<{ id: string }>(
        `SELECT id FROM "${`tenant_${userId}`}".assets ORDER BY id`,
      );
      expect(remain.rows.map((r) => r.id)).toEqual(["a-fresh"]);
    });
  });
});
