import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

/**
 * §3 测试:metrics route(/api/v1/metrics)—— 指标记录(POST)与指标历史(GET,docs/46 趋势图用)。
 */
const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("metrics routes(/api/v1/metrics)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe("POST /metrics", () => {
    it("未登录 → 401", async () => {
      const { POST } = await import("../metrics/route");
      const res = await POST(
        new Request("http://localhost/api/v1/metrics", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ entry: { id: "m-1", publishRecordId: "pr-1", views: 100, likes: 5 } }),
        }),
      );
      expect(res.status).toBe(401);
    });

    it("缺 publishRecordId → 400", async () => {
      const { token } = await seedUser();
      const { POST } = await import("../metrics/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/metrics", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ entry: { id: "m-1", views: 100 } }),
        }, token),
      );
      expect(res.status).toBe(400);
    });

    it("合法 → 200 + 写 metric 表", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      // 准备 publishRecord
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".publish_records (id, task_id, profile_id, channel, url, published_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        ["pr-1", "task-1", "p-1", "xiaohongshu", "https://example.com/n/1", Date.now()],
      );
      const { POST } = await import("../metrics/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/metrics", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            entry: { id: "m-1", publishRecordId: "pr-1", views: 100, likes: 5 },
          }),
        }, token),
      );
      expect(res.status).toBe(200);
      // 指标明细整体存 data jsonb,列上只有 id / publish_record_id / profile_id / captured_at
      const rows = await pg().query<{ id: string; publish_record_id: string; data: { views?: number } }>(
        `SELECT id, publish_record_id, data FROM "${`tenant_${userId}`}".metric_entries WHERE id = 'm-1'`,
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0].publish_record_id).toBe("pr-1");
      expect(rows.rows[0].data.views).toBe(100);
    });
  });

  /** 趋势图要的是**时间序**,而 /publishes/overview 只回最后一条,画不出变化(docs/46) */
  describe("GET /metrics?recordId=", () => {
    async function seedEntries(userId: string) {
      const schema = `tenant_${userId}`;
      await pg().query(
        `INSERT INTO "${schema}".publish_records (id, task_id, profile_id, channel, url, published_at)
         VALUES ('pr-1', 'task-1', 'p-1', 'xiaohongshu', 'https://example.com/n/1', $1),
                ('pr-2', 'task-2', 'p-1', 'zhihu', 'https://example.com/n/2', $1)`,
        [Date.now()],
      );
      await pg().query(
        `INSERT INTO "${schema}".metric_entries (id, publish_record_id, profile_id, captured_at, data)
         VALUES ('m-2', 'pr-1', 'p-1', 2000, '{"views":200}'::jsonb),
                ('m-1', 'pr-1', 'p-1', 1000, '{"views":100}'::jsonb),
                ('m-x', 'pr-2', 'p-1', 1500, '{"views":999}'::jsonb)`,
      );
    }

    it("未登录 → 401", async () => {
      const { GET } = await import("../metrics/route");
      const res = await GET(new Request("http://localhost/api/v1/metrics?recordId=pr-1"));
      expect(res.status).toBe(401);
    });

    it("缺 recordId → 400", async () => {
      const { token } = await seedUser();
      const { GET } = await import("../metrics/route");
      const res = await GET(authedRequest("http://localhost/api/v1/metrics", {}, token));
      expect(res.status).toBe(400);
    });

    it("只回这条记录的快照,**按时间升序**", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      await seedEntries(userId);
      const { GET } = await import("../metrics/route");
      const res = await GET(authedRequest("http://localhost/api/v1/metrics?recordId=pr-1", {}, token));
      expect(res.status).toBe(200);
      const { entries } = (await res.json()) as { entries: { id: string; capturedAt: number; views: number }[] };
      expect(entries.map((e) => e.id)).toEqual(["m-1", "m-2"]);
      expect(entries.map((e) => e.views)).toEqual([100, 200]);
      // 别的作品的快照不能混进来
      expect(entries.some((e) => e.views === 999)).toBe(false);
    });

    it("没有活跃档案 → 空数组(不是报错)", async () => {
      const { token } = await seedUser();
      const { GET } = await import("../metrics/route");
      const res = await GET(authedRequest("http://localhost/api/v1/metrics?recordId=pr-1", {}, token));
      expect(res.status).toBe(200);
      expect((await res.json()).entries).toEqual([]);
    });
  });
});
