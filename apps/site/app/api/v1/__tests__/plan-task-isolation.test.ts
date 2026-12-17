import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";
import { POST as confirmStrategy } from "../strategies/confirm/route";
import { GET as getPlan } from "../plans/route";
import { GET as listTasks } from "../plans/tasks/route";
import { GET as getTask, PATCH } from "../plans/tasks/[taskId]/route";

(isPgAvailable() ? describe : describe.skip)("计划任务工作空间隔离（真实数据库）", () => {
  beforeAll(setupApiTests);
  afterAll(teardownApiTests);
  beforeEach(cleanDb);

  async function fixture() {
    const { userId, token } = await seedUser();
    for (const profile of ["p-B", "p-A"]) {
      await setActiveProfile(userId, profile);
      await pg().query(`INSERT INTO "tenant_${userId}".plans (id, strategy_id, profile_id, start_date, days, created_at) VALUES ($1,$2,$3,'2026-10-21',1,1)`, [`plan-${profile}`, `strategy-${profile}`, profile]);
      await pg().query(`INSERT INTO "tenant_${userId}".plan_tasks (id, plan_id, profile_id, date, channel, format, topic, goal, status) VALUES ($1,$2,$3,'2026-10-21','xiaohongshu','note','主题','目标','todo')`, [`task-${profile}`, `plan-${profile}`, profile]);
    }
    for (const [id, profile, task, channel] of [
      ["valid", "p-A", "task-p-A", "xiaohongshu"],
      ["foreign", "p-B", "task-p-A", "xiaohongshu"],
      ["wrong-task", "p-A", "task-p-B", "xiaohongshu"],
      ["wrong-channel", "p-A", "task-p-A", "zhihu"],
    ]) await pg().query(`INSERT INTO "tenant_${userId}".contents (id, profile_id, task_id, channel, format, variants, used_asset_ids, created_at) VALUES ($1,$2,$3,$4,'note','[]','[]',1)`, [id, profile, task, channel]);
    const request = (path: string, body?: unknown) => authedRequest(`http://localhost/api/v1/${path}`, body === undefined ? {} : { method: "PATCH", body: JSON.stringify(body) }, token);
    const patch = (id: string, body: unknown) => PATCH(request(`plans/tasks/${id}`, body), { params: Promise.resolve({ taskId: id }) });
    const saved = async () => (await pg().query(`SELECT status, content_id FROM "tenant_${userId}".plan_tasks WHERE id='task-p-A'`)).rows[0];
    return { userId, request, patch, saved };
  }

  it("旧空间计划和任务不泄露，旧请求更新返回 404", async () => {
    const { request, patch } = await fixture();
    expect(await (await getPlan(request("plans?strategyId=strategy-p-B"))).json()).toEqual({ plan: null });
    expect(await (await listTasks(request("plans/tasks?planId=plan-p-B"))).json()).toEqual({ tasks: [] });
    expect(await (await getTask(request("plans/tasks/task-p-B"), { params: Promise.resolve({ taskId: "task-p-B" }) })).json()).toEqual({ task: null });
    expect((await patch("task-p-B", { status: "published" })).status).toBe(404);
    expect((await patch("missing", { status: "ready" })).status).toBe(404);
    expect((await (await listTasks(request("plans/tasks?planId=plan-p-A"))).json()).tasks).toHaveLength(1);
  });

  it("拒绝非法状态以及缺失、跨空间、错任务和错渠道内容，数据保持不变", async () => {
    const { patch, saved } = await fixture();
    for (const status of ["invalid", "__proto__", "constructor", 42]) expect((await patch("task-p-A", { status })).status).toBe(400);
    for (const contentId of [null, 42, ""]) expect((await patch("task-p-A", { status: "ready", contentId })).status).toBe(400);
    for (const contentId of ["missing", "foreign", "wrong-task", "wrong-channel"]) expect((await patch("task-p-A", { status: "ready", contentId })).status).toBe(409);
    expect(await saved()).toEqual({ status: "todo", content_id: null });
    expect((await patch("task-p-A", { status: "ready", contentId: "valid" })).status).toBe(200);
    expect(await saved()).toEqual({ status: "ready", content_id: "valid" });
    expect((await patch("task-p-A", { status: "published" })).status).toBe(200);
    expect(await saved()).toEqual({ status: "published", content_id: "valid" });
  });


  it("旧知乎问答可定向改为长文，并清掉关联内容的问答形态与素材占位", async () => {
    const { userId, patch } = await fixture();
    const variants = [{ id: "v", title: "外包需求", body: "第一段\n[素材：截图]\n第二段", hashtags: [] }];
    await pg().query(
      `INSERT INTO "tenant_${userId}".plan_tasks (id, plan_id, profile_id, date, channel, format, topic, goal, status, content_id) VALUES ('task-answer','plan-p-A','p-A','2026-10-21','zhihu','answer','外包需求','讲清验收','review','content-answer')`,
    );
    await pg().query(
      `INSERT INTO "tenant_${userId}".contents (id, profile_id, task_id, channel, format, variants, used_asset_ids, created_at) VALUES ('content-answer','p-A','task-answer','zhihu','answer',$1,'[]',1)`,
      [JSON.stringify(variants)],
    );
    expect((await patch("task-answer", { repair: "zhihu-answer-to-article" })).status).toBe(200);
    const task = (await pg().query(`SELECT format FROM "tenant_${userId}".plan_tasks WHERE id='task-answer'`)).rows[0];
    const content = (await pg().query(`SELECT format, variants FROM "tenant_${userId}".contents WHERE id='content-answer'`)).rows[0];
    expect(task.format).toBe("article");
    expect(content.format).toBe("article");
    expect(JSON.stringify(content.variants)).not.toContain("[素材");
  });

  it("定向改长文只接受知乎 answer，且不改已发布任务", async () => {
    const { userId, patch } = await fixture();
    expect((await patch("task-p-A", { repair: "zhihu-answer-to-article" })).status).toBe(409);
    await pg().query(
      `INSERT INTO "tenant_${userId}".plan_tasks (id, plan_id, profile_id, date, channel, format, topic, goal, status) VALUES ('task-published','plan-p-A','p-A','2026-10-21','zhihu','answer','已发','目标','published')`,
    );
    expect((await patch("task-published", { repair: "zhihu-answer-to-article" })).status).toBe(409);
  });

  it("确认策略仅限当前空间，跨空间或不存在均拒绝", async () => {
    const { userId, request } = await fixture();
    for (const profile of ["p-A", "p-B"]) await pg().query(`INSERT INTO "tenant_${userId}".strategies (id, profile_id, kind, channel_priority, goals_30d, cadence, data, created_at) VALUES ($1,$2,'product','[]','[]','[]','{}',1)`, [`s-${profile}`, profile]);
    for (const strategyId of ["s-p-B", "missing"]) expect((await confirmStrategy(request("strategies/confirm", { strategyId }))).status).toBe(404);
    expect((await confirmStrategy(request("strategies/confirm", { strategyId: "s-p-A" }))).status).toBe(200);
    const rows = (await pg().query(`SELECT id, confirmed_at FROM "tenant_${userId}".strategies ORDER BY id`)).rows;
    expect(rows[0].confirmed_at).not.toBeNull();
    expect(rows[1].confirmed_at).toBeNull();
  });

  it("没有活跃空间时不返回任务，不写入状态", async () => {
    const { userId, request, patch, saved } = await fixture();
    await pg().query(`DELETE FROM "tenant_${userId}".tenant_kv WHERE key='active_profile_id'`);
    expect(await (await getPlan(request("plans?strategyId=strategy-p-A"))).json()).toEqual({ plan: null });
    expect(await (await listTasks(request("plans/tasks?planId=plan-p-A"))).json()).toEqual({ tasks: [] });
    expect((await patch("task-p-A", { status: "published" })).status).toBe(404);
    expect(await saved()).toEqual({ status: "todo", content_id: null });
  });
});
