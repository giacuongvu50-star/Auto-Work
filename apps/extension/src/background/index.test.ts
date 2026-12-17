import { afterEach, expect, it, vi } from "vitest";

afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });

it.each([false, true])("后台协商兼容新旧桌面账号能力（v2=%s），网页不能操作配对", async (v2) => {
  vi.useFakeTimers();
  const code = "d".repeat(48); const id = "a".repeat(32);
  let popupHandler: any; let nativeHandler: any; let alarmHandler: any;
  const postMessage = vi.fn();
  const connectNative = vi.fn(() => ({ postMessage, disconnect: vi.fn(),
    onMessage: { addListener: (fn: unknown) => { nativeHandler = fn; } },
    onDisconnect: { addListener: vi.fn() },
  }));
  vi.stubGlobal("chrome", {
    runtime: { id, getURL: (path: string) => `chrome-extension://${id}/${path}`, connectNative,
      onStartup: { addListener: vi.fn() },
      onMessage: { addListener: (fn: unknown) => { popupHandler = fn; } },
    },
    storage: { local: { setAccessLevel: vi.fn(async () => {}), get: vi.fn(async () => ({ gravityPairingV1: code })), set: vi.fn(async () => {}) } },
    alarms: { create: vi.fn(async () => {}), onAlarm: { addListener: (fn: unknown) => { alarmHandler = fn; } } },
    webRequest: { onCompleted: { addListener: vi.fn() } },
    tabs: { onRemoved: { addListener: vi.fn() } },
    cookies: { getAll: vi.fn(async () => [{ name: "z_c0", value: "session" }]) },
  });
  await import("./index");
  for (let i = 0; i < 20; i++) await Promise.resolve();
  expect(connectNative).toHaveBeenCalledTimes(1);
  nativeHandler({ type: "READY", protocolVersion: "1.0", capabilities: ["publish-v1", "account-v1", ...(v2 ? ["account-v2"] : []), "record-v1", "persistent-pairing-v1"] });
  expect(postMessage).toHaveBeenCalledWith({ type: "PUBLISH_CAPABILITIES", version: 1 });
  expect(postMessage).toHaveBeenCalledWith({ type: "ACCOUNT_CAPABILITIES", version: 1 });
  if (v2) expect(postMessage).toHaveBeenCalledWith({ type: "ACCOUNT_CAPABILITIES", version: 2 });
  else expect(postMessage).not.toHaveBeenCalledWith({ type: "ACCOUNT_CAPABILITIES", version: 2 });
  // (版本协商的规则见 pickPublishVersion —— 在本文件里测不了「协商两次」:
  //  connection.ts 的握手是幂等的,已在线时第二次 READY 会被直接忽略)
  const denied = vi.fn();
  popupHandler({ type: "FORGET" }, { id, url: "https://www.xiaohongshu.com/" }, denied);
  expect(denied).not.toHaveBeenCalled();
  const status = await new Promise<any>(resolve => popupHandler({ type: "STATUS" }, { id, url: `chrome-extension://${id}/popup.html` }, resolve));
  expect(status.online).toBe(true);
  expect(JSON.stringify(status)).not.toContain(code);
  nativeHandler({ type: "LOGIN_STATUS", requestId: "login-1", channel: "zhihu" });
  for (let i = 0; i < 20; i++) await Promise.resolve();
  expect(postMessage).toHaveBeenCalledWith({ type: "LOGIN_STATUS_RESULT", requestId: "login-1", channel: "zhihu", known: true, loggedIn: true });
  alarmHandler({ name: "gravity-reconnect" });
  for (let i = 0; i < 20; i++) await Promise.resolve();
  expect(connectNative).toHaveBeenCalledTimes(1);
});
