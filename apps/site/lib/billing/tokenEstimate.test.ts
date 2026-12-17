import { describe, expect, it } from "vitest";
import { estimateInterruptedUsage, estimatePromptTokens, estimateTokensFromChars } from "./tokenEstimate";

/**
 * 估算口径单测(纯函数,本机可跑)。
 *
 * PG 集成测试在本机因缺 Docker 会 skip,所以「断连补记按什么口径算」这件事必须在这里
 * 钉住 —— 对账就是拿估算与预扣比,口径漂了会很隐蔽。
 */

describe("estimateTokensFromChars", () => {
  it("chars/4 向上取整", () => {
    expect(estimateTokensFromChars(4)).toBe(1);
    expect(estimateTokensFromChars(5)).toBe(2);
    expect(estimateTokensFromChars(400)).toBe(100);
  });

  it("0 / 负数 → 0(不凭空造 token)", () => {
    expect(estimateTokensFromChars(0)).toBe(0);
    expect(estimateTokensFromChars(-10)).toBe(0);
  });
});

describe("estimatePromptTokens", () => {
  it("多轮消息累加", () => {
    expect(estimatePromptTokens([{ content: "12345678" }, { content: "1234" }])).toBe(3);
  });

  it("空请求也算 1 —— consumeQuota 对 totalTokens<=0 直接抛错", () => {
    expect(estimatePromptTokens([])).toBe(1);
    expect(estimatePromptTokens([{ content: "" }])).toBe(1);
  });
});

describe("estimateInterruptedUsage(中途断连的结算口径)", () => {
  it("prompt 沿用预扣那份,completion 按已回传字符估算", () => {
    // 已回传 40 字符 → 10 token;prompt 用调用方传进来的预扣值,不再重算
    expect(estimateInterruptedUsage(123, 40)).toEqual({ promptTokens: 123, completionTokens: 10 });
  });

  it("一个字都没回传 → completion 为 0(而不是 1)", () => {
    expect(estimateInterruptedUsage(50, 0)).toEqual({ promptTokens: 50, completionTokens: 0 });
  });

  it("prompt 用调用方的值,不被重算 —— 补记必须与预扣对得上", () => {
    expect(estimateInterruptedUsage(1, 4).promptTokens).toBe(1);
    expect(estimateInterruptedUsage(999, 4).promptTokens).toBe(999);
  });
});
