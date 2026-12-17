import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

/**
 * §3 测试:diagnoses route(/api/v1/diagnoses)—— 诊断列表 + 保存。
 */
const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("diagnoses routes(/api/v1/diagnoses)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe("GET /diagnoses", () => {
    it("未登录 → 401", async () => {
      const { GET } = await import("../diagnoses/route");
      const res = await GET(new Request("http://localhost/api/v1/diagnoses"));
      expect(res.status).toBe(401);
    });

    it("缺 profileId → 400", async () => {
      const { token } = await seedUser();
      const { GET } = await import("../diagnoses/route");
      const res = await GET(authedRequest("http://localhost/api/v1/diagnoses", {}, token));
      expect(res.status).toBe(400);
    });

    it("有 token + profileId,尚无诊断 → diagnosis: null", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const { GET } = await import("../diagnoses/route");
      const res = await GET(authedRequest("http://localhost/api/v1/diagnoses?profileId=p-1", {}, token));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.diagnosis).toBeNull();
    });
  });

  describe("POST /diagnoses", () => {
    it("无活跃档案 → 400", async () => {
      const { token } = await seedUser();
      const { POST } = await import("../diagnoses/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/diagnoses", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            diagnosis: { id: "d-1", line: "product", readiness: "ready", summary: "ok", issues: [] },
          }),
        }, token),
      );
      expect(res.status).toBe(400);
    });
  });
});
