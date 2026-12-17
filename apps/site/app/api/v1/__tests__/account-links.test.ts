import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";
import { GET, POST } from "../accounts/route";
import { PATCH, DELETE as remove } from "../accounts/[id]/route";
import { PUT, DELETE } from "../accounts/[id]/link/route";
const suite = isPgAvailable() ? describe : describe.skip;
suite("媒体连接跨档案复用与隔离", () => {
  beforeAll(setupApiTests); afterAll(teardownApiTests); beforeEach(cleanDb);
  const params = (id = "shared") => ({ params: Promise.resolve({ id }) });
  const req = (token: string, method = "GET", body?: unknown, query = "") => authedRequest(`http://localhost/api/v1/accounts${query}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) }, token);
  async function seed() {
    const u = await seedUser();
    await setActiveProfile(u.userId, "a");
    expect((await POST(req(u.token, "POST", { id: "shared", channel: "zhihu", displayName: "共享账号", consecutiveFailures: 0, autoDisabled: false }))).status).toBe(200);
    await setActiveProfile(u.userId, "b");
    return u;
  }
  it("连接仅在同一登录账号内可见，需显式关联后才能操作", async () => {
    const u = await seed();
    expect((await (await GET(req(u.token))).json()).accounts).toEqual([]);
    expect((await (await GET(req(u.token, "GET", undefined, "?scope=all"))).json()).accounts[0]).toMatchObject({ id: "shared", linkedToProfile: false });
    expect((await PATCH(req(u.token, "PATCH", { displayName: "不应修改" }), params())).status).toBe(404);
    expect((await PUT(req(u.token, "PUT", { isDefault: true }), params())).status).toBe(200);
    expect((await (await GET(req(u.token))).json()).accounts[0]).toMatchObject({ id: "shared", profileId: "b", isDefault: true });
    expect((await PATCH(req(u.token, "PATCH", { displayName: "新别名" }), params())).status).toBe(200);
    const other = await seedUser("another@example.com");
    await setActiveProfile(other.userId, "a");
    expect((await (await GET(req(other.token, "GET", undefined, "?scope=all"))).json()).accounts).toEqual([]);
    expect((await PUT(req(other.token, "PUT", {}), params())).status).toBe(404);
  });
  it("默认值独立、解除原归属不复活、重新关联沿用连接", async () => {
    const u = await seed();
    await PUT(req(u.token, "PUT", { isDefault: true }), params());
    await setActiveProfile(u.userId, "a");
    expect((await (await GET(req(u.token))).json()).accounts[0].isDefault).toBe(false);
    expect((await remove(req(u.token, "DELETE"), params())).status).toBe(409);
    expect((await DELETE(req(u.token, "DELETE"), params())).status).toBe(200);
    expect((await (await GET(req(u.token))).json()).accounts).toEqual([]);
    await PUT(req(u.token, "PUT", {}), params());
    expect((await (await GET(req(u.token))).json()).accounts[0].id).toBe("shared");
  });
  it("未完成任务阻止解除，终态任务及连接保留", async () => {
    const u = await seed();
    await PUT(req(u.token, "PUT", {}), params());
    await pg().query(`INSERT INTO "tenant_${u.userId}".publish_jobs (id, task_id, profile_id, account_id, channel, status, scheduled_at, created_at, payload) VALUES ('job','task','b','shared','zhihu','queued',1,1,'{}')`);
    expect((await DELETE(req(u.token, "DELETE"), params())).status).toBe(409);
    await pg().query(`UPDATE "tenant_${u.userId}".publish_jobs SET status='published'`);
    expect((await DELETE(req(u.token, "DELETE"), params())).status).toBe(200);
    expect((await pg().query(`SELECT account_id FROM "tenant_${u.userId}".publish_jobs`)).rows[0].account_id).toBe("shared");
    expect((await (await GET(req(u.token, "GET", undefined, "?scope=all"))).json()).accounts).toHaveLength(1);
  });
  it("关联后允许本档案入队，未关联/解除后拒绝，作品记录按档案独立", async () => {
    const u = await seed();
    const schema = `tenant_${u.userId}`;
    await pg().query(`INSERT INTO "${schema}".plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status) VALUES ('task','plan','b','2026-11-03','zhihu','article','作品','测试','review')`);
    const { POST: enqueue } = await import("../publish-jobs/route");
    const enqueueRequest = () => req(u.token, "POST", { taskId: "task", accountId: "shared", scheduledAt: Date.now() + 3600000, payload: { title: "保持原账号" } });
    expect((await enqueue(enqueueRequest())).status).toBe(404);
    await PUT(req(u.token, "PUT", {}), params());
    const created = await enqueue(enqueueRequest());
    expect(created.status).toBe(200);
    expect((await created.json()).job).toMatchObject({ profileId: "b", accountId: "shared" });
    await pg().query(`UPDATE "${schema}".publish_jobs SET status='published'`);
    await DELETE(req(u.token, "DELETE"), params());
    expect((await enqueue(enqueueRequest())).status).toBe(404);
    // 同一个平台作品在两个档案内登记不冲突，也不复制或移动原记录。
    await pg().query(`INSERT INTO "${schema}".publish_records (id,task_id,profile_id,account_id,channel,url,published_at,platform_note_id) VALUES ('a-record','','a','shared','zhihu','https://zhuanlan.zhihu.com/p/123',1,'123'),('b-record','','b','shared','zhihu','https://zhuanlan.zhihu.com/p/123',1,'123')`);
    expect((await pg().query(`SELECT id FROM "${schema}".publish_records`)).rows).toHaveLength(2);
  });

});
