import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("已发布作品定时核实(docs/53)", () => {
  let seq = 0;
  beforeAll(setupApiTests);
  afterAll(teardownApiTests);
  beforeEach(cleanDb);

  async function fixture(overrides: { channel?: string; source?: string; deletedAt?: number | null } = {}) {
    const { userId, token } = await seedUser(`verify-${++seq}@example.com`);
    await setActiveProfile(userId, "p-1");
    await pg().query(
      `INSERT INTO "tenant_${userId}".publish_records
       (id, task_id, profile_id, channel, url, source, title, published_at, deleted_at)
       VALUES ('record-1', 'task-1', 'p-1', $1, 'https://zhuanlan.zhihu.com/p/2103101056288814189', $2, '标题', 1, $3)`,
      [overrides.channel ?? "zhihu", overrides.source ?? "gravity", overrides.deletedAt ?? null],
    );
    const call = async (status: string) => {
      const { POST } = await import("../publishes/[id]/verification/route");
      return POST(
        authedRequest("http://localhost/api/v1/publishes/record-1/verification", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ status }),
        }, token),
        { params: Promise.resolve({ id: "record-1" }) },
      );
    };
    const row = async () => (await pg().query<{
      missing_checks: number; deletion_suspected_at: number | null; last_verified_at: number | null; verification_detail: string | null;
    }>(`SELECT missing_checks, deletion_suspected_at, last_verified_at, verification_detail FROM "tenant_${userId}".publish_records WHERE id='record-1'`)).rows[0];
    return { call, row };
  }

  it("连续两次 missing 才记疑似删除；present 清零；unknown 不计数", async () => {
    const { call, row } = await fixture();
    expect((await call("missing")).status).toBe(200);
    expect((await row()).missing_checks).toBe(1);
    expect((await row()).deletion_suspected_at).toBeNull();
    expect((await call("missing")).status).toBe(200);
    const suspected = await row();
    expect(suspected.missing_checks).toBe(2);
    expect(suspected.deletion_suspected_at).not.toBeNull();
    expect((await call("unknown")).status).toBe(200);
    expect((await row()).missing_checks).toBe(2);
    expect((await call("present")).status).toBe(200);
    expect((await row()).missing_checks).toBe(0);
    expect((await row()).deletion_suspected_at).toBeNull();
  });

  it("只接受当前档案的知乎 gravity 作品，已删除记录不再改", async () => {
    const { call } = await fixture({ channel: "xiaohongshu" });
    expect((await call("missing")).status).toBe(409);
    const external = await fixture({ source: "external" });
    expect((await external.call("missing")).status).toBe(409);
    const deleted = await fixture({ deletedAt: 1 });
    expect((await deleted.call("missing")).status).toBe(200);
    expect((await deleted.row()).missing_checks).toBe(0);
  });

  it("状态不合法时拒绝", async () => {
    const { call } = await fixture();
    expect((await call("deleted")).status).toBe(400);
  });
});
