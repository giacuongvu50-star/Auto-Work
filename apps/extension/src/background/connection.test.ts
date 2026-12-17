import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAIRING_KEY, PersistentConnection, RECONNECT_ALARM } from "./connection";

const code = "a".repeat(48);
const ready = { type: "READY", protocolVersion: "1.0", capabilities: ["persistent-pairing-v1"] };
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function setup(saved?: string) {
  const data: Record<string, unknown> = saved ? { [PAIRING_KEY]: saved } : {};
  const ports: ReturnType<typeof makePort>[] = [];
  function makePort() {
    let message: (raw: unknown) => void = () => {};
    let disconnect: () => void = () => {};
    return {
      postMessage: vi.fn(), disconnect: vi.fn(() => disconnect()),
      onMessage: { addListener: (fn: typeof message) => { message = fn; } },
      onDisconnect: { addListener: (fn: typeof disconnect) => { disconnect = fn; } },
      emit: (raw: unknown) => message(raw), drop: () => disconnect(),
    };
  }
  const api = {
    runtime: { connectNative: vi.fn(() => { const port = makePort(); ports.push(port); return port; }) },
    storage: { local: {
      get: vi.fn(async () => ({ ...data })),
      set: vi.fn(async (v: Record<string, unknown>) => { Object.assign(data, v); }),
      remove: vi.fn(async (key: string) => { delete data[key]; }),
      setAccessLevel: vi.fn(async () => {}),
    } },
    alarms: { create: vi.fn(async () => {}), clear: vi.fn(async () => true) },
  };
  vi.stubGlobal("chrome", api);
  const receive = vi.fn(); const disconnected = vi.fn();
  const connection = new PersistentConnection(receive, disconnected);
  return { connection, api, ports, data, receive, disconnected };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("首次配对后自动连接", () => {
  it("只在宿主确认后保存凭据，限制内容脚本访问", async () => {
    const s = setup(); await s.connection.connect(code);
    expect(s.api.storage.local.set).not.toHaveBeenCalled();
    s.ports[0].emit(ready); await flush();
    expect(s.data[PAIRING_KEY]).toBe(code);
    expect(s.api.storage.local.setAccessLevel).toHaveBeenCalledWith({ accessLevel: "TRUSTED_CONTEXTS" });
    expect(s.connection.message).toContain("已记住配对");
  });

  it("后台重启读取凭据自动握手，同时触发也只建立一个连接", async () => {
    const s = setup(code);
    await Promise.all([s.connection.reconnect(), s.connection.reconnect()]);
    expect(s.ports).toHaveLength(1);
    expect(s.ports[0].postMessage).toHaveBeenCalledWith({ type: "HELLO", protocolVersion: "1.0", pairCode: code });
    expect(s.api.alarms.create).toHaveBeenCalledWith(RECONNECT_ALARM, { periodInMinutes: 1 });
  });

  it("客户端未启动时保留凭据，下一次 alarm 可恢复，不重放发布命令", async () => {
    const s = setup(code); await s.connection.reconnect(); s.ports[0].drop();
    expect(s.connection.remembered).toBe(true);
    await s.connection.reconnect(); s.ports[1].emit(ready); await flush();
    expect(s.connection.online).toBe(true);
    expect(s.receive).toHaveBeenCalledTimes(1);
    expect(s.ports[1].postMessage.mock.calls).toEqual([[{ type: "HELLO", protocolVersion: "1.0", pairCode: code }]]);
  });

  it("客户端更新时持续退避重连，连接成功后停止重试", async () => {
    const s = setup(code); await s.connection.reconnect(); s.ports[0].emit(ready); await flush();
    s.ports[0].drop(); await vi.advanceTimersByTimeAsync(1000);
    expect(s.ports).toHaveLength(2);
    s.ports[1].drop(); await vi.advanceTimersByTimeAsync(1999);
    expect(s.ports).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1); expect(s.ports).toHaveLength(3);
    s.ports[2].emit(ready); await flush();
    await vi.advanceTimersByTimeAsync(60_000); expect(s.ports).toHaveLength(3);
    expect(s.connection.online).toBe(true);
  });

  it("错误码、未认证消息及错误协议不会被保存或执行", async () => {
    const s = setup(code); await s.connection.connect("b".repeat(48));
    s.ports[0].emit({ type: "PUBLISH_START" });
    s.ports[0].emit({ ...ready, protocolVersion: "wrong" });
    s.ports[0].emit({ type: "ERROR" }); s.ports[0].drop(); await flush();
    expect(s.data[PAIRING_KEY]).toBe(code);
    expect(s.receive).not.toHaveBeenCalled();
    expect(s.connection.message).toContain("连接被拒绝");
  });

  it("旧桌面端的临时凭据不保存，并提示升级", async () => {
    const s = setup(); await s.connection.connect(code);
    s.ports[0].emit({ ...ready, capabilities: [] }); await flush();
    expect(s.connection.online).toBe(true);
    expect(s.connection.remembered).toBe(false);
    expect(s.api.storage.local.set).not.toHaveBeenCalled();
    expect(s.connection.message).toContain("仅限本次运行");
  });

  it("忘记配对清除凭据、断开且不再自动连接", async () => {
    const s = setup(code); await s.connection.reconnect(); s.ports[0].emit(ready); await flush();
    await s.connection.forget(); await s.connection.reconnect();
    expect(s.data[PAIRING_KEY]).toBeUndefined();
    expect(s.connection.online).toBe(false);
    expect(s.api.alarms.clear).toHaveBeenCalledWith(RECONNECT_ALARM);
    expect(s.ports).toHaveLength(1);
  });

  it("保存进行中点击忘记，不会被迟到的保存恢复凭据", async () => {
    const s = setup(); let finish!: () => void;
    s.api.storage.local.set.mockImplementationOnce(async v => {
      await new Promise<void>(resolve => { finish = resolve; }); Object.assign(s.data, v);
    });
    await s.connection.connect(code); s.ports[0].emit(ready); await flush();
    const forgotten = s.connection.forget(); await flush(); finish(); await forgotten;
    expect(s.data[PAIRING_KEY]).toBeUndefined();
    expect(s.connection.remembered).toBe(false);
  });

  it("忘记时存储删除失败会明确报错，同时停止当前重连", async () => {
    const s = setup(code); await s.connection.reconnect();
    s.api.storage.local.remove.mockRejectedValueOnce(new Error("denied"));
    await expect(s.connection.forget()).rejects.toThrow("配对设置清除失败");
    expect(s.connection.online).toBe(false);
    expect(s.api.alarms.clear).toHaveBeenCalledWith(RECONNECT_ALARM);
    expect(s.connection.message).toContain("重启插件后仍可能自动连接");
  });

  it("握手超时释放连接，定时器可继续尝试", async () => {
    const s = setup(code); await s.connection.reconnect();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(s.connection.port).toBeNull();
    await s.connection.reconnect(); expect(s.ports).toHaveLength(2);
  });

  it("无法限制存储访问时不写凭据，不谎报已记住", async () => {
    const s = setup(); s.api.storage.local.setAccessLevel.mockRejectedValue(new Error("denied"));
    await s.connection.connect(code); s.ports[0].emit(ready); await flush();
    expect(s.api.storage.local.set).not.toHaveBeenCalled();
    expect(s.connection.message).toContain("未能保存");
  });
});
