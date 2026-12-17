import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import type { Client } from "pg";
import { isPgAvailable, newPgClient, pgUrl } from "./__tests__/setup";
import { resetPool } from "./client";
import { claimQueuedJobForExtension, extensionPublish } from "./extensionPublishRepo";
import { __resetTenantMigrationCacheForTests, withTenant } from "./tenantDb";

/**
 * extensionPublishRepo.ts:插件发布 API 的事务层(评审 #271 / #266 配套)。
 *
 * 关键不变量:
 * - 必须有活跃档案且档案未归档,否则 409
 * - action=create:账号 + 任务都属于当前档案(跨档案 404),账号是可用的小红书账号,
 *   任务已审核(ready / published);同 (档案, 账号, 任务, 内容) 摘要幂等
 * - action=get:执行中超过 5 分钟没更新 → 转 waiting_user_action(防插件假死)
 * - action=event:executionId 必须匹配,phase 转移走 canPublishTransition;
 *   没提交过不能报告发布结果;published 必须带作品链接,落 publish_records 并把任务标 published
 * - 任务不存在或属于其他档案 → 404
 *
 * 路由级的并发 / 凭证 / 往返链路见 app/api/v1/__tests__/extension-publish.test.ts,
 * 这里只测仓库层分支。连接:文件内共用一个已 connect 的 pg Client(master 库)。
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

const ACCOUNT_XHS_ID = "a".repeat(24);
const NOTE_URL = `https://www.xiaohongshu.com/explore/${"b".repeat(24)}`;
const PAYLOAD = { variantId: "v-1", title: "标题", body: "正文", hashtags: [], coverPaths: ["/tmp/cover.png"] };

let client: Client;
const createdUsers: string[] = [];

type Body = Record<string, unknown>;
type JobResult = Awaited<ReturnType<typeof extensionPublish>>;

async function setupUser(opts: { activeProfile?: string | null } = {}): Promise<{ userId: string; schema: string }> {
  const userId = `user_${randomBytes(6).toString("hex")}`;
  createdUsers.push(userId);
  await client.query(
    `INSERT INTO users (id, email, password_hash, created_at) VALUES ($1, $2, 'h', now())`,
    [userId, `${userId}@test.com`],
  );
  await withTenant(userId, async () => {});
  const schema = `"tenant_${userId}"`;
  const now = Date.now();
  await client.query(
    `INSERT INTO ${schema}.profiles (id, kind, data, created_at, updated_at)
     VALUES ('p-1', 'product', '{}', $1, $1), ('p-B', 'product', '{}', $1, $1)`,
    [now],
  );
  const active = opts.activeProfile === undefined ? "p-1" : opts.activeProfile;
  if (active) {
    await client.query(`INSERT INTO ${schema}.tenant_kv (key, value) VALUES ('active_profile_id', $1)`, [active]);
  }
  return { userId, schema };
}

async function seedAccount(schema: string, profileId: string, opts: { autoDisabled?: boolean } = {}): Promise<void> {
  await client.query(
    `INSERT INTO ${schema}.media_accounts
     (id, profile_id, channel, display_name, profile_url, auto_disabled, consecutive_failures, created_at)
     VALUES ('acc-1', $1, 'xiaohongshu', '测试账号', $2, $3, 0, $4)`,
    [profileId, `https://www.xiaohongshu.com/user/profile/${ACCOUNT_XHS_ID}`, opts.autoDisabled ?? false, Date.now()],
  );
}

async function seedTask(schema: string, profileId: string, status = "ready"): Promise<void> {
  await client.query(
    `INSERT INTO ${schema}.plan_tasks (id, plan_id, profile_id, date, channel, format, topic, angle, goal, status)
     VALUES ('task-1', 'plan-1', $1, '2026-09-10', 'xiaohongshu', 'note', 'topic', 'angle', 'goal', $2)`,
    [profileId, status],
  );
}

function call(userId: string, body: Body): Promise<JobResult> {
  return withTenant(userId, (db) => extensionPublish(db, body));
}

function createBody(): Body {
  return { action: "create", taskId: "task-1", accountId: "acc-1", payload: PAYLOAD };
}

/** 发一条回执;executionId 取任务当前的执行凭证 */
function event(userId: string, job: JobResult["job"], phase: string, extra: Body = {}): Promise<JobResult> {
  return call(userId, { action: "event", jobId: job.id, executionId: job.payload.extension!.executionId, phase, ...extra });
}

/** 标准准备:活跃档案 p-1 + 可用账号 + 已审核任务 + 已创建的插件任务 */
async function createdJob(): Promise<{ userId: string; schema: string; job: JobResult["job"] }> {
  const { userId, schema } = await setupUser();
  await seedAccount(schema, "p-1");
  await seedTask(schema, "p-1");
  const { job } = await call(userId, createBody());
  return { userId, schema, job };
}

skipIfNoPg("extensionPublish(评审 #271 / #266)", () => {
  it('小红书视频任务保存视频格式和手动提交设置，幂等重试不重复建任务',async()=>{
    const {userId,schema}=await setupUser();
    await seedAccount(schema,'p-1');await seedTask(schema,'p-1');
    await client.query(`UPDATE ${schema}.plan_tasks SET format='video_script' WHERE id='task-1'`);
    const payload={...PAYLOAD,format:'video_script',coverPaths:[],videoPath:'/tmp/test.mp4',manualSubmit:true};
    const first=await call(userId,{...createBody(),payload});
    expect(first.job.payload).toMatchObject(payload);
    const again=await call(userId,{...createBody(),payload});
    expect(again.job.id).toBe(first.job.id);
    expect(again.created).toBe(false);
    await expect(call(userId,{...createBody(),payload:{...payload,format:'note'}})).rejects.toThrow('形式与发布素材');
  });

  beforeAll(async () => {
    await resetPool();
    process.env.DATABASE_URL = pgUrl();
    client = newPgClient();
    await client.connect();
  });

  afterEach(async () => {
    for (const userId of createdUsers.splice(0)) {
      await client.query(`DROP SCHEMA IF EXISTS "tenant_${userId}" CASCADE`);
      await client.query(`DELETE FROM users WHERE id = $1`, [userId]);
    }
    __resetTenantMigrationCacheForTests();
  });

  afterAll(async () => {
    await client.end();
    await resetPool();
  });

  describe("审核稿删除确认", () => {
    async function reviewing() {
      const s = await createdJob();
      await event(s.userId,s.job,"uploading");
      await event(s.userId,s.job,"submitting");
      s.job=(await event(s.userId,s.job,"reviewing")).job;
      return s;
    }
    it("无链接审核稿确认删除后可重新上传，保留历史并拒绝旧回执",async()=>{
      const s=await reviewing();
      const body={action:"confirm_deleted",jobId:s.job.id,executionId:s.job.payload.extension!.executionId,confirmed:true,retireTask:false};
      const result=await call(s.userId,body);
      expect(result.job.payload.extension!.submittedAt).toBeUndefined();
      expect(result.job.payload.extension!.deletedSubmissions).toHaveLength(1);
      expect(result.job.payload.extension!.deletionConfirmedAt).toBeGreaterThan(0);
      expect((await call(s.userId,body)).job.id).toBe(s.job.id);
      await expect(event(s.userId,s.job,"published",{noteUrl:NOTE_URL})).rejects.toMatchObject({status:400});
      const resumed=await call(s.userId,{action:"resume_job",jobId:s.job.id});
      expect(resumed.job.payload.extension!.phase).toBe("preparing");
      expect(resumed.job.payload.extension!.deletionConfirmedAt).toBeUndefined();
      expect(resumed.job.payload.extension!.deletedSubmissions).toHaveLength(1);
    });
    it("不再发布会跳过任务且禁止继续发布",async()=>{
      const s=await reviewing();
      const result=await call(s.userId,{action:"confirm_deleted",jobId:s.job.id,executionId:s.job.payload.extension!.executionId,confirmed:true,retireTask:true});
      expect(result.job.status).toBe("failed_abandoned");
      expect((await client.query(`SELECT status FROM ${s.schema}.plan_tasks WHERE id='task-1'`)).rows[0].status).toBe("skipped");
      await expect(call(s.userId,{action:"resume_job",jobId:s.job.id})).rejects.toMatchObject({status:409});
    });
    it("需要明确确认与有效执行凭证，未提交任务不能冒充已删除",async()=>{
      const s=await createdJob();
      const body={action:"confirm_deleted",jobId:s.job.id,executionId:s.job.payload.extension!.executionId,retireTask:false};
      await expect(call(s.userId,body)).rejects.toMatchObject({status:400});
      await expect(call(s.userId,{...body,confirmed:true})).rejects.toMatchObject({status:409});
    });
  });
  describe("前置条件", () => {
    it("无活跃档案 → 409", async () => {
      const { userId } = await setupUser({ activeProfile: null });
      await expect(call(userId, createBody())).rejects.toMatchObject({ status: 409, message: "请先选择档案" });
    });

    it("既不是 create 也没带 jobId → 400", async () => {
      const { userId } = await setupUser();
      await expect(call(userId, {})).rejects.toMatchObject({ status: 400, message: "缺少发布任务" });
    });
  });

  describe("action=create", () => {
    it("正常创建 → created=true + 写 publish_jobs", async () => {
      const { userId, schema } = await setupUser();
      await seedAccount(schema, "p-1");
      await seedTask(schema, "p-1");
      const r = await call(userId, createBody());
      expect(r.created).toBe(true);
      expect(r.job).toMatchObject({ profileId: "p-1", accountId: "acc-1", taskId: "task-1", status: "uploading" });
      expect(r.job.payload.extension?.phase).toBe("preparing");

      const rows = await client.query(`SELECT id FROM ${schema}.publish_jobs WHERE id = $1`, [r.job.id]);
      expect(rows.rows).toHaveLength(1);
    });

    it("同账号、同任务、同内容再点一次 → created=false,返回同一条", async () => {
      const { userId, schema } = await setupUser();
      await seedAccount(schema, "p-1");
      await seedTask(schema, "p-1");
      const r1 = await call(userId, createBody());
      const r2 = await call(userId, createBody());
      expect(r1.created).toBe(true);
      expect(r2.created).toBe(false);
      expect(r2.job.id).toBe(r1.job.id);
    });

    it("账号不属于当前档案 → 404(跨档案保护)", async () => {
      const { userId, schema } = await setupUser();
      await seedAccount(schema, "p-B");
      await seedTask(schema, "p-1");
      await expect(call(userId, createBody())).rejects.toMatchObject({
        status: 404,
        message: "账号或任务不属于当前档案",
      });
    });

    it("账号已自动停用 → 409(评审 #177 自动降级)", async () => {
      const { userId, schema } = await setupUser();
      await seedAccount(schema, "p-1", { autoDisabled: true });
      await seedTask(schema, "p-1");
      await expect(call(userId, createBody())).rejects.toMatchObject({
        status: 409,
        message: "请选择可用的小红书账号并填写标准主页链接",
      });
    });

    it("任务还没审核(status=todo)→ 409", async () => {
      const { userId, schema } = await setupUser();
      await seedAccount(schema, "p-1");
      await seedTask(schema, "p-1", "todo");
      await expect(call(userId, createBody())).rejects.toMatchObject({ status: 409, message: "内容尚未审核通过" });
    });

    it("同账号已有一单停在 unknown(已提交待核对)→ 不阻塞新任务(评审 #312 回归)", async () => {
      // 先把 task-1 那条推过 submitting,然后让 updatedAt 倒退 6 分钟,get 一次降级到 unknown
      const { userId, schema, job: stuck } = await createdJob();
      await event(userId, stuck, "uploading");
      await event(userId, stuck, "submitting");
      await client.query(
        `UPDATE ${schema}.publish_jobs
         SET payload = jsonb_set(payload, '{extension,updatedAt}', to_jsonb($2::bigint))
         WHERE id = $1`,
        [stuck.id, Date.now() - 6 * 60_000],
      );
      const peek = await call(userId, { action: "get", jobId: stuck.id });
      expect(peek.job.payload.extension?.phase).toBe("unknown");

      // 同账号加一条新任务,用不同内容让 hash 走 siblings 分支
      await client.query(
        `INSERT INTO ${schema}.plan_tasks (id, plan_id, profile_id, date, channel, format, topic, angle, goal, status)
         VALUES ('task-2', 'plan-1', 'p-1', '2026-09-10', 'xiaohongshu', 'note', 'topic', 'angle', 'goal', 'ready')`,
      );
      const r2 = await call(userId, {
        action: "create",
        taskId: "task-2",
        accountId: "acc-1",
        payload: { ...PAYLOAD, title: "第二条" },
      });
      expect(r2.created).toBe(true);
      expect(r2.job.payload.extension?.phase).toBe("preparing");
      expect(r2.job.id).not.toBe(stuck.id);
    });

    it("同账号有一单还在 submitting(还在写)→ 仍阻塞新任务", async () => {
      const { userId, schema, job: stuck } = await createdJob();
      await event(userId, stuck, "uploading");
      await event(userId, stuck, "submitting");

      await client.query(
        `INSERT INTO ${schema}.plan_tasks (id, plan_id, profile_id, date, channel, format, topic, angle, goal, status)
         VALUES ('task-2', 'plan-1', 'p-1', '2026-09-10', 'xiaohongshu', 'note', 'topic', 'angle', 'goal', 'ready')`,
      );
      await expect(
        call(userId, { action: "create", taskId: "task-2", accountId: "acc-1", payload: { ...PAYLOAD, title: "第二条" } }),
      ).rejects.toMatchObject({ status: 409, message: "该账号还有未完成的发布任务，请先等待当前任务结束" });
    });
  });

  describe("action=get", () => {
    it("执行中超过 5 分钟没更新且未提交 → waiting_user_action + needs_action(防插件假死)", async () => {
      const { userId, schema, job } = await createdJob();
      await client.query(
        `UPDATE ${schema}.publish_jobs
         SET payload = jsonb_set(payload, '{extension,updatedAt}', to_jsonb($2::bigint))
         WHERE id = $1`,
        [job.id, Date.now() - 6 * 60_000],
      );
      const r = await call(userId, { action: "get", jobId: job.id });
      expect(r.created).toBe(false);
      expect(r.job.status).toBe("waiting_user_action");
      expect(r.job.payload.extension?.phase).toBe("needs_action");
    });

    it("执行中超过 5 分钟没更新且已提交 → waiting_user_action + unknown(已发待核对,不自动重发)", async () => {
      const { userId, schema, job } = await createdJob();
      await event(userId, job, "uploading");
      await event(userId, job, "submitting");
      await client.query(
        `UPDATE ${schema}.publish_jobs
         SET payload = jsonb_set(payload, '{extension,updatedAt}', to_jsonb($2::bigint))
         WHERE id = $1`,
        [job.id, Date.now() - 6 * 60_000],
      );
      const r = await call(userId, { action: "get", jobId: job.id });
      expect(r.job.status).toBe("waiting_user_action");
      expect(r.job.payload.extension?.phase).toBe("unknown");
    });
  });

  describe("action=event(回执)", () => {
    it("执行凭证不对 → 400", async () => {
      const { userId, job } = await createdJob();
      await expect(
        call(userId, { action: "event", jobId: job.id, executionId: "stale", phase: "uploading" }),
      ).rejects.toMatchObject({ status: 400, message: "发布回执不合法" });
    });

    it("从没提交过就报告发布成功 → 409", async () => {
      const { userId, job } = await createdJob();
      const { job: paused } = await event(userId, job, "needs_action");
      await expect(event(userId, paused, "published", { noteUrl: NOTE_URL })).rejects.toMatchObject({
        status: 409,
        message: "尚未提交，不能报告发布结果",
      });
    });

    it("已提交但 published 没带作品链接 → 400", async () => {
      const { userId, job } = await createdJob();
      await event(userId, job, "uploading");
      await event(userId, job, "submitting");
      await expect(event(userId, job, "published")).rejects.toMatchObject({
        status: 400,
        message: "发布成功须提供已核对的作品链接",
      });
    });

    it("published 带作品链接 → 写 publish_records + 任务标 published", async () => {
      const { userId, schema, job } = await createdJob();
      await event(userId, job, "uploading");
      await event(userId, job, "submitting");
      const r = await event(userId, job, "published", { noteUrl: NOTE_URL });
      expect(r.job.status).toBe("published");
      expect(r.job.payload.extension?.noteUrl).toBe(NOTE_URL);

      const record = await client.query<{ url: string }>(
        `SELECT url FROM ${schema}.publish_records WHERE id = $1`,
        [`pub_${job.id}`],
      );
      expect(record.rows[0]?.url).toBe(NOTE_URL);
      const task = await client.query<{ status: string }>(`SELECT status FROM ${schema}.plan_tasks WHERE id = 'task-1'`);
      expect(task.rows[0]?.status).toBe("published");
    });
  });

  describe("跨档案 / 找不到", () => {
    it("jobId 不存在 → 404", async () => {
      const { userId } = await setupUser();
      await expect(call(userId, { action: "get", jobId: "does-not-exist" })).rejects.toMatchObject({
        status: 404,
        message: "插件任务不存在",
      });
    });

    it("任务属于其他档案 → 404", async () => {
      const { userId, schema, job } = await createdJob();
      await client.query(`UPDATE ${schema}.publish_jobs SET profile_id = 'p-B' WHERE id = $1`, [job.id]);
      await expect(call(userId, { action: "get", jobId: job.id })).rejects.toMatchObject({
        status: 404,
        message: "插件任务不存在",
      });
    });
  });

/**
 * action=dispatch / claimQueuedJobForExtension(2026-09-24,docs/41 §3.2)。
 *
 * 调度器把一条**排队中**的任务交给插件执行 —— **认领,不新建**(create 是按内容算 id 的
 * 幂等重入,排队任务本来就占着那条内容,复用 create 只会被拒)。
 *
 * `allowed` 是策略参数(今天就是 core 的能力位 `autoPublishExtension`),传进来而不是在函数里读:
 * 位没开的渠道在真机上根本走不到认领那一步,而认领本身的状态判据得有人盯着。
 */
describe("action=dispatch", () => {
  /** 直接造一条 queued 任务(那条路平时由审核中心的 publish:enqueue 建) */
  async function seedQueuedJob(schema: string, opts: { extension?: boolean; status?: string; autoDisabled?: boolean } = {}): Promise<void> {
    await seedAccount(schema, "p-1", { autoDisabled: opts.autoDisabled });
    await seedTask(schema, "p-1");
    const payload = { ...PAYLOAD, dispatch: "extension", ...(opts.extension ? { extension: { executionId: "e-0", expectedAccountId: ACCOUNT_XHS_ID, phase: "preparing", updatedAt: 1, message: "准备" } } : {}) };
    await client.query(
      `INSERT INTO ${schema}.publish_jobs (id, task_id, profile_id, account_id, channel, status, scheduled_at, attempt_count, payload, created_at)
       VALUES ('job-q', 'task-1', 'p-1', 'acc-1', 'xiaohongshu', $1, $2, 0, $3::jsonb, $2)`,
      [opts.status ?? "queued", Date.now(), JSON.stringify(payload)],
    );
  }

  const claim = (userId: string, allowed: () => boolean) =>
    withTenant(userId, (db) => claimQueuedJobForExtension(db, { jobId: "job-q", profileId: "p-1", allowed }));

  it("认领前可以只读当前档案的插件队列，跨档案仍拒绝", async () => {
    const { userId, schema } = await setupUser();
    await seedQueuedJob(schema);
    const { job } = await call(userId, { action: "get", jobId: "job-q" });
    expect(job.status).toBe("queued");
    expect(job.payload.extension).toBeUndefined();
    expect(job.attemptCount).toBe(0);
    await client.query(`UPDATE ${schema}.publish_jobs SET profile_id = 'p-B' WHERE id = 'job-q'`);
    await expect(call(userId, { action: "get", jobId: "job-q" })).rejects.toMatchObject({ status: 404 });
  });

  it("B站默认拒绝无人值守；获准认领时保留视频、分区和 AI 声明，不能二次认领", async () => {
    const { userId, schema } = await setupUser();
    await seedQueuedJob(schema);
    const payload = { ...PAYLOAD, coverPaths: [], videoPath: "/tmp/video.mp4", dispatch: "extension",
      bilibili: { category: "科技数码", declaration: "含AI生成内容" } };
    await client.query(`UPDATE ${schema}.media_accounts SET channel = 'bilibili', profile_url = 'https://space.bilibili.com/123456' WHERE id = 'acc-1'`);
    await client.query(`UPDATE ${schema}.plan_tasks SET channel = 'bilibili' WHERE id = 'task-1'`);
    await client.query(`UPDATE ${schema}.publish_jobs SET channel = 'bilibili', payload = $1::jsonb WHERE id = 'job-q'`, [JSON.stringify(payload)]);
    await expect(call(userId, { action: "dispatch", jobId: "job-q" })).rejects.toThrow("还没有插件路径的无人值守发布");
    const job = await claim(userId, () => true);
    expect(job.payload).toMatchObject({ ...payload, extension: { phase: "preparing", expectedAccountId: "123456" } });
    await expect(call(userId, { action: "dispatch", jobId: "job-q" })).rejects.toThrow("已经在插件里执行");
  });

  it("认领成功:转 uploading、带上执行凭证、尝试次数 +1,dispatch 留着", async () => {
    const { userId, schema } = await setupUser();
    await seedQueuedJob(schema);
    const job = await claim(userId, () => true);

    expect(job.status).toBe("uploading");
    expect(job.attemptCount).toBe(1);
    expect(job.payload.extension).toMatchObject({ phase: "preparing", expectedAccountId: ACCOUNT_XHS_ID });
    expect(job.payload.extension!.executionId).toBeTruthy();
    // `dispatch` 不能被抹掉 —— 后面的回报阶段还要靠它认路
    expect(job.payload.dispatch).toBe("extension");
    // 起跑时刻要写上(界面上「计划 · 实际」看的就是它)
    expect(job.startedAt).toBeTruthy();
  });

  it("位没开就不许认领 —— 先有实现,再开位", async () => {
    const { userId, schema } = await setupUser();
    await seedQueuedJob(schema);
    await expect(claim(userId, () => false)).rejects.toThrow(/还没有插件路径的无人值守发布/);
  });

  it("已经不在排队 / 已经在插件里执行 → 各自说清,不重复派发", async () => {
    const published = await setupUser();
    await seedQueuedJob(published.schema, { status: "published" });
    await expect(claim(published.userId, () => true)).rejects.toThrow(/已经不在排队/);

    const running = await setupUser();
    await seedQueuedJob(running.schema, { extension: true });
    await expect(claim(running.userId, () => true)).rejects.toThrow(/已经在插件里执行/);
  });

  it("账号被自动停用时不许认领", async () => {
    const { userId, schema } = await setupUser();
    await seedQueuedJob(schema, { autoDisabled: true });
    await expect(claim(userId, () => true)).rejects.toThrow(/请选择可用的/);
  });

  it("路由那条 action=dispatch:能力位开了就认领成功,并把任务交给插件", async () => {
    // 端到端那条:小红书与知乎的 `autoPublishExtension` 已开位(2026-09-24)→ 认领放行。
    // 「位没开」的拒绝路径由上面 `claim(..., () => false)` 那条盯着(两条判据是分开的)。
    const { userId, schema } = await setupUser();
    await seedQueuedJob(schema);
    const { job } = await call(userId, { action: "dispatch", jobId: "job-q" });
    expect(job.status).toBe("uploading");
    expect(job.payload.extension).toMatchObject({ phase: "preparing", expectedAccountId: ACCOUNT_XHS_ID });
    expect(job.payload.dispatch).toBe("extension");
  });
});
});
