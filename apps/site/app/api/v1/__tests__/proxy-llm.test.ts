vi.mock('@/lib/ai/serviceConfig',()=>({resolveAIService:async()=>({key:process.env.DEEPSEEK_API_KEY,baseUrl:process.env.DEEPSEEK_API_BASE})}));
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { withTenant } from "@/lib/db/tenantDb";
import { tenantQuotas } from "@/lib/db/tenantSchema";
import { seedPlans } from "@/lib/billing/seedPlans";
import { authedRequest, cleanDb, pg, seedUser, setupApiTests, teardownApiTests } from "./helpers";

/**
 * `POST /api/v1/proxy/llm` —— 结算路径(#330,这是 proxy route 的首个测试)。
 *
 * 上游是**本文件起的假 DeepSeek**(受控 SSE),不打真 API。覆盖三条终止路径:
 *
 *   1. 上游正常结束 → `usage_records` 落**实测**值(`estimated = false`);
 *   2. 客户端断连、响应流被 cancel → 补一行 `estimated = true`(按已回传内容估算),
 *      并**放弃上游**(否则它还在为空跑的生成烧 token);
 *   3. 客户端断连、走 `req.signal` 那条 → 同上(两条触发路径都接了,幂等)。
 *
 * 注意本机没有 Docker 时整个文件 skip(PG 集成测试),真跑在 CI。
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

let server: Server;
/** 本轮上游要发的帧;`stallAfterFrames` 决定发完是否保持连接(模拟「上游还在生成」) */
let frames: string[] = [];
let stallAfterFrames = false;
let upstreamStatus = 200;
/**
 * 上游是否**在正常结束之前**被放弃。
 *
 * 不能用 `req.on("close")` 当判据 —— 正常读完时它也会触发(请求完成即 close),
 * 那样断言永远为真、测不出东西。判据是「连接断了,而我们还没写完响应」。
 */
let upstreamAbortedEarly = false;
/** 上游收到的最后一个请求体(断言 max_tokens 转发用) */
let lastUpstreamBody: Record<string, unknown> = {};

const sseFrame = (content: string): string =>
  `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const USAGE_FRAME = `data: ${JSON.stringify({
  choices: [],
  usage: { prompt_tokens: 40, completion_tokens: 60, total_tokens: 100 },
})}\n\n`;

/** 等 mock 上游把请求体读完(被动监听是异步的,断言前得等一拍) */
async function waitForUpstreamBody(timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Object.keys(lastUpstreamBody).length === 0 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** 结算在断连路径上是 fire-and-forget,轮询等它落库 */
async function waitForUsageRow(key: string, timeoutMs = 5000): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { rows } = await pg().query(
      "SELECT prompt_tokens, completion_tokens, total_tokens, estimated FROM usage_records WHERE request_id = $1",
      [key],
    );
    if (rows.length > 0) return rows[0];
    if (Date.now() > deadline) throw new Error(`等 usage_records 落库超时:${key}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

/**
 * 轮询等 mock server 收到 abort。
 *
 * 为什么需要:`abandonUpstream` 里 `upstreamController.abort()` 只是**发起**,真正的
 * socket 关闭、以及 mock server 那头 `res.on("close")` 的触发都是**跨事件循环**的;
 * 而 `waitForUsageRow` 等的是「结算落库」(本地写库,很快)—— 两者没有先后保证。
 * CI 上并发跑一百多个测试文件、事件循环吃紧时,mock server 可能还没收到 close,
 * 「上游被放弃」的断言就先执行了(2026-09-21 在 CI 上真挂过一次,本地单跑复现不出)。
 *
 * 只等待、不改断言:超时后仍然由 expect 报错,测试意图不变。
 */
async function waitForUpstreamAbort(timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!upstreamAbortedEarly) {
    if (Date.now() > deadline) return;
    await new Promise((r) => setTimeout(r, 25));
  }
}

function proxyRequest(
  token: string,
  key: string,
  messages: { role: string; content: string }[],
  signal?: AbortSignal,
  extra: Record<string, unknown> = {},
): Request {
  return authedRequest(
    "http://localhost/api/v1/proxy/llm",
    {
      method: "POST",
      signal,
      body: JSON.stringify({ model: "deepseek-v4-flash", messages, request_dedupe_key: key, ...extra }),
    },
    token,
  );
}

skipIfNoPg("proxy/llm 结算(#330)", () => {
  beforeAll(async () => {
    await setupApiTests();
    await seedPlans(); // consumeQuota 要按 plan 找月度配额
    server = createServer((req, res) => {
      // 被动收一份请求体,供「预算是否转发」那条用例断言(不推迟响应,免得影响断连用例)
      let raw = "";
      req.on("data", (c) => {
        raw += c;
      });
      req.on("end", () => {
        try {
          lastUpstreamBody = JSON.parse(raw || "{}") as Record<string, unknown>;
        } catch {
          lastUpstreamBody = {};
        }
      });
      upstreamAbortedEarly = false;
      res.writeHead(upstreamStatus, { "content-type": "text/event-stream" });
      for (const f of frames) res.write(f);
      // res.end() 之后的 close 是正常收尾;没写完就 close 才是被放弃
      res.on("close", () => {
        if (!res.writableEnded) upstreamAbortedEarly = true;
      });
      if (!stallAfterFrames) res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    // 必须在 import route 之前设好:route 模块在加载时读这两个常量
    process.env.DEEPSEEK_API_BASE = `http://127.0.0.1:${port}`;
    process.env.DEEPSEEK_API_KEY = "test-key";
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
    upstreamStatus = 200;
  });

  it("上游正常结束 → 落实测值(estimated=false)", async () => {
    frames = [sseFrame("你好"), sseFrame("世界"), USAGE_FRAME, "data: [DONE]\n\n"];
    stallAfterFrames = false;
    const { token, userId } = await seedUser();
    const { POST } = await import("../proxy/llm/route");
    const key = "dedupe-normal";

    const res = await POST(proxyRequest(token, key, [{ role: "user", content: "写点东西" }]));
    expect(res.status).toBe(200);
    await res.text(); // 读完 → 触发 done 分支的结算

    const row = await waitForUsageRow(res.headers.get("x-request-id")!);
    expect(row).toMatchObject({ prompt_tokens: 40, completion_tokens: 60, total_tokens: 100, estimated: false });
    expect((await withTenant(userId, db => db.select().from(tenantQuotas)))[0].usedValue).toBe(100);
    expect(upstreamAbortedEarly).toBe(false); // 正常读完,上游是我们自己 res.end() 的
  });

  it.each(['deepseek-flash','deepseek-v4-flash','deepseek-v4-pro'])('新旧客户端 %s 都转发 Flash，按 Flash 计量',async model=>{
    const {token,userId}=await seedUser();const {POST}=await import('../proxy/llm/route');
    const response=await POST(proxyRequest(token,'model-routing',[{role:'user',content:'模型验证'}],undefined,{model}));
    expect(response.status).toBe(200);await response.text();
    await waitForUsageRow(response.headers.get('x-request-id')!);
    expect(lastUpstreamBody.model).toBe('deepseek-flash');
    const quotas=await withTenant(userId,db=>db.select().from(tenantQuotas));
    expect(quotas.find(q=>q.quotaKind==='llm_flash')?.usedValue).toBe(100);
    expect(quotas.find(q=>q.quotaKind==='llm_pro')?.usedValue??0).toBe(0);
  });
  it("max_tokens 会转发给上游;超大值被夹到 8192", async () => {
    // 起因(2026-09-23):这条代理原先**不转发** max_tokens,于是客户端调 prompt 生成时
    // 改预算完全无效 —— 「模型只思考不吐正文」被截断时,客户端以为改了、其实用的是上游默认值。
    frames = [sseFrame("ok"), USAGE_FRAME, "data: [DONE]\n\n"];
    stallAfterFrames = false;
    const { token } = await seedUser();
    const { POST } = await import("../proxy/llm/route");

    // 每次请求前清空 —— 否则第二次的 wait 会立刻返回上一次的 body,断言看着过、其实没验
    lastUpstreamBody = {};
    await (await POST(proxyRequest(token, "d-pass", [{ role: "user", content: "x" }], undefined, { max_tokens: 6000 }))).text();
    await waitForUpstreamBody();
    expect(lastUpstreamBody.max_tokens).toBe(6000);

    lastUpstreamBody = {};
    await (await POST(proxyRequest(token, "d-clamp", [{ role: "user", content: "x" }], undefined, { max_tokens: 999999 }))).text();
    await waitForUpstreamBody();
    expect(lastUpstreamBody.max_tokens).toBe(8192); // 成本开关不能交给客户端

    lastUpstreamBody = {};
    await (await POST(proxyRequest(token, "d-none", [{ role: "user", content: "x" }]))).text();
    await waitForUpstreamBody();
    expect(lastUpstreamBody.max_tokens).toBe(8192); // 缺省也有输出成本上限
  });

  it("客户端断连(响应流被 cancel)→ 补一行 estimated=true,并放弃上游", async () => {
    frames = [sseFrame("开头这几个字")];
    stallAfterFrames = true; // 上游发完这段就吊着,模拟「客户端先走、上游还在生成」
    const messages = [{ role: "user", content: "x".repeat(400) }];
    const { token } = await seedUser();
    const { POST } = await import("../proxy/llm/route");
    const key = "dedupe-cancel";

    const res = await POST(proxyRequest(token, key, messages));
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    await reader.read(); // 读到第一段,确认流已经通了
    await reader.cancel(); // 客户端断连

    const row = await waitForUsageRow(res.headers.get("x-request-id")!);
    expect(row.estimated).toBe(true);
    expect(row.prompt_tokens).toBe(Buffer.byteLength(JSON.stringify({ messages })) + messages.length * 32 + 32); // 与预扣同口径
    expect(row.completion_tokens).toBe(8192); // 按已回传内容估
    await waitForUpstreamAbort(); // abort 跨事件循环传播,不能假定它先于结算完成
    expect(upstreamAbortedEarly).toBe(true); // 关键:上游被放弃,不是继续空跑
  });

  it("客户端断连(req.signal abort)→ 同样结算,且不重复入账", async () => {
    frames = [sseFrame("第一段")];
    stallAfterFrames = true;
    const messages = [{ role: "user", content: "y".repeat(200) }];
    const { token } = await seedUser();
    const { POST } = await import("../proxy/llm/route");
    const key = "dedupe-abort";

    const controller = new AbortController();
    const res = await POST(proxyRequest(token, key, messages, controller.signal));
    const reader = res.body!.getReader();
    await reader.read();
    controller.abort(); // 请求级断连信号

    const row = await waitForUsageRow(res.headers.get("x-request-id")!);
    expect(row.estimated).toBe(true);
    expect(row.prompt_tokens).toBe(Buffer.byteLength(JSON.stringify({ messages })) + messages.length * 32 + 32);

    // 幂等:两条触发路径都接了,不能落两行
    const { rows } = await pg().query("SELECT count(*)::int AS n FROM usage_records WHERE request_id = $1", [res.headers.get("x-request-id")]);
    expect(rows[0].n).toBe(1);
  });
  it("上游失败释放预算，重复客户端去重键不能隐藏第二次调用用量", async () => {
    frames = []; stallAfterFrames = false; upstreamStatus = 500;
    const { token, userId } = await seedUser();
    const { POST } = await import("../proxy/llm/route");
    expect((await POST(proxyRequest(token, "same", [{ role: "user", content: "x" }]))).status).toBe(502);
    const quota = () => withTenant(userId, db => db.select().from(tenantQuotas));
    expect((await quota())[0].usedValue).toBe(0);
    upstreamStatus = 200; frames = [USAGE_FRAME, "data: [DONE]\n\n"];
    for (let i = 0; i < 2; i++) {
      const res = await POST(proxyRequest(token, "same", [{ role: "user", content: "x" }]));
      expect(res.status).toBe(200); await res.text();
    }
    expect((await quota())[0].usedValue).toBe(200);
    expect((await pg().query("SELECT count(*)::int AS n FROM usage_records WHERE user_id=$1", [userId])).rows[0].n).toBe(2);
  });
  it("拒绝超大或无效消息体，不调用上游", async () => {
    const { token } = await seedUser(); const { POST } = await import("../proxy/llm/route");
    expect((await POST(proxyRequest(token, "large", [{ role: "user", content: "x".repeat(300_000) }]))).status).toBe(413);
    expect((await POST(proxyRequest(token, "invalid", [{ role: "user", content: 123 as any }]))).status).toBe(400);
  });

});
