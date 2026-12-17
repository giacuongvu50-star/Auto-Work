import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

/**
 * §3 测试:publishes route(/api/v1/publishes)—— 发布历史记录。
 */
const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("publishes routes(/api/v1/publishes)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe("GET /publishes/overview", () => {
    it("未登录 → 401", async () => {
      const { GET } = await import("../publishes/overview/route");
      const res = await GET(new Request("http://localhost/api/v1/publishes/overview"));
      expect(res.status).toBe(401);
    });

    it("有 token + 档案,尚无发布记录 → overview: []", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const { GET } = await import("../publishes/overview/route");
      const res = await GET(authedRequest("http://localhost/api/v1/publishes/overview", {}, token));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.overview).toEqual([]);
    });

    /**
     * 2026-09-23 实机:用户在平台上删了旧作品、也确认了删除,可采集面板的作品下拉里
     * **还留着那一条** —— 「我只有一个作品,列表里有两个」。总览是给「当前在平台上的作品」
     * 用的(挑作品采集、按渠道计数),已确认删除的不该在里面;历史留在任务详情里。
     */
    it("已确认删除的作品不进总览", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const schema = `tenant_${userId}`;
      await pg().query(`INSERT INTO "${schema}".plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status) VALUES ('t','plan','p-1','2026-09-23','zhihu','article','测试','测试','published')`);
      await pg().query(`INSERT INTO "${schema}".publish_records (id,task_id,profile_id,channel,url,published_at) VALUES ('live','t','p-1','zhihu','https://zhuanlan.zhihu.com/p/1',1)`);
      await pg().query(`INSERT INTO "${schema}".publish_records (id,task_id,profile_id,channel,url,published_at,deleted_at,deletion_confirmed_by) VALUES ('gone','t','p-1','zhihu','https://zhuanlan.zhihu.com/p/2',2,3,'user')`);

      const { GET } = await import("../publishes/overview/route");
      const body = await (await GET(authedRequest("http://localhost/api/v1/publishes/overview", {}, token))).json();
      expect(body.overview.map((o: { record: { id: string } }) => o.record.id)).toEqual(["live"]);
    });
  });

  describe("POST /publishes", () => {
    it("缺 taskId → 400", async () => {
      const { token } = await seedUser();
      const { POST } = await import("../publishes/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/publishes", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ publish: { id: "p-1", channel: "xiaohongshu" } }),
        }, token),
      );
      expect(res.status).toBe(400);
    });
  });
});
