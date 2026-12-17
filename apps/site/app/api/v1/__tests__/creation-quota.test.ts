import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { seedPlans } from "@/lib/billing/seedPlans";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

(isPgAvailable() ? describe : describe.skip)("创建配额并发与恢复幂等", () => {
  beforeAll(setupApiTests);
  afterAll(teardownApiTests);
  beforeEach(async () => {
    await cleanDb();
    await seedPlans();
    await pg().query(`UPDATE public.plans SET entitlements = entitlements || '{"maxProfiles":1,"maxAccounts":1,"monthlyPublishLimit":1}'::jsonb WHERE id='free'`);
  });
  const request = (path: string, token: string, body: object = {}) => authedRequest(`http://localhost/api/v1/${path}`, {method:"POST",body:JSON.stringify(body)},token);
  // 放大检查与插入之间的竞争窗口，旧实现会让多个请求同时通过计数。
  async function delayInsert(userId: string, table: string) {
    const schema = `tenant_${userId}`;
    await pg().query(`CREATE FUNCTION "${schema}".delay_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.15); RETURN NEW; END $$`);
    await pg().query(`CREATE TRIGGER delay_insert BEFORE INSERT ON "${schema}".${table} FOR EACH ROW EXECUTE FUNCTION "${schema}".delay_insert()`);
  }
  it("不同建档入口并发只能占用一个名额，满额时恢复已有档案仍幂等", async () => {
    const {token,userId} = await seedUser();
    await delayInsert(userId,"profiles");
    const {POST} = await import("../profiles/route");
    const {POST: demo} = await import("../profiles/demo/route");
    const results = await Promise.all([
      POST(request("profiles",token,{profile:{id:"p-1",kind:"product"}})),
      demo(request("profiles/demo",token)),
    ]);
    expect(results.map(r=>r.status).sort()).toEqual([200,403]);
    const rows = (await pg().query(`SELECT id FROM "tenant_${userId}".profiles`)).rows;
    expect(rows).toHaveLength(1);
    const {POST: restore} = await import("../profiles/[profileId]/restore/route");
    const restored = await restore(request("profiles/restore",token),{params:Promise.resolve({profileId:rows[0].id})});
    expect(restored.status).toBe(200);
    expect(await restored.json()).toMatchObject({alreadyRestored:true});
    expect((await restore(request("profiles/restore",token),{params:Promise.resolve({profileId:"missing"})})).status).toBe(404);
  });
  it("账号并发新增不超额，重复提交已存在账号仍成功", async () => {
    const {token,userId} = await seedUser();
    await setActiveProfile(userId,"p-1");
    await delayInsert(userId,"media_accounts");
    const {POST} = await import("../accounts/route");
    const send = (id:string) => POST(request("accounts",token,{id,channel:"zhihu",displayName:id,consecutiveFailures:0,autoDisabled:false}));
    const results = await Promise.all([send("a-1"),send("a-2"),send("a-3")]);
    expect(results.map(r=>r.status).sort()).toEqual([200,403,403]);
    const rows = (await pg().query(`SELECT id FROM "tenant_${userId}".media_accounts`)).rows;
    expect(rows).toHaveLength(1);
    expect((await send(rows[0].id)).status).toBe(200);
    const retry = await POST(request("accounts",token,{id:rows[0].id,channel:"zhihu",displayName:"未保存的新名字",consecutiveFailures:0,autoDisabled:false}));
    expect((await retry.json()).account.displayName).toBe(rows[0].id);
    await setActiveProfile(userId,"p-2");
    const unlinked = await send(rows[0].id);
    expect(unlinked.status).toBe(409);
    expect(await unlinked.json()).toEqual({error:"请从已有账号中关联"});
    expect((await pg().query(`SELECT id, profile_id FROM "tenant_${userId}".media_accounts`)).rows).toEqual([{id:rows[0].id,profile_id:"p-1"}]);
    expect((await pg().query(`SELECT * FROM "tenant_${userId}".media_account_links`)).rows).toHaveLength(0);
  });
  it("发布入队并发不超过月度名额", async () => {
    const {token,userId} = await seedUser();
    await setActiveProfile(userId,"p-1");
    const schema = `tenant_${userId}`;
    await pg().query(`INSERT INTO "${schema}".plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status) VALUES ('t','plan','p-1','2026-10-21','zhihu','article','作品','推广','ready')`);
    await pg().query(`INSERT INTO "${schema}".media_accounts (id,profile_id,channel,display_name,created_at) VALUES ('a','p-1','zhihu','账号',1)`);
    await delayInsert(userId,"publish_jobs");
    const {POST} = await import("../publish-jobs/route");
    const send = () => POST(request("publish-jobs",token,{taskId:"t",accountId:"a",scheduledAt:Date.now()+3600000,payload:{title:"标题"}}));
    const results = await Promise.all([send(),send(),send()]);
    expect(results.map(r=>r.status).sort()).toEqual([200,403,403]);
    expect((await pg().query(`SELECT id FROM "${schema}".publish_jobs`)).rows).toHaveLength(1);
  });
  it("批量导入超额时整体回滚，重放既有档案不占新名额", async () => {
    const {token,userId} = await seedUser();
    const {POST} = await import("../workbench/import/route");
    const send = (ids:string[]) => POST(request("workbench/import",token,{ownerId:userId,kv:{active_profile_id:ids[0]},profiles:ids.map(id=>({id,kind:"product",createdAt:1,updatedAt:1}))}));
    expect((await send(["p-1","p-2"])).status).toBe(403);
    expect((await pg().query(`SELECT id FROM "tenant_${userId}".profiles`)).rows).toHaveLength(0);
    expect((await send(["p-1"])).status).toBe(200);
    expect((await send(["p-1"])).status).toBe(200);
  });
  it("渠道发布可读取未禁用账号并写入创建时间，且遵守发布上限", async () => {
    const {token,userId} = await seedUser();
    await setActiveProfile(userId,"p-1");
    await pg().query(`INSERT INTO "tenant_${userId}".channel_accounts (id,tenant_id,profile_id,channel,platform_user_id,display_name,created_at,updated_at) VALUES ('c',$1,'p-1','douyin','platform-user','账号',1,1)`,[userId]);
    const {POST: refresh} = await import("../channel-accounts/[id]/refresh-token/route");
    expect((await refresh(request("channel-accounts/c/refresh-token",token),{params:Promise.resolve({id:"c"})})).status).toBe(200);
    const {POST} = await import("../channel-accounts/[id]/publish/route");
    const send = () => POST(request("channel-accounts/c/publish",token,{body:"正文",publishMode:"now"}),{params:Promise.resolve({id:"c"})});
    expect((await send()).status).toBe(200);
    const rows = (await pg().query(`SELECT created_at FROM "tenant_${userId}".publish_jobs`)).rows;
    expect(Number(rows[0].created_at)).toBeGreaterThan(0);
    expect((await send()).status).toBe(403);
    await pg().query(`UPDATE "tenant_${userId}".channel_accounts SET auto_disabled=true WHERE id='c'`);
    expect((await send()).status).toBe(404);
  });

});
