// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { waitForDom } from "./domWait";

afterEach(() => { document.body.innerHTML = ""; vi.useRealTimers(); });

it("条件已经成立就立刻返回，不等下一次变更", async () => {
  document.body.innerHTML = `<button>发布</button>`;
  const found = await waitForDom(() => document.querySelector("button"), { timeoutMs: 1_000, what: "没等到按钮" });
  expect(found).toBeInstanceOf(HTMLButtonElement);
});

/**
 * 关键那条:**靠 DOM 变更唤醒,而不是靠定时器**。
 *
 * 用假定时器把「时钟」冻住(后台标签里定时器被节流就是这个效果),条件仍然必须在变更发生时
 * 立刻满足 —— 这正是它比 250ms 轮询强的地方。
 */
it("被隐藏的页面里也能等到 —— 定时器停了也照样唤醒", async () => {
  vi.useFakeTimers();
  const promise = waitForDom(() => document.querySelector("button"), { timeoutMs: 60_000, what: "没等到按钮" });
  // 时钟不动(节流),但页面发生了变化
  document.body.innerHTML = `<button>发布</button>`;
  await expect(promise).resolves.toBeInstanceOf(HTMLButtonElement);
});

it("超时按给定的那句话报错，不是一句没头没脑的 timeout", async () => {
  vi.useFakeTimers();
  const promise = waitForDom(() => document.querySelector("button"), { timeoutMs: 5_000, what: "知乎的「发布」按钮一直是灰的" });
  promise.catch(() => {});
  await vi.advanceTimersByTimeAsync(5_001);
  await expect(promise).rejects.toThrow("知乎的「发布」按钮一直是灰的");
});

it("条件本身抛错就立刻拒掉 —— 别让人等到超时才看到一句带偏方向的话", async () => {
  await expect(waitForDom(() => { throw new Error("选择器写错了"); }, { timeoutMs: 60_000, what: "超时" }))
    .rejects.toThrow("选择器写错了");
});
