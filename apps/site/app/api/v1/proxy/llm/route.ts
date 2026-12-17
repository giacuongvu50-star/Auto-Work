import { llmRequestDeadline, llmOutputBudget } from '@/lib/ai/llmDeadline';
import {resolveAIService} from '@/lib/ai/serviceConfig';
import { TEXT_MODEL, readLLMUsage, type LLMUsage } from "@gravity/core";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api/requireAuth";
import { consumeQuota, QuotaExceededError, recordUsage, settleQuota, type ConsumeQuotaResult } from "@/lib/billing/quota";
import { sharedRateLimitGate } from "@/lib/api/sharedRateLimit";
import { opsLog } from "@/lib/opsLog";
import { recordOpsEvent } from "@/lib/opsEvents";
import { estimatePromptTokens } from "@/lib/billing/tokenEstimate";
import { genId } from "@gravity/core";
import { validProxyMessages, validProxyTools, type ProxyMessage } from "@/lib/api/proxyMessages";

export const runtime = "nodejs";

/** Authenticated, bounded LLM proxy. Reserve input/output budget atomically,
 * settle actual upstream usage, retain conservative budget when usage is missing.
 * Every real invocation receives a server-generated accounting key. */

const ALLOWED_MODELS = [TEXT_MODEL, "deepseek-v4-flash", "deepseek-v4-pro"] as const;
type AllowedModel = (typeof ALLOWED_MODELS)[number];

interface ProxyRequestBody {
  model: string;
  messages: ProxyMessage[];
  tools?: unknown[];
  stream?: boolean;
  temperature?: number;
  request_dedupe_key: string;
  profile_id?: string;
  /** Optional output budget; public requests are capped at 8192. */
  max_tokens?: number;
  thinking?: { type: "enabled" | "disabled" };
  reasoning_effort?: "low" | "high";
}

export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const user = auth.user;
  const denied = await sharedRateLimitGate(`proxy:${user.id}`, 20, 60_000);
  if (denied) return denied;

  // 1) parse + validate
  let body: ProxyRequestBody;
  try {
    const reader = req.body?.getReader();
    if (!reader) throw new Error("empty");
    let size = 0;
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 256 * 1024) { await reader.cancel(); return NextResponse.json({ error: "请求过大" }, { status: 413 }); }
      chunks.push(value);
    }
    body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as ProxyRequestBody;
    if (!body || typeof body !== "object") throw new Error("invalid body");
  } catch {
    return NextResponse.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  if (!body.model || !ALLOWED_MODELS.includes(body.model as AllowedModel)) {
    return NextResponse.json(
      { error: `model 必须在白名单内:${ALLOWED_MODELS.join(", ")}` },
      { status: 400, headers: { "X-Error-Code": "invalid_request" } },
    );
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return NextResponse.json(
      { error: "messages 必须为非空数组" },
      { status: 400, headers: { "X-Error-Code": "invalid_request" } },
    );
  }
  if (!validProxyMessages(body.messages)) {
    return NextResponse.json({ error: "无效 messages" }, { status: 400 });
  }
  if (!validProxyTools(body.tools)) {
    return NextResponse.json({ error: "无效 tools" }, { status: 400 });
  }
  if ((body.thinking !== undefined && (!body.thinking || typeof body.thinking !== "object" || Array.isArray(body.thinking) ||
      !["enabled", "disabled"].includes(body.thinking.type))) ||
      (body.reasoning_effort !== undefined && !["low", "high"].includes(body.reasoning_effort))) {
    return NextResponse.json({ error: "无效推理设置" }, { status: 400 });
  }
  if (typeof body.request_dedupe_key !== "string" || !body.request_dedupe_key || body.request_dedupe_key.length > 200) {
    return NextResponse.json(
      { error: "request_dedupe_key 必填(用于幂等)" },
      { status: 400, headers: { "X-Error-Code": "invalid_request" } },
    );
  }
  const config = await resolveAIService('deepseek').catch(()=>null);
  if (!config) return NextResponse.json({error:'文字服务暂不可用，请稍后重试。'},{status:503,headers:{'X-Error-Code':'upstream_error'}});

  // 接受旧客户端模型名，但统一转发新模型，按实际 Flash 用量记账。
  const model = TEXT_MODEL;
  const quotaKind = "llm_flash" as const;
  // Include tool schemas, call arguments and results in the reservation too.
  const prompt = JSON.stringify({ messages: body.messages, tools: body.tools });
  const estimatedTokens = estimatePromptTokens([{ content: prompt }]);
  // UTF-8 字节和消息开销保守预留提示词；同时预留硬输出预算，按 usage 结算。
  const promptTokensEst = Math.max(estimatedTokens, Buffer.byteLength(prompt, "utf8") + body.messages.length * 32 + 32);
  const completionTokensEst = llmOutputBudget(req,body.max_tokens);
  const tenantId = user.id; // 简化为 1 user = 1 tenant(后续接 tenant 概念再切)

  // 2) 配额预扣(失败 → 402)
  let reservation: ConsumeQuotaResult;
  try {
    reservation = await consumeQuota({
      userId: user.id,
      tenantId,
      profileId: body.profile_id,
      quotaKind,
      model,
      requestDedupeKey: body.request_dedupe_key,
      estimatedTokens,
      promptTokens: promptTokensEst,
      completionTokens: completionTokensEst,
    });
  } catch (err) {
    if (err instanceof QuotaExceededError) {
      return NextResponse.json(
        {
          error: "配额耗尽",
          quotaKind: err.quotaKind,
          usedValue: err.usedValue,
          limitValue: err.limitValue,
        },
        { status: 402, headers: { "X-Error-Code": "quota_exceeded" } },
      );
    }
    console.error("[gravity] 配额预扣失败:", err);
    return NextResponse.json(
      { error: "配额系统异常" },
      { status: 500, headers: { "X-Error-Code": "internal" } },
    );
  }

  const releaseReservation = () => settleQuota({ tenantId, quotaKind, reservationId: reservation.reservationId, periodStart: reservation.periodStart, actualTokens: 0 });
  // 3) fetch DeepSeek(SSE 流式)
  // 客户端断连时要能主动放弃上游(#330):没有这个 controller,断开后上游会一路生成到底
  const upstreamController = new AbortController();
  const abortUpstream = () => upstreamController.abort();
  req.signal.addEventListener("abort", abortUpstream, { once: true });
  if (req.signal.aborted) upstreamController.abort();
  const timeout = setTimeout(abortUpstream, llmRequestDeadline(req));
  const cleanupUpstream = () => { clearTimeout(timeout); req.signal.removeEventListener("abort", abortUpstream); };
  let upstream: Response;
  try {
    upstream = await fetch(`${config.baseUrl}/v1/chat/completions`, {
      method: "POST",
      redirect: "error",
      signal: upstreamController.signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.key}`,
      },
      body: JSON.stringify({
        model,
        messages: body.messages,
        ...(body.tools !== undefined ? { tools: body.tools } : {}),
        stream: true,
        stream_options: { include_usage: true },
        // Old clients get bounded low effort too; never silently inherit high.
        thinking: body.thinking ?? { type: "enabled" },
        ...(body.thinking?.type === "disabled" ? {} : { reasoning_effort: body.reasoning_effort ?? "low" }),
        temperature: body.temperature,
        // 客户端给了才转发(夹过区间)—— 不传就交付上游默认值,别替它做决定
        max_tokens: completionTokensEst,
      }),
    });
  } catch (err) {
    cleanupUpstream();
    await releaseReservation();
    console.error("[gravity] DeepSeek 网络错误:", err);
    return NextResponse.json(
      { error: "上游网络错误" },
      { status: 502, headers: { "X-Error-Code": "upstream_error" } },
    );
  }
  if (!upstream.ok || !upstream.body) {
    cleanupUpstream();
    await releaseReservation();
    await upstream.body?.cancel();
    console.error(`[gravity] DeepSeek ${upstream.status}`);
    return NextResponse.json(
      { error: `上游错误 ${upstream.status}` },
      { status: 502, headers: { "X-Error-Code": "upstream_error" } },
    );
  }

  // 4) SSE proxy + 末帧 usage 提取 + 结算(正常完成 / 客户端断连共用)
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  let actualPromptTokens = 0;
  let actualCompletionTokens = 0;
  let actualTotalTokens = 0;
  let usageSeen = false;
  let detailedUsage: LLMUsage | undefined;

  const requestId = genId("req");

  /** Settle once on completion, cancellation or stream errors. Missing usage keeps
   * the reservation and is explicitly marked estimated for reconciliation. */
  let settled = false;
  const settleUsage = async (reason: "done" | "cancelled"): Promise<void> => {
    if (settled) return;
    settled = true;
    cleanupUpstream();
    req.signal.removeEventListener("abort", abandonUpstream);
    console.info("[gravity:llm-usage]", JSON.stringify({ requestId, model, reason,
      effort: body.thinking?.type === "disabled" ? "off" : body.reasoning_effort ?? "low",
      usage: detailedUsage ?? null }));
    const usage =
      usageSeen && actualTotalTokens > 0
        ? { promptTokens: actualPromptTokens, completionTokens: actualCompletionTokens, estimated: false }
        : { promptTokens: promptTokensEst, completionTokens: completionTokensEst, estimated: true };
    if (usage.promptTokens + usage.completionTokens <= 0) return;
    try {
      await settleQuota({ tenantId, quotaKind, reservationId: reservation.reservationId, periodStart: reservation.periodStart,
        actualTokens: usage.promptTokens + usage.completionTokens });
      await recordUsage({
        userId: user.id,
        tenantId,
        profileId: body.profile_id,
        quotaKind,
        model,
        requestDedupeKey: requestId,
        estimatedTokens: usage.promptTokens + usage.completionTokens,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        estimated: usage.estimated,
        requestId,
      });
      if (usage.estimated) {
        console.warn(
          `[gravity] proxy ${reason}:未拿到上游 usage 帧,按完整预留预算估算入账(prompt=${usage.promptTokens} completion=${usage.completionTokens})`,
        );
      }
    } catch (err) {
      // 内部记账失败,但**不能让请求失败** —— 用户已经付了钱,不该因为我们对账出错就拒服务。
      // 所以它只能落日志,那就必须落成**能被捞出来计数**的形式(见 lib/opsLog.ts 开头)。
      //
      // 这条是 2026-09-21 那个 bug 留下的教训:去重索引被建成部分索引 → `ON CONFLICT`
      // 永远失败 → `usage_records` 一行都没写进去过,而它在这里只是一条普通
      // console.error,没人翻 journald,于是潜伏了很久(issue #333)。
      //
      // 带 user / tenant / tokens 是因为这条日志的唯一用途就是**对账** ——
      // 不知道是谁的、丢了多少,就没法对。err 截断是为了别让整条堆栈把这一行
      // 毁成不可聚合的一大坨。
      const detail = err instanceof Error ? err.message : String(err);
      const fields = {
        user: user.id,
        tenant: tenantId,
        model,
        kind: quotaKind,
        tokens: `${usage.promptTokens}+${usage.completionTokens}`,
        estimated: usage.estimated,
        err: detail.slice(0, 300),
      };
      // 两个出口都写,事件名保持一致:
      // - opsLog → journald(被动,要有人去捞);
      // - recordOpsEvent → ops_events 聚合表,admin 控制台读(**不用登服务器就能看见**)。
      opsLog("recordUsage_failed", fields);
      // **await 而不是 void**:这条事件本身就是「别再让信号丢掉」的机制,
      // 而这条路径上刚刚才写过一次库(`recordUsage` 失败那一步),多一次往返可接受。
      // 它内部吞掉自己的错误(见 lib/opsEvents.ts 开头),不会把请求带崩。
      await recordOpsEvent("recordUsage_failed", fields);
    }
  };

  /**
   * 客户端断连 —— 放弃上游,别继续为空跑的生成付钱,然后补一次结算。
   *
   * 有两条触发路径,都接上(任一先到都行,`settleUsage` 幂等):
   * - `req.signal` abort:请求级的断连信号;
   * - 流的 `cancel()`:响应流被取消。
   * 只接 `cancel()` 的话,上游 fetch 不会因为客户端走了而中止(它还在读、还在烧 token)。
   */
  const abandonUpstream = (): void => {
    try {
      upstreamController.abort();
    } catch {
      // 已经 abort 过 / 不支持 abort 的环境:不影响结算
    }
    void reader.cancel().catch(() => {});
    void settleUsage("cancelled");
  };
  req.signal.addEventListener("abort", abandonUpstream, { once: true });

  const stream = new ReadableStream({
    cancel: abandonUpstream,
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          // 上游 close,落 recordUsage(幂等)
          await settleUsage("done");
          controller.close();
          return;
        }
        const chunk = decoder.decode(value, { stream: true });
        controller.enqueue(encoder.encode(chunk));
        buffer += chunk;

        // 解析 SSE 事件,找 usage 行(DeepSeek 末帧)
        for (;;) {
          const sepIdx = buffer.indexOf("\n\n");
          if (sepIdx < 0) break;
          const eventBlock = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);
          for (const line of eventBlock.split("\n")) {
            if (!line.startsWith("data: ")) continue;
            const data = line.slice(6);
            if (data === "[DONE]") continue;
            try {
              const json = JSON.parse(data);

              if (json.usage && typeof json.usage.total_tokens === "number") {
                detailedUsage = readLLMUsage(json.usage);
                actualPromptTokens = json.usage.prompt_tokens ?? 0;
                actualCompletionTokens = json.usage.completion_tokens ?? 0;
                actualTotalTokens = json.usage.total_tokens;
                usageSeen = true;
              }
            } catch {
              // 非 JSON 帧忽略
            }
          }
        }
      } catch (err) {
        console.error("[gravity] SSE proxy 流错误:", err);
        await settleUsage("cancelled");
        controller.error(err);
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "x-request-id": requestId,
      "x-usage-seen": usageSeen ? "true" : "false",
    },
  });
}
