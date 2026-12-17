import { afterEach, expect, it, vi } from "vitest";
import { ensureCollectorOnline } from "./collectorWake";

afterEach(() => vi.useRealTimers());

it("插件已在线时不启动 Chrome", async () => {
  const openBrowser = vi.fn(async () => {});
  await ensureCollectorOnline({ isOnline: () => true, openBrowsers: [openBrowser] });
  expect(openBrowser).not.toHaveBeenCalled();
});

it("插件离线时在后台启动一次 Chrome 并等待连接", async () => {
  vi.useFakeTimers();
  let online = false;
  const openBrowser = vi.fn(async () => { setTimeout(() => { online = true; }, 500); });
  const pending = ensureCollectorOnline({ isOnline: () => online, openBrowsers: [openBrowser], timeoutMs: 2_000, intervalMs: 100 });
  await vi.runAllTimersAsync();
  await expect(pending).resolves.toBeUndefined();
  expect(openBrowser).toHaveBeenCalledOnce();
});

it("Chrome 未连接时继续尝试 Edge", async () => {
  vi.useFakeTimers();
  let online = false;
  const chrome = vi.fn(async () => {});
  const edge = vi.fn(async () => { setTimeout(() => { online = true; }, 100); });
  const pending = ensureCollectorOnline({ isOnline: () => online, openBrowsers: [chrome, edge], timeoutMs: 300, intervalMs: 100 });
  await vi.runAllTimersAsync();
  await expect(pending).resolves.toBeUndefined();
  expect(chrome).toHaveBeenCalledOnce();
  expect(edge).toHaveBeenCalledOnce();
});

it("后台启动后仍未连接时返回可操作提示", async () => {
  vi.useFakeTimers();
  const pending = ensureCollectorOnline({ isOnline: () => false, openBrowsers: [vi.fn(async () => {})], timeoutMs: 500, intervalMs: 100 });
  const assertion = expect(pending).rejects.toThrow("Chrome 或 Edge 已安装 Gravity 插件");
  await vi.runAllTimersAsync();
  await assertion;
});

it("某个候选**启动失败**时继续尝试下一个,不中断回退链", async () => {
  // 实测出来的问题:原先 `await openBrowser()` 直接冒泡,第一个候选启动失败
  // (权限 / 文件损坏 / macOS Gatekeeper)就整条链断掉,Edge 永远不会被尝试 ——
  // 与「回退」的意图正好相反。
  vi.useFakeTimers();
  let online = false;
  const chrome = vi.fn(async () => { throw new Error("spawn EACCES"); });
  const edge = vi.fn(async () => { setTimeout(() => { online = true; }, 100); });
  const pending = ensureCollectorOnline({ isOnline: () => online, openBrowsers: [chrome, edge], timeoutMs: 300, intervalMs: 100 });
  await vi.runAllTimersAsync();
  await expect(pending).resolves.toBeUndefined();
  expect(chrome).toHaveBeenCalledOnce();
  expect(edge).toHaveBeenCalledOnce();
});

it("所有候选都启动失败时,报错说「无法启动」而不是「已启动但未连接」", async () => {
  // 两种情况用户能做的处置完全不同:一个是去装插件 / 配对,一个是去修浏览器。
  vi.useFakeTimers();
  const chrome = vi.fn(async () => { throw new Error("spawn EACCES"); });
  const edge = vi.fn(async () => { throw new Error("spawn ENOENT"); });
  const pending = ensureCollectorOnline({ isOnline: () => false, openBrowsers: [chrome, edge], timeoutMs: 100, intervalMs: 50 });
  const assertion = expect(pending).rejects.toThrow("无法启动 Chrome 或 Edge");
  await vi.runAllTimersAsync();
  await assertion;
});
