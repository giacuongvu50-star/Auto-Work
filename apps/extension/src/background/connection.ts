/// <reference path="../chrome.d.ts" />
import { COLLECTION_VERSION } from "../../../../packages/core/src/collection/accounts/collection";

export const PAIRING_KEY = "gravityPairingV1";
export const RECONNECT_ALARM = "gravity-reconnect";
const validCode = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{48}$/.test(value);

/** 只记住经过宿主验证的连接凭据，不持久化任务或重放发布消息。 */
export class PersistentConnection {
  port: ExtensionPort | null = null;
  online = false;
  message = "未配对，请首次连接 Gravity";
  private code = "";
  private retryCount = 0;
  private storageQueue = Promise.resolve();
  private handshake?: ReturnType<typeof setTimeout>;
  private quickRetry?: ReturnType<typeof setTimeout>;
  readonly ready: Promise<void>;

  constructor(private receive: (raw: unknown, port: ExtensionPort) => void, private disconnected: () => void) {
    this.ready = this.load();
  }

  get remembered() { return !!this.code; }

  private async load() {
    try {
      // 默认 local 对内容脚本开放，必须先限制访问再读取或保存凭据。
      await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
      const stored = await chrome.storage.local.get(PAIRING_KEY);
      if (validCode(stored[PAIRING_KEY])) { this.code = stored[PAIRING_KEY]; this.message = "已记住配对，正在恢复连接…"; }
    } catch { this.message = "无法读取配对设置，请检查插件权限后重新加载"; }
  }

  private write(operation: () => Promise<void>) {
    const next = this.storageQueue.then(operation);
    this.storageQueue = next.catch((err) => {
      // dogfooding 期需要看见凭据保存失败的现场;原 catch 静默会让我们追不到根因
      console.warn("[pairing] storage operation failed:", err instanceof Error ? err.message : err);
    });
    return next;
  }

  private scheduleRetry() {
    clearTimeout(this.quickRetry);
    if (!this.code || this.port) return;
    const delay = Math.min(1000 * 2 ** Math.min(this.retryCount++, 5), 30_000);
    this.quickRetry = setTimeout(() => { void this.reconnect().catch(() => this.scheduleRetry()); }, delay);
  }

  async reconnect() {
    await this.ready;
    if (!this.code || this.port) return;
    // alarm 可能随浏览器重启丢失，每次后台启动都重新建立。
    await chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 1 }).catch(() => {});
    if (!this.code) { await chrome.alarms.clear(RECONNECT_ALARM); return; }
    if (!this.port) this.open(this.code);
  }

  async connect(code: string) {
    await this.ready;
    if (!validCode(code)) throw new Error("请填写 Gravity 显示的完整配对码");
    this.close();
    this.open(code);
  }

  async forget() {
    await this.ready;
    this.code = "";
    this.retryCount = 0;
    this.close();
    try { await this.write(() => chrome.storage.local.remove(PAIRING_KEY)); }
    catch {
      this.message = "配对设置清除失败，重启插件后仍可能自动连接，请检查插件权限后重试";
      throw new Error(this.message);
    } finally { await chrome.alarms.clear(RECONNECT_ALARM); }
    this.message = "已忘记配对，下次连接需重新输入";
  }

  private close() {
    clearTimeout(this.handshake);
    clearTimeout(this.quickRetry);
    const previous = this.port;
    this.port = null;
    this.online = false;
    if (previous) { previous.disconnect(); this.disconnected(); }
  }

  private open(code: string) {
    this.message = "正在连接 Gravity…";
    let current: ExtensionPort;
    try { current = chrome.runtime.connectNative("com.gravity.collector"); }
    catch { this.message = "等待 Gravity 启动，正在自动恢复连接；无需重新配对"; this.scheduleRetry(); return; }
    this.port = current;
    let rejected = false;
    this.handshake = setTimeout(() => {
      if (this.port === current && !this.online) {
        this.close();
        this.message = "Gravity 暂未就绪，正在自动恢复连接；请保持客户端运行";
        this.scheduleRetry();
      }
    }, 20_000);
    current.onDisconnect.addListener(() => {
      const error = chrome.runtime.lastError?.message;
      if (this.port !== current) return;
      clearTimeout(this.handshake);
      this.port = null;
      this.online = false;
      this.disconnected();
      this.message = this.code ? "正在自动恢复连接；请保持 Gravity 运行，无需重新输入配对码" : error ? "宿主连接失败，请检查安装与注册后连接" : "连接已断开，请连接 Gravity";
      if (rejected) this.message = "连接被拒绝，请核对配对码或关闭其他已连接插件";
      // 更新启动时间不确定；持续退避重连，alarm 负责后台挂起后的兜底。
      this.scheduleRetry();
    });
    current.onMessage.addListener(raw => {
      if (this.port !== current || !raw || typeof raw !== "object") return;
      const m = raw as { type?: string; protocolVersion?: string; capabilities?: string[] };
      if (m.type === "READY" && m.protocolVersion === COLLECTION_VERSION) {
        if (this.online) return;
        clearTimeout(this.handshake);
        this.online = true;
        this.retryCount = 0;
        clearTimeout(this.quickRetry);
        this.message = "已连接 Gravity";
        if (m.capabilities?.includes("persistent-pairing-v1")) {
          void this.write(async () => {
            if (this.port !== current || !this.online) return;
            await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
            await chrome.storage.local.set({ [PAIRING_KEY]: code });
            if (this.port !== current || !this.online) return;
            this.code = code;
            await chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 1 });
            if (this.port === current) this.message = "已连接 Gravity，已记住配对";
          }).catch(() => { if (this.port === current) this.message = "已连接，但未能保存自动连接设置，请检查插件权限"; });
        } else {
          this.message = "已连接，仅限本次运行：请更新 Gravity 并确认系统安全存储可用";
        }
        this.receive(raw, current);
      } else if (this.online) this.receive(raw, current);
      else if (m.type === "ERROR") { rejected = true; this.message = "连接被拒绝，请核对配对码或关闭其他已连接插件"; }
    });
    try { current.postMessage({ type: "HELLO", protocolVersion: COLLECTION_VERSION, pairCode: code }); }
    catch { this.close(); this.message = "宿主通信暂时中断，正在自动恢复连接"; this.scheduleRetry(); }
  }
}
