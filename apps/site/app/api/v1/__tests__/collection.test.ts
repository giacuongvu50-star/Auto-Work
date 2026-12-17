import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { parseVisibleCount, type CollectionBatch, type CollectionTask } from "@gravity/core";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";
import { POST } from "../collection/metrics/route";
import { GET as accounts } from "../accounts/route";
import { GET as profile } from "../profiles/route";
import { GET as overview } from "../publishes/overview/route";
import { CollectionCoordinator, type CollectionApi } from "../../../../../desktop/src/main/collection/coordinator";
import { startCollectorBridge } from "../../../../../desktop/src/main/collection/collectorBridge";
import { FrameDecoder, encodeFrame } from "../../../../../desktop/src/main/collection/framing";
import { CollectionRunner } from "../../../../../extension/src/background/taskRunner";
import { readXiaohongshu } from "../../../../../extension/src/platforms/xiaohongshu";

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;
skipIfNoPg("采集 API + Native Host + PostgreSQL 闭环", () => {
  let user: Awaited<ReturnType<typeof seedUser>>;
  const baseBatch = (): CollectionBatch => ({ protocolVersion: "1.0", taskId: "task_test", batchId: "1", profileId: "p", accountId: "a", publishRecordId: "r", platform: "xiaohongshu", sourceAccountId: "aaaaaaaaaaaaaaaaaaaaaaaa", loggedAccountId: "aaaaaaaaaaaaaaaaaaaaaaaa", noteId: "bbbbbbbbbbbbbbbbbbbbbbbb", capturedAt: Date.now(), adapterVersion: "xhs-visible-2", scope: "lifetime", metrics: { likes: parseVisibleCount("1.2万"), favorites: parseVisibleCount("0"), comments: parseVisibleCount(null) } });
  const submit = (b: unknown, token = user.token) => POST(authedRequest("http://localhost/api/v1/collection/metrics", { method: "POST", body: JSON.stringify(b) }, token));
  beforeAll(setupApiTests);
  afterAll(teardownApiTests);
  beforeEach(async () => {
    await cleanDb();
    user = await seedUser();
    await setActiveProfile(user.userId, "p");
    const schema = `tenant_${user.userId}`;
    await pg().query(`INSERT INTO "${schema}".media_accounts (id,profile_id,channel,display_name,profile_url,created_at) VALUES ('a','p','xiaohongshu','测试账号','https://www.xiaohongshu.com/user/profile/aaaaaaaaaaaaaaaaaaaaaaaa',1)`);
    await pg().query(`INSERT INTO "${schema}".publish_records (id,task_id,profile_id,channel,url,published_at) VALUES ('r','existing_task','p','xiaohongshu','https://www.xiaohongshu.com/explore/bbbbbbbbbbbbbbbbbbbbbbbb',1)`);
  });
  it("真实入库后可经现有总览读取；并发重传只写一行；内容冲突返回409", async () => {
    const batch = baseBatch();
    const responses = await Promise.all([submit(batch), submit(batch)]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    const receipts = await Promise.all(responses.map((r) => r.json()));
    expect(receipts.map((r) => r.duplicate).sort()).toEqual([false, true]);
    const rows = await pg().query(`SELECT data FROM "tenant_${user.userId}".metric_entries`);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].data.likes).toBe(12000);
    expect(rows.rows[0].data).not.toHaveProperty("comments");
    expect(rows.rows[0].data.collection.completeness).toBe("partial");
    const page = await (await overview(authedRequest("http://localhost/api/v1/publishes/overview", {}, user.token))).json();
    expect(page.overview[0].latestMetric.likes).toBe(12000);
    expect((await submit({ ...batch, metrics: { ...batch.metrics, likes: parseVisibleCount("2万") } })).status).toBe(409);
  });
  it("拒绝未认证、跨租户、跨档案、其他账号及其他作品", async () => {
    const batch = baseBatch();
    expect((await submit(batch, "invalid-test-token")).status).toBe(401);
    const other = await seedUser("other@example.com");
    await setActiveProfile(other.userId, "p");
    expect((await submit(batch, other.token)).status).toBe(404);
    expect((await submit({ ...batch, loggedAccountId: "cccccccccccccccccccccccc" })).status).toBe(409);
    expect((await submit({ ...batch, noteId: "cccccccccccccccccccccccc" })).status).toBe(409);
    await setActiveProfile(user.userId, "p2");
    expect((await submit(batch)).status).toBe(409);
    expect((await pg().query(`SELECT count(*)::int AS n FROM "tenant_${user.userId}".metric_entries`)).rows[0].n).toBe(0);
  });
  it('扫码恢复后的带标题批次经过 API 保存，重复提交不重复入库',async()=>{
    const batch={...baseBatch(),title:'平台修改后的实际标题',metrics:{...baseBatch().metrics,views:parseVisibleCount('123')}};
    const first=await submit(batch);expect(first.status).toBe(200);
    const receipt=await first.json();expect(receipt).toMatchObject({taskId:batch.taskId,batchId:'1',duplicate:false});
    const second=await submit(batch);expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({metricEntryId:receipt.metricEntryId,duplicate:true});
    const entries=await pg().query(`SELECT data FROM "tenant_${user.userId}".metric_entries`);
    expect(entries.rows).toHaveLength(1);expect(entries.rows[0].data.views).toBe(123);
    const records=await pg().query(`SELECT title FROM "tenant_${user.userId}".publish_records WHERE id='r'`);
    expect(records.rows[0].title).toBe(batch.title);
    expect((await submit({...batch,title:'篡改同一批次标题'})).status).toBe(409);
  });
  it("拒绝超大正文、注入字段和无可用指标", async () => {
    expect((await submit({ ...baseBatch(), cookie: "not-a-real-cookie" })).status).toBe(400);
    expect((await submit({ padding: "x".repeat(18000) })).status).toBe(413);
    expect((await submit({ ...baseBatch(), metrics: { likes: parseVisibleCount(null), favorites: parseVisibleCount(null), comments: parseVisibleCount(null) } })).status).toBe(400);
  });
  it("数据库拒绝写入时不返回成功；恢复后原批次可以重试", async () => {
    const schema = `tenant_${user.userId}`;
    await pg().query(`CREATE FUNCTION "${schema}".reject_collection() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test-only failure'; END $$`);
    await pg().query(`CREATE TRIGGER reject_collection BEFORE INSERT ON "${schema}".metric_entries FOR EACH ROW EXECUTE FUNCTION "${schema}".reject_collection()`);
    const batch = baseBatch();
    expect((await submit(batch)).status).toBe(503);
    expect((await pg().query(`SELECT count(*)::int AS n FROM "${schema}".metric_entries`)).rows[0].n).toBe(0);
    await pg().query(`DROP TRIGGER reject_collection ON "${schema}".metric_entries`);
    expect((await submit(batch)).status).toBe(200);
  });
  it("归档后的档案不能接收迟到结果", async () => {
    await pg().query(`UPDATE "tenant_${user.userId}".profiles SET deleted_at = 1 WHERE id = 'p'`);
    expect((await submit(baseBatch())).status).toBe(409);
  });
  it.skipIf(process.platform !== "win32")("扩展采集器 → 真实 Windows 宿主 → 桌面协调器 → HTTP API → PG → ACK", async () => {
    // DOM 为明确标注的固定测试页面；Native Host、管道、HTTP、鉴权和 PG 都用真实实现。
    const { JSDOM } = createRequire(import.meta.url)("jsdom");
    const dom = new JSDOM('<a href="https://www.xiaohongshu.com/user/profile/aaaaaaaaaaaaaaaaaaaaaaaa">我</a><div id="noteContainer"><div class="author-container"><a href="https://www.xiaohongshu.com/user/profile/aaaaaaaaaaaaaaaaaaaaaaaa">作者</a></div><div class="interaction-container"><div class="like-wrapper"><span class="count">1.2万</span></div><div class="collect-wrapper"><span class="count">0</span></div><div class="chat-wrapper"><span class="count">9</span></div></div></div>');
    dom.window.Element.prototype.getClientRects = () => ({ length: 1 });
    const http = createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const request = new Request(`http://localhost${req.url}`, { method: req.method, headers: { authorization: req.headers.authorization ?? "" }, ...(req.method === "POST" ? { body: Buffer.concat(chunks) } : {}) });
        const handler = req.url === "/collection/metrics" ? POST : req.url === "/accounts" ? accounts : req.url === "/profiles" ? profile : overview;
        const response = await handler(request);
        res.writeHead(response.status, { "Content-Type": "application/json" });
        res.end(await response.text());
      } catch { res.writeHead(500); res.end(); }
    });
    http.listen(0, "127.0.0.1");
    await once(http, "listening");
    const address = http.address() as { port: number };
    const request = async <T>(path: string, batch?: CollectionBatch): Promise<T> => {
      const response = await fetch(`http://127.0.0.1:${address.port}${path}`, { headers: { Authorization: `Bearer ${user.token}` }, ...(batch ? { method: "POST", body: JSON.stringify(batch) } : {}) });
      if (!response.ok) throw new Error(`测试 API 返回 ${response.status}`);
      return response.json() as Promise<T>;
    };
    const api: CollectionApi = { getContextKey: () => "test-session", getActiveProfile: () => request("/profiles"), listMediaAccounts: () => request("/accounts"), listPublishOverview: () => request("/publishes/overview"), submitCollection: (batch) => request("/collection/metrics", batch) };
    const coordinator = new CollectionCoordinator(api);
    // 测试使用独立管道，不能占用正在运行的用户客户端通信端点。
    const testPipeName = `gravity-collector-test-${process.pid}-${Date.now()}`;
    const bridge = startCollectorBridge(coordinator, `\\\\.\\pipe\\${testPipeName}`);
    await bridge.ready;
    const dir = await mkdtemp(join(tmpdir(), "gravity-collector-test-"));
    const exe = join(dir, "gravity-collector.exe");
    const source = await readFile(resolve('apps/native-host/src/Program.cs'), 'utf8');
    const pipeExpression = '"gravity-collector-" + suffix';
    expect(source.split(pipeExpression)).toHaveLength(2);
    const testHost = join(dir, 'Program.cs');
    await writeFile(testHost, source.replace(pipeExpression, JSON.stringify(testPipeName)));
    execFileSync(join(process.env.WINDIR ?? "C:\\Windows", "Microsoft.NET/Framework64/v4.0.30319/csc.exe"), ["/nologo", "/target:exe", "/r:System.Web.Extensions.dll", `/out:${exe}`, testHost], { windowsHide: true });
    const origin = `chrome-extension://${"a".repeat(32)}/`;
    await writeFile(join(dir, "com.gravity.collector.json"), JSON.stringify({ allowed_origins: [origin] }));
    const host = spawn(exe, [origin], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let started = false;
    const decoder = new FrameDecoder();
    const send = (msg: unknown) => host.stdin.write(encodeFrame(msg));
    const runner = new CollectionRunner(async (task: CollectionTask) => readXiaohongshu(dom.window.document, task.url, task), send);
    try {
      await new Promise<void>((done, reject) => {
        const timer = setTimeout(() => reject(new Error(`宿主闭环超时：${JSON.stringify(coordinator.status())}`)), 15000);
        const fail = (e: unknown) => { clearTimeout(timer); reject(e); };
        host.on("error", fail);
        host.on("exit", (code) => { if (coordinator.status().state !== "complete") fail(new Error(`宿主提前退出 ${code}`)); });
        host.stdout.on("data", (chunk: Buffer) => {
          try {
            for (const raw of decoder.push(chunk)) {
              const m = raw as { type: string; task: CollectionTask; receipt: Parameters<CollectionRunner["acknowledge"]>[0] };
              if (m.type === "READY" && !started) { started = true; void coordinator.start("a", "r").catch(fail); }
              else if (m.type === "START_TASK") void runner.start(m.task).catch(fail);
              else if (m.type === "BATCH_ACK") { runner.acknowledge(m.receipt); clearTimeout(timer); done(); }
              else if (m.type === "ERROR" || m.type === "BATCH_RETRY") fail(new Error(`闭环被拒绝：${m.type}`));
            }
          } catch (e) { fail(e); }
        });
        send({ type: "HELLO", protocolVersion: "1.0", pairCode: bridge.status().pairCode });
      });
      expect(coordinator.status().state).toBe("complete");
      expect(runner.message).toContain("已保存");
      const readback = await request<{ overview: { latestMetric: { likes: number; comments: number } }[] }>("/publishes/overview");
      expect(readback.overview[0].latestMetric).toMatchObject({ likes: 12000, comments: 9 });
    } finally {
      host.kill();
      await bridge.close();
      http.closeAllConnections();
      await new Promise<void>((r) => http.close(() => r()));
      dom.window.close();
    }
  });
});
