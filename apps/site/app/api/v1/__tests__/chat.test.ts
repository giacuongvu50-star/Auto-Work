import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

/**
 * §3 内容审核测试(PR #225):chat route(/api/v1/chat/*)— 会话管理 +
 * 消息列表 + 追加。元数据走租户 schema(per-user / per-archive 隔离)。
 *
 * 关键不变量:
- POST /chat/sessions:新建会话并设为活跃;幂等(onConflictDoNothing)
- POST /chat/sessions/[id]/messages:追加消息;幂等(同 id 重复 POST 不报错)
- GET /chat/sessions/[id]/messages:按 createdAt 升序
- 401:无 token 兜底(requireAuth)
- 跨档案隔离:档案 A 的会话/消息不在档案 B 可见
- 无活跃档案:POST /sessions → 创建时 profileId = null(建档期)
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("chat routes(/api/v1/chat/*)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe("POST /chat/sessions", () => {
    it("未登录 → 401", async () => {
      const { POST } = await import("../chat/sessions/route");
      const res = await POST(
        new Request("http://localhost/api/v1/chat/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: { id: "s-1", title: "新对话" } }),
        }),
      );
      expect(res.status).toBe(401);
    });

    it("有 token 但无活跃档案 → 创建,profile_id = null(建档期)", async () => {
      const { token, userId } = await seedUser();
      const { POST } = await import("../chat/sessions/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/chat/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: { id: "s-newbie", title: "我的新对话" } }),
        }, token),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);
      const rows = await pg().query<{ id: string; profile_id: string | null; title: string }>(
        `SELECT id, profile_id, title FROM "${`tenant_${userId}`}".chat_sessions WHERE id = 's-newbie'`,
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0].profile_id).toBeNull();
      expect(rows.rows[0].title).toBe("我的新对话");

      // 活跃 session_id 也应被设
      const kv = await pg().query<{ value: string }>(
        `SELECT value FROM "${`tenant_${userId}`}".tenant_kv WHERE key = 'active_session_id'`,
      );
      expect(kv.rows[0].value).toBe("s-newbie");
    });

    it("缺 session.id → 400", async () => {
      const { token } = await seedUser();
      const { POST } = await import("../chat/sessions/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/chat/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: { title: "没 id" } }),
        }, token),
      );
      expect(res.status).toBe(400);
    });

    it("幂等:同 id 重复 POST 不报错(不创建第二条)", async () => {
      const { token, userId } = await seedUser();
      const { POST } = await import("../chat/sessions/route");
      const payload = { session: { id: "s-idem", title: "第一次" } };
      const res1 = await POST(
        authedRequest("http://localhost/api/v1/chat/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        }, token),
      );
      expect(res1.status).toBe(200);
      const res2 = await POST(
        authedRequest("http://localhost/api/v1/chat/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: { id: "s-idem", title: "第二次" } }),
        }, token),
      );
      expect(res2.status).toBe(200);
      const rows = await pg().query<{ count: string }>(
        `SELECT COUNT(*) as count FROM "${`tenant_${userId}`}".chat_sessions WHERE id = 's-idem'`,
      );
      expect(Number(rows.rows[0].count)).toBe(1);
    });
  });

  describe("POST /chat/sessions/[id]/messages + GET", () => {
    it("未登录 → 401", async () => {
      const { POST } = await import("../chat/sessions/[sessionId]/messages/route");
      const res = await POST(
        new Request("http://localhost/api/v1/chat/sessions/s-1/messages", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ message: { id: "m-1", role: "user" } }),
        }),
        { params: Promise.resolve({ sessionId: "s-1" }) },
      );
      expect(res.status).toBe(401);
    });

    it("追加消息 + GET 按 createdAt 升序", async () => {
      const { token, userId } = await seedUser();
      const { POST: POST_MSG } = await import("../chat/sessions/[sessionId]/messages/route");
      const { GET } = await import("../chat/sessions/[sessionId]/messages/route");

      // 先建会话
      const { POST: POST_SESSION } = await import("../chat/sessions/route");
      await POST_SESSION(
        authedRequest("http://localhost/api/v1/chat/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: { id: "s-msgs", title: "对话" } }),
        }, token),
      );

      // 倒序追加 3 条 → 验证 GET 升序
      const messages: ReadonlyArray<readonly [number, string]> = [
        [300, "第三条"],
        [200, "第二条"],
        [100, "第一条"],
      ];
      for (const [createdAt, content] of messages) {
        await POST_MSG(
          authedRequest("http://localhost/api/v1/chat/sessions/s-msgs/messages", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              message: { id: `m-${createdAt}`, role: "user", content, createdAt },
            }),
          }, token),
          { params: Promise.resolve({ sessionId: "s-msgs" }) },
        );
      }

      const getRes = await GET(
        authedRequest("http://localhost/api/v1/chat/sessions/s-msgs/messages", {}, token),
        { params: Promise.resolve({ sessionId: "s-msgs" }) },
      );
      expect(getRes.status).toBe(200);
      const body = await getRes.json();
      expect(body.messages).toHaveLength(3);
      expect(body.messages.map((m: { id: string }) => m.id)).toEqual(["m-100", "m-200", "m-300"]);
    });

    it("幂等:同 id 重复 POST 不报错", async () => {
      const { token, userId } = await seedUser();
      const { POST: POST_MSG } = await import("../chat/sessions/[sessionId]/messages/route");
      const { POST: POST_SESSION } = await import("../chat/sessions/route");
      await POST_SESSION(
        authedRequest("http://localhost/api/v1/chat/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: { id: "s-idem-msg", title: "" } }),
        }, token),
      );
      const payload = (id: string) => ({
        message: { id, role: "user", content: "hi", createdAt: 1000 },
      });
      const r1 = await POST_MSG(
        authedRequest("http://localhost/api/v1/chat/sessions/s-idem-msg/messages", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload("m-1")),
        }, token),
        { params: Promise.resolve({ sessionId: "s-idem-msg" }) },
      );
      expect(r1.status).toBe(200);
      const r2 = await POST_MSG(
        authedRequest("http://localhost/api/v1/chat/sessions/s-idem-msg/messages", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload("m-1")),
        }, token),
        { params: Promise.resolve({ sessionId: "s-idem-msg" }) },
      );
      expect(r2.status).toBe(200);
      const rows = await pg().query<{ count: string }>(
        `SELECT COUNT(*) as count FROM "${`tenant_${userId}`}".chat_messages WHERE id = 'm-1'`,
      );
      expect(Number(rows.rows[0].count)).toBe(1);
    });
  });

  /**
   * 评审 #177:硬删单个会话 + 级联删消息 + 清 tenantKv.active_session_id 指针。
   * 评审计 #177 关键不变式:
   * - 事务内先 messages 后 session,任一失败整体回滚不留孤儿
   * - 跨档案保护:必须归属当前活跃档案才允许删
   * - 只删的是活跃会话时才清 active_session_id(避免误清正在聊的会话)
   * - 404 不向调用方泄露存在性
   *
   * 本批补 Tier A #2 缺口(docs/14-security-audit.md §1)。
   */
  describe("DELETE /chat/sessions/[sessionId]", () => {
    it("未登录 → 401", async () => {
      const { DELETE } = await import("../chat/sessions/[sessionId]/route");
      const res = await DELETE(
        new Request("http://localhost/api/v1/chat/sessions/s-1", { method: "DELETE" }),
        { params: Promise.resolve({ sessionId: "s-1" }) },
      );
      expect(res.status).toBe(401);
    });

    it("200 硬删成功 + messages + session + active_session_id 全清", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const schema = `tenant_${userId}`;
      // seed session + 几条 messages + 标记为活跃会话
      await pg().query(
        `INSERT INTO "${schema}".chat_sessions (id, profile_id, title, created_at)
         VALUES ($1, $2, $3, $4)`,
        ["s-del", "p-1", "待删会话", Date.now()],
      );
      await pg().query(
        `INSERT INTO "${schema}".chat_messages (id, session_id, role, content, created_at)
         VALUES ($1, $2, 'user', 'msg-1', $3), ($4, $2, 'assistant', 'reply-1', $3)`,
        ["m-del-1", "s-del", Date.now(), "m-del-2"],
      );
      await pg().query(
        `INSERT INTO "${schema}".tenant_kv (key, value)
         VALUES ('active_session_id', $1)
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        ["s-del"],
      );

      const { DELETE } = await import("../chat/sessions/[sessionId]/route");
      const res = await DELETE(
        authedRequest("http://localhost/api/v1/chat/sessions/s-del", { method: "DELETE" }, token),
        { params: Promise.resolve({ sessionId: "s-del" }) },
      );
      expect(res.status).toBe(200);

      // DB 验证:session 没了
      const session = (await pg().query(
        `SELECT id FROM "${schema}".chat_sessions WHERE id = $1`,
        ["s-del"],
      )).rows[0];
      expect(session).toBeUndefined();
      // messages 也没了(级联)
      const msgs = await pg().query<{ count: string }>(
        `SELECT COUNT(*) as count FROM "${schema}".chat_messages WHERE session_id = $1`,
        ["s-del"],
      );
      expect(Number(msgs.rows[0].count)).toBe(0);
      // active_session_id 被清空
      const active = (await pg().query(
        `SELECT value FROM "${schema}".tenant_kv WHERE key = 'active_session_id'`,
      )).rows[0];
      expect(active?.value ?? "").toBe("");
    });

    it("删非活跃会话时,active_session_id 保持原值(不误清正在聊的会话)", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const schema = `tenant_${userId}`;
      await pg().query(
        `INSERT INTO "${schema}".chat_sessions (id, profile_id, title, created_at)
         VALUES ($1, 'p-1', $2, $3), ($4, 'p-1', $5, $6)`,
        ["s-active", "活跃", Date.now(), "s-old", "旧会话", Date.now() + 1],
      );
      // 当前活跃是 s-active,要删的是 s-old(归档)
      await pg().query(
        `INSERT INTO "${schema}".tenant_kv (key, value)
         VALUES ('active_session_id', $1)
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        ["s-active"],
      );

      const { DELETE } = await import("../chat/sessions/[sessionId]/route");
      const res = await DELETE(
        authedRequest("http://localhost/api/v1/chat/sessions/s-old", { method: "DELETE" }, token),
        { params: Promise.resolve({ sessionId: "s-old" }) },
      );
      expect(res.status).toBe(200);

      // active_session_id 应该还是 s-active(没被清)
      const active = (await pg().query(
        `SELECT value FROM "${schema}".tenant_kv WHERE key = 'active_session_id'`,
      )).rows[0] as { value: string } | undefined;
      expect(active?.value).toBe("s-active");
    });

    it("404 不存在的 sessionId", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");

      const { DELETE } = await import("../chat/sessions/[sessionId]/route");
      const res = await DELETE(
        authedRequest("http://localhost/api/v1/chat/sessions/does-not-exist", { method: "DELETE" }, token),
        { params: Promise.resolve({ sessionId: "does-not-exist" }) },
      );
      expect(res.status).toBe(404);
    });

    it("403 跨档案(active=A,session 属于 B) — 防越权删别人会话", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-A");
      const schema = `tenant_${userId}`;
      // session 在 p-B 上
      await pg().query(
        `INSERT INTO "${schema}".chat_sessions (id, profile_id, title, created_at)
         VALUES ($1, 'p-B', $2, $3)`,
        ["s-cross", "跨档会话", Date.now()],
      );

      const { DELETE } = await import("../chat/sessions/[sessionId]/route");
      const res = await DELETE(
        authedRequest("http://localhost/api/v1/chat/sessions/s-cross", { method: "DELETE" }, token),
        { params: Promise.resolve({ sessionId: "s-cross" }) },
      );
      // 路由现在固定返回 403(accounts 的跨档案返回 404,两边口径不同,见 chat/sessions/[sessionId]/route.ts)。
      // 写死 403:以后谁改了口径,这条会红,逼着同时改测试和文档
      expect(res.status).toBe(403);

      // 验证 session 实际未被删
      const row = (await pg().query(
        `SELECT id FROM "${schema}".chat_sessions WHERE id = $1`,
        ["s-cross"],
      )).rows[0];
      expect(row).toBeDefined();
    });
  });
});
