import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { collectionBrowserWakers, wakeCollectionBrowser } from "./collectorBrowser";

it("后台唤醒浏览器时不携带网址或创建前台窗口", async () => {
  const process = new EventEmitter() as EventEmitter & { unref: () => void };
  process.unref = vi.fn();
  const launch = vi.fn(() => {
    queueMicrotask(() => process.emit("spawn"));
    return process;
  });
  await wakeCollectionBrowser({ resolvePath: () => "C:\\Chrome\\chrome.exe", launch: launch as never });
  expect(launch).toHaveBeenCalledWith("C:\\Chrome\\chrome.exe", ["--no-startup-window"], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  expect(process.unref).toHaveBeenCalledOnce();
});

it("为 Chrome 与 Edge 分别生成后台唤醒入口", async () => {
  const process = new EventEmitter() as EventEmitter & { unref: () => void };
  process.unref = vi.fn();
  const launch = vi.fn(() => {
    queueMicrotask(() => process.emit("spawn"));
    return process;
  });
  const wakers = collectionBrowserWakers({ resolvePaths: () => ["chrome", "edge"], launch: launch as never });
  expect(wakers).toHaveLength(2);
  await wakers[1]();
  expect(launch).toHaveBeenCalledWith("edge", ["--no-startup-window"], expect.any(Object));
});

it("Chrome 启动失败时把错误返回给读取入口", async () => {
  const process = new EventEmitter() as EventEmitter & { unref: () => void };
  process.unref = vi.fn();
  const launch = vi.fn(() => {
    queueMicrotask(() => process.emit("error", new Error("launch failed")));
    return process;
  });
  await expect(wakeCollectionBrowser({ resolvePath: () => "chrome", launch: launch as never })).rejects.toThrow("launch failed");
});
