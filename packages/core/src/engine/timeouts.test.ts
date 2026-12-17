import { describe, expect, it } from "vitest";
import {
  CONVERSATION_TIMEOUT_MS,
  TOOL_HEARTBEAT_MS,
  TOOL_IDLE_TIMEOUT_MS,
  TURN_BUDGET_MS,
} from "./timeouts";

/**
 * 超时常量之间的不变量(评审 #175)
 *
 * 这几个数字是互相牵制的,单看每个都合理、凑一起会互相打架 —— 原版就踩了:
 * 单个工具的空闲窗口 180s、整轮硬上限也是 180s,一个慢工具就吃掉整轮预算,
 * 「35s~180s 静默 × 最多 6 轮」照样超时,语义问题只是从 60s 挪到了 180s。
 * 下面每条都是那类"改一个数就悄悄失效"的关系,锁住它们。
 */
describe("超时常量不变量", () => {
  it("工具窗口不短于 LLM 窗口 —— 抓页 / 结构化生成天然比一次往返慢", () => {
    expect(TOOL_IDLE_TIMEOUT_MS).toBeGreaterThanOrEqual(CONVERSATION_TIMEOUT_MS);
  });

  it("整轮硬上限必须明显大于单个工具窗口(这条正是原版踩的坑)", () => {
    // 两者相等时,一个跑满窗口的工具就会先撞上整轮上限,
    // 工具窗口等于白设 —— 至少要能容下若干个动作。
    expect(TURN_BUDGET_MS).toBeGreaterThan(TOOL_IDLE_TIMEOUT_MS * 2);
  });

  it("整轮硬上限要能容下一次「LLM + 慢工具」的完整往返,且留有余量", () => {
    expect(TURN_BUDGET_MS).toBeGreaterThan(CONVERSATION_TIMEOUT_MS + TOOL_IDLE_TIMEOUT_MS);
  });

  it("心跳间隔要远小于渲染层看门狗窗口,否则续命赶不上超时", () => {
    // 渲染层 Workbench 的流超时窗口与 CONVERSATION_TIMEOUT_MS 同值;
    // 心跳至少要在一个窗口里发好几次,丢一两次也不会误杀。
    expect(TOOL_HEARTBEAT_MS * 3).toBeLessThan(CONVERSATION_TIMEOUT_MS);
  });

  it("都是正数毫秒", () => {
    for (const v of [CONVERSATION_TIMEOUT_MS, TOOL_IDLE_TIMEOUT_MS, TURN_BUDGET_MS, TOOL_HEARTBEAT_MS]) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThan(0);
    }
  });
});
