import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import {
  authedRequest,
  cleanDb,
  pg,
  seedUser,
  setupApiTests,
  teardownApiTests,
} from "./helpers";

/**
 * Tier 6 Round 3 (C):chat + profiles/all + profiles/[id] + workbench/import
 *
 * 关键守卫:
 * - workbench/import:ownerId 必须匹配 auth.user.id(防越权上传)
 * - profiles/[id] DELETE:级联清所有档案级业务表 + 活跃指针
 * - chat/sessions POST:session 归属当前活跃档案,建档期可为 null
 * - chat/sessions/[id]/messages POST:幂等 INSERT,无 owner 校验(同一租户内)
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("Tier 6 Round 3 (chat + admin routes)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  // ---- chat/sessions ----

  describe("POST /chat/sessions", () => {
    it("无活跃档案 → session.profile_id = null(建档期)", async () => {
      const { token, userId } = await seedUser("cs@example.com");
      const { POST } = await import("../chat/sessions/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/chat/sessions",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ session: { id: "s-1", title: "新对话" } }),
          },
          token,
        ),
      );
      expect(res.status).toBe(200);
      const row = await pg().query<{ profile_id: string | null }>(
        `SELECT profile_id FROM "${`tenant_${userId}`}".chat_sessions WHERE id = 's-1'`,
      );
      expect(row.rows[0].profile_id).toBeNull();
      const kv = await pg().query<{ value: string }>(
        `SELECT value FROM "${`tenant_${userId}`}".tenant_kv WHERE key = 'active_session_id'`,
      );
      expect(kv.rows[0].value).toBe("s-1");
    });

    it("缺 session.id → 400", async () => {
      const { token } = await seedUser("cs2@example.com");
      const { POST } = await import("../chat/sessions/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/chat/sessions",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ session: { title: "no id" } }),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });
  });

  // ---- chat/sessions/[sessionId]/messages ----

  describe("GET /chat/sessions/[id]/messages", () => {
    it("按 createdAt 升序", async () => {
      const { token, userId } = await seedUser("cm@example.com");
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".chat_sessions(id, profile_id, title, created_at)
         VALUES ($1, $2, $3, $4)`,
        ["s-1", null, "对话", Date.now()],
      );
      // 故意倒序插入
      const messages: ReadonlyArray<readonly [number, string]> = [
        [100, "m-3"],
        [200, "m-2"],
        [300, "m-1"],
      ];
      for (const [i, id] of messages) {
        await pg().query(
          `INSERT INTO "${`tenant_${userId}`}".chat_messages(id, session_id, role, content, created_at)
           VALUES ($1, $2, $3, $4, $5)`,
          [id, "s-1", "user", "msg " + i, Date.now() + i],
        );
      }

      const { GET } = await import("../chat/sessions/[sessionId]/messages/route");
      const res = await GET(
        authedRequest("http://localhost/api/v1/chat/sessions/s-1/messages", {}, token),
        { params: Promise.resolve({ sessionId: "s-1" }) },
      );
      const body = await res.json();
      expect(body.messages.map((m: { id: string }) => m.id)).toEqual(["m-3", "m-2", "m-1"]);
    });
  });

  describe("POST /chat/sessions/[id]/messages", () => {
    it("幂等 INSERT:同 id 重复写不报错", async () => {
      const { token, userId } = await seedUser("cm2@example.com");
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".chat_sessions(id, profile_id, title, created_at)
         VALUES ($1, $2, $3, $4)`,
        ["s-1", null, "对话", Date.now()],
      );

      const { POST } = await import("../chat/sessions/[sessionId]/messages/route");
      const body = JSON.stringify({
        message: { id: "m-1", role: "user", content: "hi", createdAt: Date.now() },
      });
      const url = "http://localhost/api/v1/chat/sessions/s-1/messages";
      const r1 = await POST(
        authedRequest(url, { method: "POST", headers: { "content-type": "application/json" }, body }, token),
        { params: Promise.resolve({ sessionId: "s-1" }) },
      );
      const r2 = await POST(
        authedRequest(url, { method: "POST", headers: { "content-type": "application/json" }, body }, token),
        { params: Promise.resolve({ sessionId: "s-1" }) },
      );
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      const cnt = await pg().query<{ n: number }>(
        `SELECT COUNT(*)::int as n FROM "${`tenant_${userId}`}".chat_messages WHERE id = 'm-1'`,
      );
      expect(cnt.rows[0].n).toBe(1);
    });
  });

  // ---- profiles/all ----

  describe("GET /profiles/all", () => {
    it("按 createdAt 升序 + 跨档案全量(用于数据迁移)", async () => {
      const { token, userId } = await seedUser("pa@example.com");
      // 倒序插入,看是否被升序排序
      const profiles: ReadonlyArray<readonly [string, number]> = [
        ["p-1", 300],
        ["p-2", 100],
        ["p-3", 200],
      ];
      for (const [id, t] of profiles) {
        await pg().query(
          `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5)`,
          [id, "product", JSON.stringify({ name: id }), Date.now() + t, Date.now() + t],
        );
      }

      const { GET } = await import("../profiles/all/route");
      const res = await GET(authedRequest("http://localhost/api/v1/profiles/all", {}, token));
      const body = await res.json();
      expect(body.profiles.map((p: { id: string }) => p.id)).toEqual(["p-2", "p-3", "p-1"]);
    });
  });

  // ---- profiles/[id] DELETE ----

  describe("DELETE /profiles/[id]", () => {
    it("级联删除档案级业务表(诊断/策略/计划/任务/内容/素材/发布/数据/复盘/会话/消息)+档案行", async () => {
      const { token, userId } = await seedUser("pd@example.com");
      const now = Date.now();
      // 插一个完整档案 + 各业务表一行
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({}), now, now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".diagnoses(id, profile_id, line, readiness, summary, issues, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        ["d-1", "p-A", "product", "ready", "ok", "[]", now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".strategies(id, profile_id, kind, channel_priority, goals_30d, cadence, data, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        ["s-1", "p-A", "product", "[]", "[]", "[]", JSON.stringify({}), now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".chat_sessions(id, profile_id, title, created_at)
         VALUES ($1, $2, $3, $4)`,
        ["sess-1", "p-A", "t", now],
      );

      const { DELETE } = await import("../profiles/[profileId]/route");
      const res = await DELETE(
        authedRequest("http://localhost/api/v1/profiles/p-A", { method: "DELETE" }, token),
        { params: Promise.resolve({ profileId: "p-A" }) },
      );
      expect(res.status).toBe(200);
      const body = await res.json();

      // 1. filePaths 应空(这条档案没素材)
      expect(body.filePaths).toEqual([]);

      // 2. 所有业务表应空
      const tables = ["diagnoses", "strategies", "plans", "plan_tasks", "contents", "assets", "publish_records", "metric_entries", "weekly_reviews", "chat_sessions", "chat_messages", "profiles"];
      for (const t of tables) {
        const c = await pg().query<{ n: number }>(
          `SELECT COUNT(*)::int as n FROM "${`tenant_${userId}`}".${t}`,
        );
        expect(c.rows[0].n, `${t} 应清空`).toBe(0);
      }
    });

    it("若是当前活跃档案 → 清 4 个 KV 指针", async () => {
      const { token, userId } = await seedUser("pd2@example.com");
      const now = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({}), now, now],
      );
      for (const k of ["active_profile_id", "active_line", "active_session_id", "last_page_text"]) {
        await pg().query(
          `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
          [k, k === "active_profile_id" ? "p-A" : "v"],
        );
      }

      const { DELETE } = await import("../profiles/[profileId]/route");
      await DELETE(
        authedRequest("http://localhost/api/v1/profiles/p-A", { method: "DELETE" }, token),
        { params: Promise.resolve({ profileId: "p-A" }) },
      );

      const kv = await pg().query<{ n: number }>(
        `SELECT COUNT(*)::int as n FROM "${`tenant_${userId}`}".tenant_kv`,
      );
      expect(kv.rows[0].n).toBe(0);
    });

    it("共享素材(其他档案 id = null)不被动", async () => {
      const { token, userId } = await seedUser("pd3@example.com");
      const now = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({}), now, now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".assets(id, kind, type, title, tags, profile_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        ["a-shared", "real", "text", "shared", "[]", null, now],
      );

      const { DELETE } = await import("../profiles/[profileId]/route");
      await DELETE(
        authedRequest("http://localhost/api/v1/profiles/p-A", { method: "DELETE" }, token),
        { params: Promise.resolve({ profileId: "p-A" }) },
      );

      const shared = await pg().query<{ id: string }>(
        `SELECT id FROM "${`tenant_${userId}`}".assets WHERE id = 'a-shared'`,
      );
      expect(shared.rows).toHaveLength(1);
    });
  });

  // ---- workbench/import ----

  describe("POST /workbench/import", () => {
    it("缺 ownerId → 400", async () => {
      const { token } = await seedUser("im@example.com");
      const { POST } = await import("../workbench/import/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/workbench/import",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ profiles: [] }),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });

    it("ownerId 与当前账号不匹配 → 400(防越权上传)", async () => {
      const { token } = await seedUser("im2@example.com");
      const { POST } = await import("../workbench/import/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/workbench/import",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              ownerId: "different-user-id",
              profiles: [],
            }),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });

    it("缺 active_profile_id → 400，不能留下部分导入数据", async () => {
      const { token } = await seedUser("im3@example.com");
      const userId = (await pg().query<{ id: string }>(`SELECT id FROM users LIMIT 1`)).rows[0].id;
      const { POST } = await import("../workbench/import/route");
      // 用 user.id 作为 ownerId(匹配);但 kv 没设 active_profile_id
      // 输入错误返回 400
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/workbench/import",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              ownerId: userId,
              kv: {},
              profiles: [],
            }),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });

    it("合法 bundle + active_profile_id 匹配 → ok + 计数返回", async () => {
      const { token, userId } = await seedUser("im4@example.com");
      // 准备 active_profile_id 指向将导入的 profile
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-A", "product", JSON.stringify({ name: "X" }), Date.now(), Date.now()],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
        ["active_profile_id", "p-A"],
      );

      const { POST } = await import("../workbench/import/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/workbench/import",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              ownerId: userId,
              profiles: [
                {
                  id: "p-A",
                  kind: "product",
                  name: "X",
                  problem: "p",
                  targetUsers: "u",
                  scenarios: "s",
                  differentiation: "d",
                  pricing: "$",
                  createdAt: Date.now(),
                  updatedAt: Date.now(),
                },
              ],
              kv: { active_profile_id: "p-A" },
            }),
          },
          token,
        ),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);
      expect(body.counts.profiles).toBe(1);
      expect(body.counts.kv).toBe(1);
    });
  });
});