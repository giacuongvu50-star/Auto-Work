import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LLMProvider, LLMRequest } from "@gravity/core";

/**
 * #329 验收:看门狗得是**空闲窗口**,不是「单次调用硬上限」。
 *
 * 改动前 `resetIdleTimer()` 只在 `provider.complete` **之前**调,流式增量不续命 ——
 * 一次正常的慢生成会在 60s 处被拦腰砍断,与它在不在持续吐字无关。这个文件把两条验收
 * 直接钉在**真实的 `sendMessage`** 上(不是抽出来的辅助函数):
 *
 *   1. 单次调用持续 > 60s、但每 1s 有增量 → **不被** abort;
 *   2. 静默超过 60s → **被** abort,且文案是命中的实际窗口(评审 #175 的老问题:
 *      文案写 60 秒、实际等了 180 秒)。
 *
 * 依赖面只 mock 到「不发网络 / 不碰 electron」为止(repo / events / provider / tools),
 * 计时逻辑本身跑的是生产代码。
 */

type CapturedEvent = { type: string; message?: string; text?: string };
const events: CapturedEvent[] = [];

let fakeProvider: LLMProvider;

vi.mock("../events", () => ({
  emitToRenderer: (_channel: string, event: unknown) => {
    events.push(event as CapturedEvent);
  },
}));
vi.mock("../llmProvider", () => ({ currentProvider: () => fakeProvider }));
vi.mock("../chat/memory/chatMemory", () => ({ chatMemoryContext: () => "test-context", checkChatMemory: async () => ({ messages: [], memory: { revision: 0, enabled: true, archives: [] } }) }));
vi.mock("./tools", () => ({ TOOL_DEFS: [], TOOL_LABELS: {}, executeTool: vi.fn() }));
vi.mock("./profileGuard", () => ({ hasRealProfile: () => false }));
vi.mock("../repo", () => ({
  ensureActiveSession: async () => "s1",
  getActiveProfile: async () => null,
  getActiveLine: async () => null,
  addChatMessage: async () => {},
  listMessages: async () => [],
  // 无档案分支:buildSystemContext 走最短路径,不依赖任何业务数据
  getWorkbenchSnapshot: async () => ({ line: null, profile: null, diagnosis: null, strategy: null, activePlan: null }),
}));

const { sendMessage } = await import("./service");

beforeEach(() => {
  events.length = 0;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const errors = () => events.filter((e) => e.type === "error");
const deltas = () => events.filter((e) => e.type === "delta");

describe("空闲看门狗(#329)", () => {
  it("单次调用持续 90s、每 1s 有增量 → 不被 abort,正常收尾", async () => {
    let aborted = false;
    fakeProvider = {
      name: "fake",
      async complete(req: LLMRequest) {
        req.signal?.addEventListener("abort", () => {
          aborted = true;
        });
        for (let i = 0; i < 90; i++) {
          await new Promise((r) => setTimeout(r, 1000));
          if (req.signal?.aborted) throw new DOMException("aborted", "AbortError");
          req.onDelta?.(`片段${i}`);
        }
        return { content: "全文完成", toolCalls: [], finishReason: "stop" };
      },
    };

    const done = sendMessage("写一篇长文");
    await vi.advanceTimersByTimeAsync(91_000);
    await done;

    expect(aborted).toBe(false); // 关键:60s 处没有把它砍掉
    expect(errors()).toEqual([]);
    expect(deltas()).toHaveLength(90);
    expect(events.some((e) => e.type === "done")).toBe(true);
  });

  it("流式期间静默超过 60s → abort,文案是命中的实际窗口", async () => {
    let aborted = false;
    fakeProvider = {
      name: "fake",
      complete: (req: LLMRequest) =>
        new Promise((_resolve, reject) => {
          req.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("aborted", "AbortError"));
          });
          // 只吐一段,然后彻底静默
          req.onDelta?.("开头");
        }),
    };

    const done = sendMessage("会卡住的问题");
    await vi.advanceTimersByTimeAsync(60_100);
    await done;

    expect(aborted).toBe(true);
    expect(errors()).toHaveLength(1);
    expect(errors()[0].message).toContain("生成超时(60 秒)"); // 与 idleWindowMs 一致,不是写死的数字
  });

  it("增量只是慢(每 30s 一段)也一路续命 —— 直到整轮硬上限才收手", async () => {
    let aborted = false;
    fakeProvider = {
      name: "fake",
      async complete(req: LLMRequest) {
        req.signal?.addEventListener("abort", () => {
          aborted = true;
        });
        for (let i = 0; i < 5; i++) {
          await new Promise((r) => setTimeout(r, 30_000)); // 5 × 30s = 150s,远超 60s
          if (req.signal?.aborted) throw new DOMException("aborted", "AbortError");
          req.onDelta?.(`慢片段${i}`);
        }
        return { content: "慢但活着", toolCalls: [], finishReason: "stop" };
      },
    };

    const done = sendMessage("慢一点没关系");
    await vi.advanceTimersByTimeAsync(151_000);
    await done;

    expect(aborted).toBe(false); // 改动前:60s 处就被砍了
    expect(deltas()).toHaveLength(5);
    expect(errors()).toEqual([]);
  });
});
