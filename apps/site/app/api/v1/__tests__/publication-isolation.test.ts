import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

const suite = isPgAvailable() ? describe : describe.skip;
suite("发布与指标的工作空间边界", () => {
  beforeAll(setupApiTests);
  afterAll(teardownApiTests);
  beforeEach(cleanDb);

  async function seed() {
    const { token, userId } = await seedUser();
    await setActiveProfile(userId, "other");
    await setActiveProfile(userId, "current");
    const schema = `tenant_${userId}`;
    await pg().query(`INSERT INTO "${schema}".plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status)
      VALUES ('foreign-task','plan','other','2026-10-14','zhihu','article','其他空间的秘密选题','推广','published'),
             ('own-task','plan','current','2026-10-14','zhihu','article','当前选题','推广','ready')`);
    await pg().query(`INSERT INTO "${schema}".publish_records (id,task_id,profile_id,channel,url,published_at)
      VALUES ('foreign-record','foreign-task','other','zhihu','https://zhuanlan.zhihu.com/p/123',1)`);
    return { token, schema };
  }
  function request(path: string, token: string, body?: unknown) {
    return authedRequest(`http://localhost/api/v1/${path}`, body === undefined ? {} : {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }, token);
  }
  it("任务历史不返回其他工作空间作品，无活跃档案时返回空集", async () => {
    const { token, schema } = await seed();
    const { GET } = await import("../publishes/route");
    expect((await (await GET(request("publishes?taskId=foreign-task", token))).json()).records).toEqual([]);
    await pg().query(`DELETE FROM "${schema}".tenant_kv WHERE key='active_profile_id'`);
    expect((await (await GET(request("publishes?taskId=foreign-task", token))).json()).records).toEqual([]);
  });
  it("拒绝跨空间或不存在的任务补录，当前任务补录可幂等重试", async () => {
    const { token, schema } = await seed();
    const { POST } = await import("../publishes/route");
    const record = { id: "new-record", taskId: "foreign-task", channel: "zhihu", url: "https://zhuanlan.zhihu.com/p/456", publishedAt: 2 };
    for (const taskId of ["foreign-task", "missing-task"]) {
      expect((await POST(request("publishes", token, { record: { ...record, taskId } }))).status).toBe(404);
    }
    expect((await pg().query(`SELECT id FROM "${schema}".publish_records WHERE id='new-record'`)).rows).toEqual([]);
    for (let i = 0; i < 2; i++) expect((await POST(request("publishes", token, { record: { ...record, taskId: "own-task" } }))).status).toBe(200);
    expect((await pg().query(`SELECT id FROM "${schema}".publish_records WHERE id='new-record'`)).rows).toHaveLength(1);
  });
  it("旧异常关联不能把其他空间的任务与指标带入总览", async () => {
    const { token, schema } = await seed();
    await pg().query(`INSERT INTO "${schema}".publish_records (id,task_id,profile_id,channel,url,published_at)
      VALUES ('legacy','foreign-task','current','zhihu','https://zhuanlan.zhihu.com/p/456',2)`);
    await pg().query(`INSERT INTO "${schema}".metric_entries (id,publish_record_id,profile_id,captured_at,data)
      VALUES ('foreign-metric','legacy','other',3,'{"views":999}'::jsonb)`);
    const { GET } = await import("../publishes/overview/route");
    const { overview } = await (await GET(request("publishes/overview", token))).json();
    expect(overview).toHaveLength(1);
    expect(overview[0].task).toBeNull();
    expect(overview[0].latestMetric).toBeNull();
  });
  it("指标写入必须属于当前空间作品，不能污染其他空间的作品", async () => {
    const { token, schema } = await seed();
    const { POST } = await import("../metrics/route");
    for (const publishRecordId of ["foreign-record", "missing-record"]) {
      expect((await POST(request("metrics", token, { entry: { id: "metric", publishRecordId, views: 999 } }))).status).toBe(404);
    }
    expect((await pg().query(`SELECT id FROM "${schema}".metric_entries`)).rows).toEqual([]);
  });
  it("其他空间占用的记录编号不能被当作本次保存成功，正常指标可重试", async () => {
    const { token, schema } = await seed();
    const { POST } = await import("../publishes/route");
    const record = { id: "foreign-record", taskId: "own-task", channel: "zhihu", url: "https://zhuanlan.zhihu.com/p/456" };
    expect((await POST(request("publishes", token, { record }))).status).toBe(409);
    expect((await POST(request("publishes", token, { record: { ...record, id: "own-record" } }))).status).toBe(200);
    await pg().query(`INSERT INTO "${schema}".metric_entries (id,publish_record_id,profile_id,captured_at,data)
      VALUES ('occupied','foreign-record','other',3,'{}'::jsonb)`);
    const { POST: saveMetric } = await import("../metrics/route");
    expect((await saveMetric(request("metrics", token, { entry: { id: "occupied", publishRecordId: "own-record", views: 1 } }))).status).toBe(409);
    for (let i = 0; i < 2; i++) expect((await saveMetric(request("metrics", token, { entry: { id: "own-metric", publishRecordId: "own-record", views: 1 } }))).status).toBe(200);
  });
  it("入队核对任务、账号归属与渠道，跳过任务不能重新入队", async () => {
    const { token, schema } = await seed();
    await pg().query(`INSERT INTO "${schema}".media_accounts (id,profile_id,channel,display_name,created_at)
      VALUES ('own-account','current','zhihu','当前账号',1),('wrong-channel','current','xiaohongshu','小红书',1),('foreign-account','other','zhihu','其他账号',1)`);
    const { POST } = await import("../publish-jobs/route");
    const job = { taskId: "own-task", accountId: "own-account", payload: { title: "作品", body: "正文", hashtags: [], coverPaths: [], variantId: "v" } };
    expect((await POST(request("publish-jobs", token, { ...job, taskId: "foreign-task" }))).status).toBe(404);
    expect((await POST(request("publish-jobs", token, { ...job, accountId: "foreign-account" }))).status).toBe(404);
    expect((await POST(request("publish-jobs", token, { ...job, accountId: "wrong-channel" }))).status).toBe(409);
    expect((await POST(request("publish-jobs", token, job))).status).toBe(200);
    await pg().query(`UPDATE "${schema}".plan_tasks SET status='skipped' WHERE id='own-task'`);
    expect((await POST(request("publish-jobs", token, job))).status).toBe(409);
  });
  it("队列旧异常关联不暴露其他空间作品，也不能通过状态接口建立关联", async () => {
    const { token, schema } = await seed();
    await pg().query(`INSERT INTO "${schema}".publish_jobs (id,task_id,profile_id,account_id,channel,status,scheduled_at,payload,created_at,publish_record_id)
      VALUES ('own-job','own-task','current','a','zhihu','queued',1,'{}'::jsonb,1,'foreign-record')`);
    const { GET } = await import("../publish-jobs/route");
    const { jobs } = await (await GET(request("publish-jobs", token))).json();
    expect(jobs).toHaveLength(1); expect(jobs[0].record).toBeUndefined();
    const { PATCH } = await import("../publish-jobs/[id]/route");
    const update = authedRequest("http://localhost/api/v1/publish-jobs/own-job", { method: "PATCH", body: JSON.stringify({ publishRecordId: "foreign-record" }) }, token);
    expect((await PATCH(update, { params: Promise.resolve({ id: "own-job" }) })).status).toBe(409);
  });
  it("旧越界任务不能进入上传或核对恢复，已跳过任务只补台账而不复活", async () => {
    const { token, schema } = await seed();
    await pg().query(`INSERT INTO "${schema}".publish_jobs (id,task_id,profile_id,account_id,channel,status,scheduled_at,payload,created_at)
      VALUES ('legacy-job','foreign-task','current','a','zhihu','queued',1,'{"title":"作品"}'::jsonb,1)`);
    const { PATCH } = await import("../publish-jobs/[id]/route");
    const patch = (body: unknown) => PATCH(authedRequest("http://localhost/api/v1/publish-jobs/legacy-job", {method:"PATCH",body:JSON.stringify(body)},token),{params:Promise.resolve({id:"legacy-job"})});
    expect((await patch({status:"uploading"})).status).toBe(404);
    await pg().query(`UPDATE "${schema}".publish_jobs SET status='waiting_user_action' WHERE id='legacy-job'`);
    expect((await patch({recovery:{outcome:"not_published",confirmed:true}})).status).toBe(404);
    await pg().query(`UPDATE "${schema}".publish_jobs SET task_id='own-task' WHERE id='legacy-job'`);
    await pg().query(`UPDATE "${schema}".plan_tasks SET status='skipped' WHERE id='own-task'`);
    expect((await patch({recovery:{outcome:"not_published",confirmed:true}})).status).toBe(409);
    expect((await patch({recovery:{outcome:"published",confirmed:true,url:"https://zhuanlan.zhihu.com/p/456"}})).status).toBe(200);
    expect((await pg().query(`SELECT status FROM "${schema}".plan_tasks WHERE id='own-task'`)).rows[0].status).toBe("skipped");
  });
});
