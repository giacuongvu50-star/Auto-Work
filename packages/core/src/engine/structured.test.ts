import { describe, expect, it, vi } from "vitest";
import type { LLMProvider, LLMRequest, LLMResponse } from "../providers/types";
import { completeStructured } from "./structured";

/**
 * `completeStructured` 的 signal 行为测试(评审 #154 真实 dogfooding)。
 *
 * 链路前提:`service.ts:sendMessage` 在 35s 时通过 controller.abort() 把同一份 signal
 * 透传到这里;这里一旦 abort,Provider.complete 必须抛 AbortError,且**不走** JSON
 * parse 失败的 3 次重试(否则 35s 兜底白白消耗 3 次仍失败)。
 */

function mkProvider(behavior: (req: LLMRequest) => Promise<LLMResponse>): LLMProvider {
  return {
    name: "deepseek",
    complete: vi.fn(behavior),
  };
}

function okJson(content: string): LLMResponse {
  return { content, toolCalls: [], finishReason: "stop" };
}

describe("completeStructured 的 signal / abort 行为", () => {
  it("signal 已 abort → provider.complete 不应被调,直接抛 AbortError(模拟 fetch 已 reject)", async () => {
    // 模拟真实 deepseek provider 行为:signal 已 abort 时,fetch 立即 reject AbortError,
    // 不会返回 okJson
    const provider = mkProvider(async (req) => {
      if (req.signal?.aborted) throw new DOMException("aborted", "AbortError");
      return okJson('{"a":1}');
    });
    const controller = new AbortController();
    controller.abort();

    await expect(
      completeStructured<{ a: number }>({
        provider,
        tier: "flash",
        system: "s",
        user: "u",
        mockFallback: { a: 0 },
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    // 预算层在付费调用之前检查取消。
    expect(provider.complete).not.toHaveBeenCalled();
  });

  it("signal 中途 abort → 当前 provider.complete 立即 reject AbortError,不走 JSON 重试", async () => {
    let callIdx = 0;
    const provider = mkProvider(async (req) => {
      callIdx++;
      // 第一次调用就等 signal abort,然后抛 AbortError(模拟 fetch 被 abort)
      return await new Promise<LLMResponse>((resolve, reject) => {
        const onAbort = () => {
          req.signal?.removeEventListener("abort", onAbort);
          reject(new DOMException("aborted", "AbortError"));
        };
        if (req.signal?.aborted) {
          reject(new DOMException("aborted", "AbortError"));
          return;
        }
        req.signal?.addEventListener("abort", onAbort);
      });
    });

    const controller = new AbortController();
    const pending = completeStructured<{ ok: boolean }>({
      provider,
      tier: "flash",
      system: "s",
      user: "u",
      mockFallback: { ok: false },
      signal: controller.signal,
    });

    // 让 provider.complete 真的进 await,再 abort
    await new Promise((r) => setTimeout(r, 10));
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    // 关键:只调了一次 provider.complete —— AbortError 不被 JSON 重试路径吃掉
    expect(callIdx).toBe(1);
  });

  it("mock provider 短路:完全不接 signal 也不调 provider.complete", async () => {
    const provider = mkProvider(async () => okJson('{"a":1}'));
    // 把 name 改成 mock 触发短路
    (provider as { name: string }).name = "mock";
    const controller = new AbortController();
    controller.abort();

    const res = await completeStructured<{ a: number }>({
      provider,
      tier: "flash",
      system: "s",
      user: "u",
      mockFallback: { a: 999 },
      signal: controller.signal,
    });
    expect(res).toEqual({ a: 999 });
    expect(provider.complete).not.toHaveBeenCalled();
  });

  it("JSON parse 失败重试:不传 signal 时仍走 3 次重试逻辑(回归基线)", async () => {
    let n = 0;
    const provider = mkProvider(async () => {
      n++;
      // 前两次返回无法解析的内容,第三次返合法 JSON
      return okJson(n < 3 ? "not json {" : '{"ok":true}');
    });
    const res = await completeStructured<{ ok: boolean }>({
      provider,
      tier: "flash",
      system: "s",
      user: "u",
      mockFallback: { ok: false },
    });
    expect(res).toEqual({ ok: true });
    expect(n).toBe(3);
  });

  it("signal 透传给 provider.complete 的 req.signal 字段", async () => {
    let captured: AbortSignal | undefined;
    const provider = mkProvider(async (req) => {
      captured = req.signal;
      return okJson('{"a":1}');
    });
    const controller = new AbortController();
    await completeStructured<{ a: number }>({
      provider,
      tier: "flash",
      system: "s",
      user: "u",
      mockFallback: { a: 0 },
      signal: controller.signal,
    });
    expect(captured).toBe(controller.signal);
  });
});

it("retry only replays one bounded failed draft and disables thinking on truncation", async () => {
  const seen: LLMRequest[] = [];
  const provider = mkProvider(async req => {
    seen.push(structuredClone({ ...req, signal: undefined }));
    return seen.length < 3 ? { ...okJson("x".repeat(12000)), finishReason: "length" } : okJson('{"ok":true}');
  });
  await completeStructured({ provider, tier: "pro", system: "s", user: "保留原始事实", mockFallback: {} });
  expect(seen.map(r => r.reasoningEffort)).toEqual(["high", "off", "off"]);
  expect(seen.map(r => r.messages.length)).toEqual([2, 4, 4]);
  expect(seen[2].messages[1].content).toBe("保留原始事实");
  expect(seen[2].messages[2].content.length).toBeLessThan(1700);
});
it("malformed non-thinking output retries at low effort without upgrading to high", async () => {
  const efforts: unknown[] = [];
  const provider = mkProvider(async req => { efforts.push(req.reasoningEffort); return okJson(efforts.length === 1 ? "bad json" : '{"ok":true}'); });
  await completeStructured({ provider, tier: "flash", reasoningEffort: "off", system: "s", user: "u", mockFallback: {} });
  expect(efforts).toEqual(["off", "low"]);
});
