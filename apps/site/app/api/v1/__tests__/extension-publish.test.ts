import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ExtensionPublisher } from "../../../../../desktop/src/main/collection/publishing";
import { BrowserPublisher } from "../../../../../extension/src/background/publishing";

// Node 回归测试没有 Electron 窗口，保留完整发布 RPC 与数据库链路。
vi.mock("../../../../../desktop/src/main/events", () => ({ emitToRenderer: vi.fn() }));
import { encodeFrame, FrameDecoder } from "../../../../../desktop/src/main/collection/framing";
import type { Asset, MediaAccount, PublishCommand } from "@gravity/core";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";
import { POST } from "../extension-publish/route";
import { PATCH } from "../publish-jobs/[id]/route";
import { POST as confirmDeletion } from "../publishes/[id]/deletion/route";
import type { PublishJob } from "@gravity/core";

(isPgAvailable() ? describe : describe.skip)("插件发布事务", () => {
  let user: Awaited<ReturnType<typeof seedUser>>;
  const payload = { variantId: "v", title: "测试图文", body: "正文", hashtags: [], coverPaths: ["/fixture/image.png"] };
  const call = (body: unknown, token = user.token) => POST(authedRequest("http://localhost/api/v1/extension-publish", { method: "POST", body: JSON.stringify(body) }, token));
  const create = () => call({ action: "create", taskId: "t", accountId: "a", payload });
  const event = (job: PublishJob, phase: string, more = {}) => call({ action: "event", jobId: job.id, executionId: job.payload.extension!.executionId, phase, ...more });
  beforeAll(setupApiTests); afterAll(teardownApiTests);
  beforeEach(async () => {
    await cleanDb(); user = await seedUser(); await setActiveProfile(user.userId, "p");
    const schema = `tenant_${user.userId}`;
    await pg().query(`INSERT INTO "${schema}".media_accounts (id,profile_id,channel,display_name,profile_url,created_at) VALUES ('a','p','xiaohongshu','测试账号','https://www.xiaohongshu.com/user/profile/${"a".repeat(24)}',1)`);
    await pg().query(`INSERT INTO "${schema}".plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status) VALUES ('t','plan','p','2026-09-09','xiaohongshu','image_text','测试','测试','ready')`);
  });
  it("并发点击只创建一条任务，提交许可只发一次，审核和发布回执入现有表", async () => {
    const responses = await Promise.all([create(), create()]);
    expect(responses.map(r => r.status)).toEqual([200, 200]);
    const bodies = await Promise.all(responses.map(r => r.json()));
    expect(bodies.filter(b => b.created)).toHaveLength(1);
    const job = bodies[0].job as PublishJob;
    expect((await event(job, "published")).status).toBe(409);
    expect((await event(job, "uploading")).status).toBe(200);
    const submits = await Promise.all([event(job, "submitting"), event(job, "submitting")]);
    expect(submits.map(r => r.status).sort()).toEqual([200, 409]);
    const noteUrl = `https://www.xiaohongshu.com/explore/${"b".repeat(24)}`;
    expect((await event(job, "reviewing", { noteUrl })).status).toBe(200);
    expect((await event(job, "published", { noteUrl })).status).toBe(200);
    expect((await event(job, "published", { noteUrl })).status).toBe(200);
    expect((await pg().query(`SELECT * FROM "tenant_${user.userId}".publish_records`)).rows).toHaveLength(1);
    expect((await pg().query(`SELECT status FROM "tenant_${user.userId}".publish_jobs`)).rows[0].status).toBe("published");
  });
  it("确认删除后保留旧记录并为同一任务建立独立重发，旧作品不能重复占用新回执", async () => {
    const first = (await (await create()).json()).job as PublishJob;
    await event(first, "uploading"); await event(first, "submitting");
    const oldUrl = `https://www.xiaohongshu.com/explore/${"b".repeat(24)}`;
    expect((await event(first, "published", { noteUrl: oldUrl })).status).toBe(200);
    const oldId = `pub_${first.id}`;
    const deletionUrl = `http://localhost/api/v1/publishes/${oldId}/deletion`;
    expect((await confirmDeletion(authedRequest(deletionUrl, { method: "POST", body: JSON.stringify({ confirmed: false }) }, user.token), { params: Promise.resolve({ id: oldId }) })).status).toBe(400);
    expect((await confirmDeletion(authedRequest(deletionUrl, { method: "POST", body: JSON.stringify({ confirmed: true }) }, user.token), { params: Promise.resolve({ id: oldId }) })).status).toBe(200);
    expect((await pg().query(`SELECT status FROM "tenant_${user.userId}".plan_tasks WHERE id='t'`)).rows[0].status).toBe("ready");
    expect((await create()).status).toBe(409);
    const republish = () => call({ action: "create", taskId: "t", accountId: "a", replacesRecordId: oldId, payload });
    const created = await (await republish()).json();
    expect(created.created).toBe(true);
    expect(created.job.id).not.toBe(first.id);
    expect(created.job.payload.replacesRecordId).toBe(oldId);
    expect((await (await republish()).json()).created).toBe(false);
    await event(created.job, "uploading"); await event(created.job, "submitting");
    const newUrl = `https://www.xiaohongshu.com/explore/${"c".repeat(24)}`;
    expect((await event(created.job, "published", { noteUrl: newUrl })).status).toBe(200);
    const rows = (await pg().query(`SELECT id,url,deleted_at,replaces_record_id FROM "tenant_${user.userId}".publish_records ORDER BY published_at`)).rows;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: oldId, url: oldUrl, replaces_record_id: null });
    expect(rows[0].deleted_at).not.toBeNull();
    expect(rows[1]).toMatchObject({ url: newUrl, deleted_at: null, replaces_record_id: oldId });
    expect((await republish()).status).toBe(409);
  });
  /**
   * 2026-09-23 实机:知乎的作品在平台上被删了,Gravity 里却出不来 ——
   * 桌面端的链接检查对知乎恒为「无法确认」(平台把程序化请求 403 掉,不在 404/410 之列),
   * UI 因此不给删除入口;而这里原先还有一道 `channel !== "xiaohongshu"` 的闸门,
   * 就算给了也会 409「当前只支持小红书作品重发」。记录清不掉 ⟹ 任务永远停在「已发布」,
   * 重发又被「仍有关联的有效作品」拦着。
   *
   * 这条锁的是:**删除确认是用户断言,不该按渠道设限**。
   */
  it("知乎的发布记录同样能确认删除，任务回到待发布", async () => {
    const schema = `tenant_${user.userId}`;
    await pg().query(`INSERT INTO "${schema}".media_accounts (id,profile_id,channel,display_name,profile_url,created_at) VALUES ('az','p','zhihu','知乎号','https://www.zhihu.com/people/someone',1)`);
    await pg().query(`INSERT INTO "${schema}".plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status) VALUES ('tz','plan','p','2026-09-23','zhihu','article','测试','测试','published')`);
    await pg().query(`INSERT INTO "${schema}".publish_records (id,task_id,profile_id,channel,url,published_at) VALUES ('pub_z','tz','p','zhihu','https://zhuanlan.zhihu.com/p/1',2)`);
    const response = await confirmDeletion(
      authedRequest("http://localhost/api/v1/publishes/pub_z/deletion", { method: "POST", body: JSON.stringify({ confirmed: true }) }, user.token),
      { params: Promise.resolve({ id: "pub_z" }) },
    );
    expect(response.status).toBe(200);
    const record = (await pg().query(`SELECT deleted_at, deletion_confirmed_by FROM "${schema}".publish_records WHERE id='pub_z'`)).rows[0];
    expect(record.deleted_at).not.toBeNull();
    expect(record.deletion_confirmed_by).toBe("user");
    expect((await pg().query(`SELECT status FROM "${schema}".plan_tasks WHERE id='tz'`)).rows[0].status).toBe("ready");
  });

  it("旧 PATCH 不能重新入队，错误凭证和跨档案回执被拒绝", async () => {
    const { job } = await (await create()).json();
    expect((await PATCH(authedRequest("http://localhost/api/v1/publish-jobs/" + job.id, { method: "PATCH", body: JSON.stringify({ status: "queued" }) }, user.token), { params: Promise.resolve({ id: job.id }) })).status).toBe(409);
    expect((await call({ action: "event", jobId: job.id, executionId: "wrong", phase: "uploading" })).status).toBe(400);
    await setActiveProfile(user.userId, "other");
    expect((await event(job, "uploading")).status).toBe(404);
    expect((await call({ action: "get", jobId: job.id }, "invalid")).status).toBe(401);
  });
  it("提交后中断只核对；未提交的中断可显式恢复并拒绝旧执行凭证", async () => {
    const { job } = await (await create()).json();
    await event(job, "needs_action");
    const resumed = await (await call({ action: "create", taskId: "t", accountId: "a", payload, resume: true })).json();
    expect(resumed.created).toBe(true);
    expect(resumed.job.payload.extension.executionId).not.toBe(job.payload.extension.executionId);
    expect((await event(job, "uploading")).status).toBe(400);
    await event(resumed.job, "uploading"); await event(resumed.job, "submitting"); await event(resumed.job, "unknown");
    const retry = await (await call({ action: "create", taskId: "t", accountId: "a", payload, resume: true })).json();
    expect(retry.created).toBe(false);
    expect((await event(resumed.job, "submitting")).status).toBe(409);
  });
  it("抖音已提交且结果未知时可显式建立一条重发任务，保留旧尝试", async () => {
    const schema = `tenant_${user.userId}`;
    await pg().query(`INSERT INTO "${schema}".media_accounts (id,profile_id,channel,display_name,profile_url,created_at) VALUES ('dy','p','douyin','抖音号','https://www.douyin.com/user/MS4wLjABAAAAexampleExampleExample-_09',1)`);
    await pg().query(`INSERT INTO "${schema}".plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status) VALUES ('td','plan','p','2026-09-09','douyin','video','测试','测试','ready')`);
    const videoPayload = { variantId: "v", title: "测试视频", body: "", hashtags: [], coverPaths: [], videoPath: "/fixture/video.mp4" };
    const createVideo = (extra: Record<string, unknown> = {}) => call({ action: "create", taskId: "td", accountId: "dy", payload: videoPayload, ...extra });
    const firstResponse = await createVideo();
    expect(firstResponse.status).toBe(200);
    const first = (await firstResponse.json()).job as PublishJob;
    expect((await createVideo({ retryOfJobId: first.id })).status).toBe(409);
    await event(first, "uploading"); await event(first, "submitting"); await event(first, "unknown");
    const retried = await createVideo({ retryOfJobId: first.id });
    expect(retried.status).toBe(200);
    const second = (await retried.json()).job as PublishJob;
    expect(second.id).not.toBe(first.id);
    expect(second.payload.extension?.submittedAt).toBeUndefined();
    expect((await event(second, "needs_action")).status).toBe(200);
    const resumed = await call({ action: "resume_job", jobId: second.id });
    expect(resumed.status).toBe(200);
    const resumedJob = (await resumed.json()).job as PublishJob;
    expect(resumedJob.id).toBe(second.id);
    expect(resumedJob.payload.extension?.executionId).not.toBe(second.payload.extension?.executionId);
    expect((await event(second, "uploading")).status).toBe(400);
    expect((await (await createVideo({ retryOfJobId: first.id })).json()).created).toBe(false);
    expect((await createVideo()).status).toBe(200);
    expect((await pg().query(`SELECT id FROM "${schema}".publish_jobs WHERE task_id='td'`)).rows).toHaveLength(2);
  });
  it("拒绝缺图、超大输入和跨任务内容", async () => {
    expect((await call({ action: "create", taskId: "t", accountId: "a", payload: { ...payload, coverPaths: [] } })).status).toBe(400);
    expect((await call({ padding: "x".repeat(33000) })).status).toBe(413);
    expect((await call({ action: "create", taskId: "missing", accountId: "a", payload })).status).toBe(404);
  });
  it("插件运行器→分帧通信→主进程→鉴权API→PostgreSQL 完整往返", async () => {
    const root = mkdtempSync(join(tmpdir(), "gravity-e2e-"));
    const file = join(root, "测试图片.png");
    writeFileSync(file, Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), Buffer.alloc(8200)]));
    const api = {
      getContextKey: () => "test-session",
      listAssets: async () => ({ assets: [{ filePath: file }] as Asset[] }),
      // 渠道从**账号**查(不是调用方传的)—— 与上面 INSERT 的媒体账号保持一致
      listMediaAccounts: async () => ({ accounts: [{ id: "a", channel: "xiaohongshu" }] as MediaAccount[] }),
      extensionPublish: async (body: Record<string, unknown>) => {
        const response = await call(body); const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        return result as { job: PublishJob; created: boolean };
      },
    };
    const desktop = new ExtensionPublisher(api, root);
    const toDesktop = new FrameDecoder(), toBrowser = new FrameDecoder();
    const browser = new BrowserPublisher(message => { for (const decoded of toDesktop.push(encodeFrame(message))) void desktop.receive(decoded); });
    let completed: Promise<void> | undefined;
    desktop.connect(message => {
      for (const decoded of toBrowser.push(encodeFrame(message))) {
        const m = decoded as { type: string; command: PublishCommand; id: string; result?: unknown; error?: string };
        if (m.type === "PUBLISH_START") completed = browser.run(m.command);
        else browser.reply(m);
      }
    });
    await desktop.receive({ type: "PUBLISH_CAPABILITIES", version: 1 });
    const clicks: string[] = [];
    // 桩要与生产代码同步:`waitForCreatorUrl`(bd31f91 加)会轮询 `chrome.tabs.get`
    // 直到地址真的落位。少了 `get`,调用抛 `chrome.tabs.get is not a function`,
    // 会被它那句 catch 兜成「核对标签页已关闭」—— 表现为**提交成功、回执永远 pending**,
    // 看着像生产故障,实际是这个桩过期了。桩法照抄扩展单测 publishing.test.ts。
    let tabUrl = "";
    vi.stubGlobal("chrome", { tabs: {
      create: async (options: { url: string }) => { tabUrl = options.url; return { id: 1 }; },
      update: async (_id: number, options: { url?: string }) => { if (options?.url) tabUrl = options.url; },
      get: async (id: number) => ({ id, url: tabUrl }),
      sendMessage: async (_id: number, message: { type: string; action: string }) => {
        if (message.type === "PUBLISH_READY") return true;
        if (message.action === "submit") clicks.push("submit");
        return { value: message.action === "inspect" ? { phase: "published", noteUrl: `https://www.xiaohongshu.com/explore/${"b".repeat(24)}` } : true };
      } } });
    try {
      const job = await desktop.start({ taskId: "t", accountId: "a", payload: { ...payload, coverPaths: [file] } });
      await completed;
      const saved = await api.extensionPublish({ action: "get", jobId: job.id });
      expect({ status: saved.job.status, error: saved.job.lastError }).toEqual({ status: "published", error: null });
      expect(saved.job.publishRecordId).toBe(`pub_${job.id}`);
      expect(clicks).toHaveLength(1);
      expect((await pg().query(`SELECT url FROM "tenant_${user.userId}".publish_records`)).rows[0].url).toContain("b".repeat(24));
    } finally { browser.disconnect(); desktop.disconnect(); vi.unstubAllGlobals(); rmSync(root, { recursive: true, force: true }); }
  });

  /**
   * 「删除」与「重发」是**两种意图**(docs/41 §2.3)。
   *
   * 缺省=删了稍后重发(任务退回 ready);`retireTask` = 这篇不要了 —— 任务标 skipped,
   * **并取消它还排着的 queued 发布**。只删记录的话任务还活着,自动发布还能再把它发出去,
   * 而用户说的正是「不要了」。
   */
  it("不要了：任务标 skipped，并把还排着的 queued 发布一并取消", async () => {
    const first = (await (await create()).json()).job as PublishJob;
    await event(first, "uploading"); await event(first, "submitting");
    const url = `https://www.xiaohongshu.com/explore/${"b".repeat(24)}`;
    expect((await event(first, "published", { noteUrl: url })).status).toBe(200);
    const recordId = `pub_${first.id}`;

    // 再排一条同账号的发布任务(它会拦下新建,所以直接用 SQL 造一条 queued)
    const schema = `tenant_${user.userId}`;
    await pg().query(`INSERT INTO "${schema}".publish_jobs (id,task_id,profile_id,account_id,channel,status,scheduled_at,payload,created_at) VALUES ('job-q','t','p','a','xiaohongshu','queued',1,'{}'::jsonb,1)`);

    const res = await confirmDeletion(
      authedRequest(`http://localhost/api/v1/publishes/${recordId}/deletion`, { method: "POST", body: JSON.stringify({ confirmed: true, retireTask: true }) }, user.token),
      { params: Promise.resolve({ id: recordId }) },
    );
    expect(res.status).toBe(200);

    const tasks = await pg().query<{ status: string }>(`SELECT status FROM "${schema}".plan_tasks WHERE id='t'`);
    expect(tasks.rows[0].status, "「不要了」要把任务收尾").toBe("skipped");
    const queued = await pg().query<{ status: string; last_error: string }>(`SELECT status, last_error FROM "${schema}".publish_jobs WHERE id='job-q'`);
    expect(queued.rows[0].status, "还排着的发布要取消").toBe("failed_abandoned");
    expect(queued.rows[0].last_error).toContain("不要了");
  });

});
