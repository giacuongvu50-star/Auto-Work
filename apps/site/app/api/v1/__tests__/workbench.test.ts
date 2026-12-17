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
 * Tier 6 Round 1 (cont):workbench/* routes
 *
 * 关键不变量:
 * - state:返回 line + profile + diagnosis + strategy + activeSessionId +
 *   session + messages + activePlan + lastPageText;空租户时大多为 null
 * - kv:键白名单(active_line / active_profile_id / active_session_id /
 *   last_page_text),其他键 → 400 "未知的 kv 键"
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("workbench routes(/api/v1/workbench/*)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe("GET /workbench/state", () => {
    it("未登录 → 401", async () => {
      const { GET } = await import("../workbench/state/route");
      const res = await GET(new Request("http://localhost/api/v1/workbench/state"));
      expect(res.status).toBe(401);
    });

    it("空租户 → 全 null + 默认结构", async () => {
      const { token } = await seedUser("wb@example.com");
      const { GET } = await import("../workbench/state/route");
      const res = await GET(authedRequest("http://localhost/api/v1/workbench/state", {}, token));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.line).toBeNull();
      expect(body.profile).toBeNull();
      expect(body.diagnosis).toBeNull();
      expect(body.strategy).toBeNull();
      expect(body.activeSessionId).toBeNull();
      expect(body.messages).toEqual([]);
      expect(body.activePlan).toBeNull();
      expect(body.lastPageText).toBeNull();
    });

    it("有 active_profile_id + session → 完整状态返回", async () => {
      const { token, userId } = await seedUser("full@example.com");

      // 直接 SQL 准备:插一个 profile + session + 一条消息
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles(id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["p-1", "product", JSON.stringify({ id: "p-1", kind: "product", name: "测试产品" }), Date.now(), Date.now()],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".chat_sessions(id, profile_id, title, created_at)
         VALUES ($1, $2, $3, $4)`,
        ["s-1", "p-1", "对话 1", Date.now()],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".chat_messages(id, session_id, role, content, created_at)
         VALUES ($1, $2, $3, $4, $5)`,
        ["m-1", "s-1", "user", "hi", Date.now()],
      );

      await pg().query(`INSERT INTO "tenant_${userId}".tenant_kv(key,value) VALUES ('active_profile_id','p-1'),('active_session_id','s-1')`);

      const { GET } = await import("../workbench/state/route");
      const res = await GET(authedRequest("http://localhost/api/v1/workbench/state", {}, token));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.line).toBeNull(); // 没设 active_line
      expect(body.profile.id).toBe("p-1");
      expect(body.activeSessionId).toBe("s-1");
      expect(body.messages).toHaveLength(1);
      expect(body.messages[0].content).toBe("hi");
      // 摘要和提示词快照都不重复读取聊天；默认接口仍保留原文。
      for (const view of ["summary", "snapshot"]) {
        const light = await (await GET(authedRequest(`http://localhost/api/v1/workbench/state?view=${view}`, {}, token))).json();
        expect(light.profile).toEqual(body.profile);
        expect(light.messages).toEqual([]);
        expect(light.activeSessionId).toBeNull();
        expect(light.session).toBeUndefined();
      }

    });
  });

  it("摘要不取计划，提示词快照保留计划且与完整视图一致", async () => {
    const { token, userId } = await seedUser("snapshot@example.com");
    const schema = `tenant_${userId}`;
    await pg().query(`INSERT INTO "${schema}".profiles(id,kind,data,created_at,updated_at) VALUES('p','product','{}',1,1)`);
    await pg().query(`INSERT INTO "${schema}".tenant_kv(key,value) VALUES('active_profile_id','p')`);
    await pg().query(`INSERT INTO "${schema}".strategies(id,profile_id,kind,channel_priority,goals_30d,cadence,data,created_at) VALUES('s','p','product','[]','[]','[]','{}',1)`);
    await pg().query(`INSERT INTO "${schema}".plans(id,strategy_id,profile_id,start_date,days,created_at) VALUES('plan','s','p','2026-11-03',1,1)`);
    await pg().query(`INSERT INTO "${schema}".plan_tasks(id,plan_id,profile_id,date,channel,format,topic,goal) VALUES('task','plan','p','2026-11-03','xiaohongshu','note','主题','目标')`);
    const { GET } = await import("../workbench/state/route");
    const read = async (query: string) => (await GET(authedRequest(`http://localhost/api/v1/workbench/state${query}`, {}, token))).json();
    const full = await read("");
    const snapshot = await read("?view=snapshot");
    const summary = await read("?view=summary");
    expect(full.activePlan.tasks).toHaveLength(1);
    expect(snapshot.activePlan).toEqual(full.activePlan);
    expect(summary.activePlan).toBeNull();
    expect(summary.strategy).toEqual(full.strategy);
    expect(summary.profile).toEqual(full.profile);
  });

  describe("GET /workbench/kv", () => {
    it("未登录 → 401", async () => {
      const { GET } = await import("../workbench/kv/route");
      const res = await GET(
        new Request("http://localhost/api/v1/workbench/kv?key=active_line"),
      );
      expect(res.status).toBe(401);
    });

    it("非法键 → 400", async () => {
      const { token } = await seedUser("kv@example.com");
      const { GET } = await import("../workbench/kv/route");
      const res = await GET(
        authedRequest("http://localhost/api/v1/workbench/kv?key=evil", {}, token),
      );
      expect(res.status).toBe(400);
    });

    it("合法键 + 无值 → value=null", async () => {
      const { token } = await seedUser("kv2@example.com");
      const { GET } = await import("../workbench/kv/route");
      const res = await GET(
        authedRequest("http://localhost/api/v1/workbench/kv?key=active_line", {}, token),
      );
      expect(res.status).toBe(200);
      expect((await res.json()).value).toBeNull();
    });

    it("合法键 + 有值 → 返回 value", async () => {
      const { token, userId } = await seedUser("kv3@example.com");
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv(key, value) VALUES ($1, $2)`,
        ["active_line", "product"],
      );

      const { GET } = await import("../workbench/kv/route");
      const res = await GET(
        authedRequest("http://localhost/api/v1/workbench/kv?key=active_line", {}, token),
      );
      expect(res.status).toBe(200);
      expect((await res.json()).value).toBe("product");
    });
  });

  describe("POST /workbench/kv", () => {
    it("合法键 + value → ok:true", async () => {
      const { token } = await seedUser("kv4@example.com");
      const { POST } = await import("../workbench/kv/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/workbench/kv",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ key: "active_line", value: "personal" }),
          },
          token,
        ),
      );
      expect(res.status).toBe(200);
      expect((await res.json()).ok).toBe(true);
    });

    it("非法键 → 400", async () => {
      const { token } = await seedUser("kv5@example.com");
      const { POST } = await import("../workbench/kv/route");
      const res = await POST(
        authedRequest(
          "http://localhost/api/v1/workbench/kv",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ key: "evil_key", value: "x" }),
          },
          token,
        ),
      );
      expect(res.status).toBe(400);
    });

    it("写两次同 key → 第二次 UPSERT,值被覆盖", async () => {
      const { token, userId } = await seedUser("kv6@example.com");
      const { POST } = await import("../workbench/kv/route");
      for (const v of ["product", "personal"]) {
        await POST(
          authedRequest(
            "http://localhost/api/v1/workbench/kv",
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ key: "active_line", value: v }),
            },
            token,
          ),
        );
      }
      const rows = await pg().query<{ value: string }>(
        `SELECT value FROM "${`tenant_${userId}`}".tenant_kv WHERE key = 'active_line'`,
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0].value).toBe("personal");
    });
  });
});