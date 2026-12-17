import { afterEach, expect, it, vi } from "vitest";
import { refreshPublishedPage } from "./identityRecovery";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("外围资源仍在加载时接受新文档就绪信号，不读取刷新前的旧文档", async () => {
  vi.useFakeTimers();
  const sendMessage = vi.fn()
    .mockResolvedValueOnce({ documentId: "old", ready: true })
    .mockResolvedValueOnce({ documentId: "old", ready: true })
    .mockResolvedValueOnce({ documentId: "new", ready: true });
  const get = vi.fn(async () => ({ status: "loading" }));
  const reload = vi.fn(async () => {});
  vi.stubGlobal("chrome", { tabs: { sendMessage, get, reload } });
  const result = refreshPublishedPage(7);
  await vi.advanceTimersByTimeAsync(250);
  await result;
  expect(reload).toHaveBeenCalledWith(7, { bypassCache: true });
  expect(get).toHaveBeenCalledTimes(1);
  expect(sendMessage).toHaveBeenCalledTimes(3);
});
