import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

/**
 * §3 测试:strategies route(/api/v1/strategies)—— 策略列表 + 保存。
 */
const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("strategies routes(/api/v1/strategies)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe("GET /strategies", () => {
    it("未登录 → 401", async () => {
      const { GET } = await import("../strategies/route");
      const res = await GET(new Request("http://localhost/api/v1/strategies"));
      expect(res.status).toBe(401);
    });

    it("缺 profileId → 400", async () => {
      const { token } = await seedUser();
      const { GET } = await import("../strategies/route");
      const res = await GET(authedRequest("http://localhost/api/v1/strategies", {}, token));
      expect(res.status).toBe(400);
    });

    it("有 token + profileId,尚无策略 → strategy: null", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const { GET } = await import("../strategies/route");
      const res = await GET(authedRequest("http://localhost/api/v1/strategies?profileId=p-1", {}, token));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.strategy).toBeNull();
    });
  });

  describe("POST /strategies", () => {
    it("无活跃档案 → 400", async () => {
      const { token } = await seedUser();
      const { POST } = await import("../strategies/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/strategies", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            strategy: {
              id: "s-1", kind: "product", positioning: "p",
              channelPriority: [], goals30d: [], topicDirections: [], cadence: [],
            },
          }),
        }, token),
      );
      expect(res.status).toBe(400);
    });
  });

  /**
   * 评审 §3 段"策略可改" / PR #258:单条策略 PATCH 路由。
   *
   * 关键不变式(路线图 + 代码顶部注释):
   * 1. confirmedAt 必须保留 —— 编辑策略是改细节,不应撤销"已确认"状态
   * 2. 跨档案保护:返回 404(不是 403),不向调用方泄露 id 存在性
   * 3. body 是完整 Strategy 对象(不是 partial),服务端整体覆盖 data jsonb
   *    + 顶层 channelPriority / goals30d / cadence
   */
  describe("PATCH /strategies/:id", () => {
    it("不可更换策略身份，省略类型时保留个人策略，读取修复旧正文归属", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1", "personal");
      const schema = `tenant_${userId}`;
      await pg().query(`INSERT INTO "${schema}".strategies (id,profile_id,kind,channel_priority,goals_30d,cadence,data,confirmed_at,created_at)
        VALUES ('s-1','p-1','personal','[]','[]','[]','{"id":"wrong","profileId":"wrong","kind":"product"}',1000,2000)`);
      const { GET } = await import("../strategies/route");
      expect(await (await GET(authedRequest("http://localhost/api/v1/strategies?profileId=p-1", {}, token))).json()).toMatchObject({strategy:{id:"s-1",profileId:"p-1",kind:"personal"}});
      const { PATCH } = await import("../strategies/[id]/route");
      const send = (strategy: object) => PATCH(authedRequest("http://localhost/api/v1/strategies/s-1", {method:"PATCH",body:JSON.stringify({strategy})},token),{params:Promise.resolve({id:"s-1"})});
      for (const change of [{ id:"wrong" }, { profileId:"wrong" }, { kind:"product" }, { kind:"invalid" }]) {
        expect((await send({id:"s-1",...change})).status).toBe(400);
      }
      expect((await send({id:"s-1",createdAt:9999,confirmedAt:9999})).status).toBe(200);
      const data = await (await GET(authedRequest("http://localhost/api/v1/strategies?profileId=p-1",{},token))).json();
      expect(data.strategy).toMatchObject({id:"s-1",profileId:"p-1",kind:"personal",createdAt:2000,confirmedAt:1000});
    });

    it("未登录 → 401", async () => {
      const { PATCH } = await import("../strategies/[id]/route");
      const res = await PATCH(
        new Request("http://localhost/api/v1/strategies/s-1", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ strategy: { id: "s-1" } }),
        }),
        { params: Promise.resolve({ id: "s-1" }) },
      );
      expect(res.status).toBe(401);
    });

    it("200 编辑成功 + 顶层字段 + confirmedAt 保留", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const schema = `tenant_${userId}`;
      // seed 一条 confirmed strategy,confirmedAt = 1000
      await pg().query(
        `INSERT INTO "${schema}".strategies
         (id, profile_id, kind, channel_priority, goals_30d, cadence, data, confirmed_at, created_at)
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9)`,
        [
          "s-1", "p-1", "product",
          JSON.stringify(["xiaohongshu"]),
          JSON.stringify([]),
          JSON.stringify([]),
          JSON.stringify({ positioning: "old", pricing: "old" }),
          1000,
          Date.now(),
        ],
      );

      const { PATCH } = await import("../strategies/[id]/route");
      const res = await PATCH(
        authedRequest("http://localhost/api/v1/strategies/s-1", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            strategy: {
              id: "s-1",
              kind: "product",
              channelPriority: ["zhihu", "bilibili"],
              goals30d: [],
              cadence: [],
              positioning: "new positioning",
              pricing: "new pricing",
            },
          }),
        }, token),
        { params: Promise.resolve({ id: "s-1" }) },
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);

      // DB 验证:channelPriority 改了,confirmedAt 没动(评审不变式)
      // 注:node-postgres 默认把 bigint 返 string,这里 Number() 强转;drizzle 用 mode:"number"
      // 时会自动转,但裸 pg().query() 是 raw 驱动层。
      const row = (await pg().query(`SELECT channel_priority, confirmed_at, data FROM "${schema}".strategies WHERE id = $1`, ["s-1"])).rows[0];
      expect(row.channel_priority).toEqual(["zhihu", "bilibili"]);
      expect(Number(row.confirmed_at)).toBe(1000); // 关键不变式
      expect(row.data.positioning).toBe("new positioning");
      expect(row.data.pricing).toBe("new pricing");
    });

    it("404 跨档案(active=A,strategy 属于 B) — 防横向越权", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-A"); // active = p-A
      const schema = `tenant_${userId}`;
      // 但策略行挂在 p-B 上
      await pg().query(
        `INSERT INTO "${schema}".strategies
         (id, profile_id, kind, channel_priority, goals_30d, cadence, data, confirmed_at, created_at)
         VALUES ($1, $2, $3, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '{}'::jsonb, NULL, $4)`,
        ["s-cross", "p-B", "product", Date.now()],
      );

      const { PATCH } = await import("../strategies/[id]/route");
      const res = await PATCH(
        authedRequest("http://localhost/api/v1/strategies/s-cross", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ strategy: { id: "s-cross" } }),
        }, token),
        { params: Promise.resolve({ id: "s-cross" }) },
      );
      // 评审要求:用 404 不是 403,不向调用方泄露 id 存在性
      expect(res.status).toBe(404);
    });

    it("404 不存在的 id", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");

      const { PATCH } = await import("../strategies/[id]/route");
      const res = await PATCH(
        authedRequest("http://localhost/api/v1/strategies/does-not-exist", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ strategy: { id: "does-not-exist" } }),
        }, token),
        { params: Promise.resolve({ id: "does-not-exist" }) },
      );
      expect(res.status).toBe(404);
    });
  });
});
