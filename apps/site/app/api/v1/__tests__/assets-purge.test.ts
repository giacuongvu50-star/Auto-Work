import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { withTenant } from "@/lib/db/tenantDb";
import { assets } from "@/lib/db/tenantSchema";
import { authedRequest, cleanDb, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";
import { DELETE } from "../assets/[assetId]/purge/route";

const suite = isPgAvailable() ? describe : describe.skip;
const purge = (id: string, token?: string) => DELETE(
  authedRequest(`http://localhost/api/v1/assets/${id}/purge`, { method: "DELETE" }, token ?? ""),
  { params: Promise.resolve({ assetId: id }) },
);

suite("永久删除回收站素材", () => {
  beforeAll(setupApiTests);
  afterAll(teardownApiTests);
  beforeEach(cleanDb);

  async function fixture() {
    const user = await seedUser();
    await setActiveProfile(user.userId, "p-1");
    await withTenant(user.userId, async (db) => {
      await db.insert(assets).values([
        { id: "trashed", profileId: "p-1", deletedAt: Date.now(), filePath: "/tmp/cover.png" },
        { id: "shared", profileId: null, deletedAt: Date.now(), filePath: null },
        { id: "active", profileId: "p-1", deletedAt: null, filePath: "/tmp/active.png" },
        { id: "other", profileId: "p-2", deletedAt: Date.now(), filePath: null },
      ].map((row) => ({ ...row, kind: "real" as const, type: "image" as const, title: row.id, tags: [], createdAt: Date.now() })));
    });
    return user;
  }

  it("未登录拒绝删除", async () => {
    expect((await purge("trashed")).status).toBe(401);
  });

  it("删除当前档案及共享回收站素材，返回本地文件路径", async () => {
    const { token, userId } = await fixture();
    const result = await purge("trashed", token);
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ ok: true, filePath: "/tmp/cover.png" });
    expect(await (await purge("shared", token)).json()).toEqual({ ok: true, filePath: null });
    const remaining = await withTenant(userId, (db) => db.select().from(assets));
    expect(remaining.map((row) => row.id).sort()).toEqual(["active", "other"]);
  });

  it("拒绝删除未入回收站、其他档案、不存在的素材", async () => {
    const { token, userId } = await fixture();
    for (const id of ["active", "other", "missing"]) expect((await purge(id, token)).status).toBe(404);
    expect(await withTenant(userId, (db) => db.select().from(assets))).toHaveLength(4);
  });

  it("重复删除返回 404，其他租户无法删除原租户素材", async () => {
    const { token, userId } = await fixture();
    const other = await seedUser("other@example.com");
    await setActiveProfile(other.userId, "p-1");
    expect((await purge("trashed", other.token)).status).toBe(404);
    expect(await withTenant(userId, (db) => db.select().from(assets))).toHaveLength(4);
    expect((await purge("trashed", token)).status).toBe(200);
    expect((await purge("trashed", token)).status).toBe(404);
  });

  it("无活跃档案返回 400", async () => {
    const { token } = await seedUser();
    expect((await purge("trashed", token)).status).toBe(400);
  });
});
