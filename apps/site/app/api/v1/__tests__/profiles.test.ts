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
 * Tier 6 Round 2:profiles/* routes
 *
 * 关键不变量:
 * - GET /profiles:返当前活跃档案(无则 null)
 * - POST /profiles:upsert profile + 收养建档期孤儿会话(按 createdAt)
 * - DELETE /profiles:清 active_profile_id + last_page_text,不删档案行
 * - POST /profiles/switch:切档案,同步 active_line + active_session_id
 * - GET /profiles/all:全量(用于数据迁移)
 * - DELETE /profiles/[id]:删档案行 + 关联业务
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("profiles routes(/api/v1/profiles/*)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe("GET /profiles", () => {
    it("未登录 → 401", async () => {
      const { GET } = await import("../profiles/route");
      const res = await GET(new Request("http://localhost/api/v1/profiles"));
      expect(res.status).toBe(401);
    });

    it("无活跃档案 → profile:null", async () => {
      const { token } = await seedUser("p@example.com");
      const { GET } = await import("../profiles/route");
      const res = await GET(authedRequest("http://localhost/api/v1/profiles", {}, token));
      expect(res.status).toBe(200);
      expect((await res.json()).profile).toBeNull();
    });

    it("有活跃档案 → 返档案数据", async () => {
      const { token, userId } = await seedUser("p2@example.com");
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-1", "product", JSON.stringify({ name: "X" }), Date.now(), Date.now()],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
        ["active_profile_id", "p-1"],
      );

      const { GET } = await import("../profiles/route");
      const res = await GET(authedRequest("http://localhost/api/v1/profiles", {}, token));
      const body = await res.json();
      expect(body.profile.id).toBe("p-1");
      expect(body.profile.name).toBe("X");
    });
  });

  describe("POST /profiles", () => {
    it("合法档案 → ok:true + active_profile_id 设上", async () => {
      const { token, userId } = await seedUser("p3@example.com");
      const { POST } = await import("../profiles/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/profiles",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              profile: {
                id: "p-1",
                kind: "product",
                name: "产品 X",
                problem: "p",
                targetUsers: "u",
                scenarios: "s",
                differentiation: "d",
                pricing: "$",
                createdAt: Date.now(),
                updatedAt: Date.now(),
              },
            }),
          },
          token,
        ),
      );
      expect(res.status).toBe(200);
      expect((await res.json()).ok).toBe(true);

      const kv = await pg().query<{ value: string }>(
        `SELECT value FROM "${`tenant_${userId}`}".tenant_kv WHERE key = 'active_profile_id'`,
      );
      expect(kv.rows[0].value).toBe("p-1");
    });

    it("非法档案(kind 不在 product/personal)→ 400", async () => {
      const { token } = await seedUser("p4@example.com");
      const { POST } = await import("../profiles/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/profiles",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              profile: { id: "p-bad", kind: "weird", name: "x" },
            }),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });

    it("重复 id → upsert(更新分支)", async () => {
      const { token } = await seedUser("p5@example.com");
      const { POST } = await import("../profiles/route");
      const now = Date.now();
      const baseBody = {
        id: "p-1",
        kind: "product",
        name: "v1",
        problem: "p",
        targetUsers: "u",
        scenarios: "s",
        differentiation: "d",
        pricing: "$",
        createdAt: now,
        updatedAt: now,
      };
      // 第一次
      await POST(
        authedRequest(
          "http://localhost/api/v1/profiles",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ profile: baseBody }),
          },
          token,
        ),
      );
      // 第二次(更新 name)
      await POST(
        authedRequest(
          "http://localhost/api/v1/profiles",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ profile: { ...baseBody, name: "v2" } }),
          },
          token,
        ),
      );

      const { GET } = await import("../profiles/route");
      const after = await GET(authedRequest("http://localhost/api/v1/profiles", {}, token));
      const body = await after.json();
      expect(body.profile.name).toBe("v2");
    });

    it("建档前有孤儿 session → 收养(PR #113 🔴 守卫)", async () => {
      const { token, userId } = await seedUser("p6@example.com");
      // 在建档前有一条 session
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".chat_sessions(id, profile_id, title, created_at)
         VALUES ($1, $2, $3, $4)`,
        ["orphan-1", null, "建档期", Date.now() - 1000],
      );
      await pg().query(`INSERT INTO "tenant_${userId}".tenant_kv(key,value) VALUES('active_session_id','orphan-1')`);

      const { POST } = await import("../profiles/route");
      const futureCreatedAt = Date.now(); // 未来 → orphan 创建时间 < futureCreatedAt 满足 lt 条件
      await POST(
        authedRequest(
          "http://localhost/api/v1/profiles",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              profile: {
                id: "p-new",
                kind: "product",
                name: "新档案",
                problem: "p",
                targetUsers: "u",
                scenarios: "s",
                differentiation: "d",
                pricing: "$",
                createdAt: futureCreatedAt,
                updatedAt: futureCreatedAt,
              },
            }),
          },
          token,
        ),
      );

      const row = await pg().query<{ profile_id: string }>(
        `SELECT profile_id FROM "${`tenant_${userId}`}".chat_sessions WHERE id = 'orphan-1'`,
      );
      expect(row.rows[0].profile_id).toBe("p-new");
    });
  });

  describe("DELETE /profiles", () => {
    it("清 active_profile_id + last_page_text,档案行不删", async () => {
      const { token, userId } = await seedUser("p7@example.com");
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-1", "product", JSON.stringify({}), Date.now(), Date.now()],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
        ["active_profile_id", "p-1"],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
        ["last_page_text", "abc"],
      );

      const { DELETE } = await import("../profiles/route");
      const res = await DELETE(
        authedRequest("http://localhost/api/v1/profiles", { method: "DELETE" }, token),
      );
      expect(res.status).toBe(200);

      const kv = await pg().query<{ key: string }>(
        `SELECT key FROM "${`tenant_${userId}`}".tenant_kv WHERE key IN ('active_profile_id', 'last_page_text')`,
      );
      expect(kv.rows).toHaveLength(0);

      // 档案行还在
      const profile = await pg().query<{ id: string }>(
        `SELECT id FROM "${`tenant_${userId}`}".profiles WHERE id = 'p-1'`,
      );
      expect(profile.rows).toHaveLength(1);
    });
  });

  describe("POST /profiles/switch", () => {
    it("切换:同步 active_line = profile.kind + active_session_id = 该档案最新 session", async () => {
      const { token, userId } = await seedUser("sw@example.com");
      // 两个档案:product + personal
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-prod", "product", JSON.stringify({}), Date.now(), Date.now()],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-pers", "personal", JSON.stringify({}), Date.now() + 100, Date.now() + 100],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".chat_sessions(id, profile_id, title, created_at)
         VALUES ($1, $2, $3, $4)`,
        ["s-pers-1", "p-pers", "个人对话", Date.now()],
      );

      const { POST } = await import("../profiles/switch/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/profiles/switch",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ profileId: "p-pers" }),
          },
          token,
        ),
      );
      expect(res.status).toBe(200);

      const kv = await pg().query<{ key: string; value: string }>(
        `SELECT key, value FROM "${`tenant_${userId}`}".tenant_kv WHERE key IN ('active_profile_id', 'active_line', 'active_session_id') ORDER BY key`,
      );
      const map = Object.fromEntries(kv.rows.map((r) => [r.key, r.value]));
      expect(map.active_profile_id).toBe("p-pers");
      expect(map.active_line).toBe("personal");
      expect(map.active_session_id).toBe("s-pers-1");
    });

    it("不存在的 profileId → 400", async () => {
      const { token } = await seedUser("sw2@example.com");
      const { POST } = await import("../profiles/switch/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/profiles/switch",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ profileId: "ghost" }),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });
  });

  // ============================================================
  // 软删 / 回收站覆盖(PR #150 配套)
  //
  // 9 条 case 来自 docs/07-DB测试缺口清单 §3.1 + PR #150 review 高优级项。
  // 注意:#2 重复归档幂等 在 fix/profile-soft-delete-server 当前实现下 **会失败**:
  //   archive/route.ts:23 缺 `and(isNull(profiles.deletedAt))` 守卫,重复归档会
  //   把 deletedAt 重置成最新时间戳,等于把 15 天回收期无限续期。
  //   这是 PR #150 review 的高优级 #1,代码修好后本 case 转绿。
  // ============================================================

  describe("POST /profiles/[id]/archive — 软删", () => {
    it("归档当前活跃档案 → 清 active_profile_id / active_session_id / active_line / last_page_text", async () => {
      const { token, userId } = await seedUser("arch-active@example.com");
      const now = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ('p-act', 'product', $1::jsonb, $2, $3)`,
        [JSON.stringify({ name: "活跃档案" }), now, now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value)
         VALUES ('active_profile_id', 'p-act'),
                ('active_session_id', 's-1'),
                ('active_line', 'product'),
                ('last_page_text', 'workbench')`,
      );

      const { POST } = await import("../profiles/[profileId]/archive/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/profiles/p-act/archive",
          { method: "POST" },
          token,
        ),
        { params: Promise.resolve({ profileId: "p-act" }) },
      );
      expect(res.status).toBe(200);
      expect((await res.json()).ok).toBe(true);

      // 4 个 kv 都应被删
      const kv = await pg().query<{ key: string }>(
        `SELECT key FROM "${`tenant_${userId}`}".tenant_kv
         WHERE key IN ('active_profile_id','active_session_id','active_line','last_page_text')`,
      );
      expect(kv.rows).toHaveLength(0);

      // 档案行 deleted_at 已置
      const row = await pg().query<{ deleted_at: string }>(
        `SELECT deleted_at FROM "${`tenant_${userId}`}".profiles WHERE id = 'p-act'`,
      );
      expect(Number(row.rows[0].deleted_at)).toBeGreaterThan(0);
    });

    it("重复归档同一档案 → deletedAt 不变(防 15 天回收期被无限续期)", async () => {
      const { token, userId } = await seedUser("arch-rearch@example.com");
      const t0 = Date.now() - 1000;
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at, deleted_at)
         VALUES ('p-1', 'product', '{}'::jsonb, $1, $2, $3)`,
        [t0, t0, t0],
      );
      const initialDeletedAt = t0;

      const { POST } = await import("../profiles/[profileId]/archive/route");
      // 等几毫秒确保 Date.now() 必然大于 t0 —— 若代码无视 isNull 守卫,
      // 第二次 archive 会把 deleted_at 写成 Date.now()(更大),断言失败。
      await new Promise((r) => setTimeout(r, 10));
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/profiles/p-1/archive",
          { method: "POST" },
          token,
        ),
        { params: Promise.resolve({ profileId: "p-1" }) },
      );
      expect(res.status).toBe(200);

      const row = await pg().query<{ deleted_at: string }>(
        `SELECT deleted_at FROM "${`tenant_${userId}`}".profiles WHERE id = 'p-1'`,
      );
      expect(Number(row.rows[0].deleted_at)).toBe(initialDeletedAt);
    });

    it("归档非活跃档案 → 4 个 kv 不动(指向别的档案)", async () => {
      const { token, userId } = await seedUser("arch-notactive@example.com");
      const now = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ('p-a', 'product', '{}'::jsonb, $1, $2)`,
        [now, now],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ('p-b', 'personal', '{}'::jsonb, $1, $2)`,
        [now + 100, now + 100],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES
         ('active_profile_id', 'p-a'),
         ('active_session_id', 's-a'),
         ('active_line', 'product'),
         ('last_page_text', 'workbench')`,
      );

      const { POST } = await import("../profiles/[profileId]/archive/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/profiles/p-b/archive",
          { method: "POST" },
          token,
        ),
        { params: Promise.resolve({ profileId: "p-b" }) },
      );
      expect(res.status).toBe(200);

      // 4 个 kv 应都还在指向 A
      const kv = await pg().query<{ key: string; value: string }>(
        `SELECT key, value FROM "${`tenant_${userId}`}".tenant_kv
         WHERE key IN ('active_profile_id','active_session_id','active_line','last_page_text')
         ORDER BY key`,
      );
      expect(kv.rows.map((r) => r.key)).toEqual([
        "active_line",
        "active_profile_id",
        "active_session_id",
        "last_page_text",
      ]);
      expect(Object.fromEntries(kv.rows.map((r) => [r.key, r.value]))).toEqual({
        active_line: "product",
        active_profile_id: "p-a",
        active_session_id: "s-a",
        last_page_text: "workbench",
      });
    });
  });

  describe("POST /profiles/[id]/restore — 还原", () => {
    it("还原已归档档案 → deletedAt 清空,业务数据保留", async () => {
      const { token, userId } = await seedUser("restore-ok@example.com");
      const ts = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at, deleted_at)
         VALUES ('p-r', 'product', $1::jsonb, $2, $3, $4)`,
        [JSON.stringify({ name: "回收站里的档案" }), ts - 2000, ts - 1000, ts],
      );

      const { POST } = await import("../profiles/[profileId]/restore/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/profiles/p-r/restore",
          { method: "POST" },
          token,
        ),
        { params: Promise.resolve({ profileId: "p-r" }) },
      );
      expect(res.status).toBe(200);

      const row = await pg().query<{ deleted_at: string | null; data: unknown }>(
        `SELECT deleted_at, data FROM "${`tenant_${userId}`}".profiles WHERE id = 'p-r'`,
      );
      expect(row.rows[0].deleted_at).toBeNull();
      expect((row.rows[0].data as { name: string }).name).toBe("回收站里的档案");
    });

    it("非归档档案还原幂等成功", async () => {
      const { token, userId } = await seedUser("restore-notarch@example.com");
      const ts = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ('p-na', 'product', '{}'::jsonb, $1, $2)`,
        [ts, ts],
      );

      const { POST } = await import("../profiles/[profileId]/restore/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/profiles/p-na/restore",
          { method: "POST" },
          token,
        ),
        { params: Promise.resolve({ profileId: "p-na" }) },
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, alreadyRestored: true });
    });
  });

  describe("GET /profiles/archived — 回收站列表", () => {
    it("仅返 deletedAt != null 的档案,按 deletedAt 倒序", async () => {
      const { token, userId } = await seedUser("archived-list@example.com");
      const now = Date.now();
      // 活跃档案不应出现在列表里
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ('p-active', 'product', $1::jsonb, $2, $3)`,
        [JSON.stringify({ name: "活跃" }), now, now],
      );
      // B 删除较早,C 删除较晚 → 期望顺序 [C, B]
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at, deleted_at)
         VALUES ('p-B', 'product', $1::jsonb, $2, $3, $4)`,
        [JSON.stringify({ name: "B" }), now - 3000, now - 3000, now - 2000],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at, deleted_at)
         VALUES ('p-C', 'product', $1::jsonb, $2, $3, $4)`,
        [JSON.stringify({ name: "C" }), now - 2000, now - 2000, now],
      );

      const { GET } = await import("../profiles/archived/route");
      const res = await GET(
        authedRequest("http://localhost/api/v1/profiles/archived", {}, token),
      );
      const body = await res.json();
      // 顺序:最近删除的在前;C (deleted_at=now) → B (deleted_at=now-2000)
      expect(body.profiles.map((p: { id: string }) => p.id)).toEqual(["p-C", "p-B"]);
      // 活跃档案绝不能混进回收站列表
      expect(body.profiles.map((p: { id: string }) => p.id)).not.toContain("p-active");
      // deletedAt 透出
      expect(body.profiles[0].deletedAt).toBe(now);
      expect(body.profiles[1].deletedAt).toBe(now - 2000);
    });
  });

  describe("GET /profiles — 活跃指针兜底(已归档不应回数据)", () => {
    it("active_profile_id 指向已归档档案 → profile:null", async () => {
      const { token, userId } = await seedUser("active-trash@example.com");
      const now = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at, deleted_at)
         VALUES ('p-act', 'product', '{}'::jsonb, $1, $2, $3)`,
        [now - 100, now - 100, now],  // 已归档
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ('active_profile_id', 'p-act')`,
      );

      const { GET } = await import("../profiles/route");
      const res = await GET(authedRequest("http://localhost/api/v1/profiles", {}, token));
      const body = await res.json();
      expect(body.profile).toBeNull();
    });
  });

  describe("GET /profiles/all 排除已归档", () => {
    it("已归档档案不出现在切换器列表里", async () => {
      const { token, userId } = await seedUser("all-noarch@example.com");
      const now = Date.now();
      // 活跃 A
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ('p-A', 'product', $1::jsonb, $2, $3)`,
        [JSON.stringify({ name: "A" }), now, now],
      );
      // 已归档 B
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at, deleted_at)
         VALUES ('p-B', 'personal', $1::jsonb, $2, $3, $4)`,
        [JSON.stringify({ name: "B" }), now, now, now],
      );

      const { GET } = await import("../profiles/all/route");
      const res = await GET(authedRequest("http://localhost/api/v1/profiles/all", {}, token));
      const body = await res.json();
      const ids = body.profiles.map((p: { id: string }) => p.id);
      expect(ids).toContain("p-A");
      expect(ids).not.toContain("p-B");
    });
  });

  describe("POST /profiles/switch 拒已归档", () => {
    it("切档到已归档档案 → 400(归档 → 必须先还原)", async () => {
      const { token, userId } = await seedUser("switch-trash@example.com");
      const now = Date.now();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at, deleted_at)
         VALUES ('p-tr', 'product', '{}'::jsonb, $1, $2, $3)`,
        [now, now, now],
      );

      const { POST } = await import("../profiles/switch/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/profiles/switch",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ profileId: "p-tr" }),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });
  });
});
