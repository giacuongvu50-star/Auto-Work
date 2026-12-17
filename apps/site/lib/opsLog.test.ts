import { afterEach, describe, expect, it, vi } from "vitest";
import { opsLog } from "./opsLog";

// 这组测试守的是**格式契约**本身。格式没了,「能不能提前发现静默失败」就没了 ——
// 而这件事恰恰是靠一条普通 console.error 潜伏了很久才被发现的(issue #333)。

afterEach(() => vi.restoreAllMocks());

/** 抓一条 opsLog 的输出 */
function capture(fn: () => void): string {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  fn();
  expect(spy).toHaveBeenCalledTimes(1);
  return String(spy.mock.calls[0][0]);
}

describe("opsLog", () => {
  it("固定前缀 + 事件名 + 字段", () => {
    const line = capture(() => opsLog("recordUsage_failed", { user: "u1", count: 3 }));
    expect(line).toBe("[gravity][ops] recordUsage_failed user=u1 count=3");
  });

  it("前缀可被 grep 计数(这是它存在的全部理由)", () => {
    // 部署手册 §8 写的就是 `grep -c '\[ops\] recordUsage_failed'`。
    // 前缀被改掉 = 那条命令失效,而且**不会有人立刻发现**。
    const line = capture(() => opsLog("recordUsage_failed", {}));
    expect(line).toMatch(/^\[gravity\]\[ops\] recordUsage_failed/);
  });

  it("字段是 key=value,不是句子 —— 拼进句子就没法聚合", () => {
    const line = capture(() =>
      opsLog("recordUsage_failed", { user: "u1", model: "deepseek-v4-flash", estimated: false }),
    );
    // 每个 field 都能被空格切开后按 = 取值,不含多余空格
    for (const part of line.split(" ").slice(2)) {
      expect(part, `「${part}」不是 key=value 形式`).toMatch(/^[a-z_]+=\S*$/);
    }
  });

  it("数值与布尔按原样输出(不 JSON 化、不加引号)", () => {
    const line = capture(() => opsLog("evt", { n: 0, ok: true, s: "x" }));
    expect(line).toBe("[gravity][ops] evt n=0 ok=true s=x");
  });

  it("没有字段时不留下尾随空格", () => {
    const line = capture(() => opsLog("evt", {}));
    expect(line).toBe("[gravity][ops] evt");
  });

  it("走 console.error 而不是 log(它是错误,该进 stderr)", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    opsLog("evt", { a: 1 });
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).not.toHaveBeenCalled();
  });
});
