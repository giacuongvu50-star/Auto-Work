import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

/**
 * §3 测试:reviews route(/api/v1/reviews)—— 周复盘列表 + 保存。
 */
const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("reviews routes(/api/v1/reviews)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe("GET /reviews", () => {
    it("未登录 → 401", async () => {
      const { GET } = await import("../reviews/route");
      const res = await GET(new Request("http://localhost/api/v1/reviews"));
      expect(res.status).toBe(401);
    });

    it("有 token + 档案 → reviews 列表(可空)", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const { GET } = await import("../reviews/route");
      const res = await GET(authedRequest("http://localhost/api/v1/reviews", {}, token));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.reviews).toEqual([]);
    });
  });

  describe("POST /reviews", () => {
    it("缺周报字段 → 400", async () => {
      const { token } = await seedUser();
      const { POST } = await import("../reviews/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/reviews", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ review: {} }),
        }, token),
      );
      expect(res.status).toBe(400);
    });
  });
});
