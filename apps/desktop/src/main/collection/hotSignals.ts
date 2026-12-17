import { randomUUID } from "node:crypto";
import {
  HOT_SIGNAL_VERSION,
  validateHotSignalResult,
  type HotSignalPlatform,
  type HotSignalResult,
  type HotSignalTask,
} from "@gravity/core";

/**
 * 登录态热点读取收集器。
 *
 * 与 AccountCollector 同一套模式：桌面下发只读任务，插件返回结构化快照；
 * 插件不声明 hot-signal-v1 时 capable=false，调用方据此回退公开榜。
 *
 * 这里不做业务分析，只负责协议、超时、取消和字段校验；
 * 「这个热点适不适合你」由 core 的分析层决定。
 */
export class HotSignalCollector {
  private send: ((message: unknown) => void) | null = null;
  private capable = false;
  private searchCapable = false;
  private generation = 0;
  private pending: {
    task: HotSignalTask;
    resolve(value: HotSignalResult): void;
    reject(error: Error): void;
    timer: ReturnType<typeof setTimeout>;
    extend(): void;
  } | null = null;
  private message = "";

  status() {
    return { hotSignalSupported: this.capable, hotSignalSearchSupported: this.searchCapable, hotSignalMessage: this.message };
  }

  connect(send: (message: unknown) => void) {
    this.pending?.reject(new Error("插件连接已更新，请重新读取热点"));
    this.pending = null;
    this.send = send;
    this.capable = false;
    this.searchCapable = false;
    this.generation++;
  }

  disconnect() {
    this.send = null;
    this.capable = false;
    this.searchCapable = false;
    this.generation++;
    this.pending?.reject(new Error("插件已断开，请重新连接浏览器插件"));
    this.pending = null;
  }

  receive(raw: unknown) {
    const m = raw as { type?: string; version?: number; requestId?: string; result?: unknown; error?: string; state?: string; message?: string };
    if (m?.type === "HOT_SIGNAL_CAPABILITIES" && m.version === 1 && this.send) this.capable = true;
    if (m?.type === "HOT_SIGNAL_SEARCH_CAPABILITIES" && m.version === 1 && this.send) this.searchCapable = true;
    const pending = this.pending;
    if (m?.type === "HOT_SIGNAL_PROGRESS" && pending && m.requestId === pending.task.requestId && m.state === "waiting_login") pending.extend();
    if (m?.type !== "HOT_SIGNAL_RESULT" || m.requestId !== pending?.task.requestId) return;
    if (!pending) return;
    this.pending = null;
    clearTimeout(pending.timer);
    if (typeof m.error === "string") {
      pending.reject(new Error(m.error.slice(0, 500)));
      return;
    }
    try {
      pending.resolve(validateHotSignalResult(m.result, pending.task));
    } catch (error) {
      // 页面改版时把首条条目的字段名留在主进程日志里，便于区分「插件没读到」和「协议字段变了」。
      const items = (m.result as { items?: unknown })?.items;
      const first = Array.isArray(items) ? items[0] : undefined;
      console.error("[hot-signal] 插件结果校验失败", error instanceof Error ? error.message : error, first && typeof first === "object" ? Object.keys(first) : typeof m.result);
      pending.reject(error instanceof Error ? error : new Error("热点读取结果不合法"));
    }
  }

  async read(platform: HotSignalPlatform, expectedAccountId?: string, accountName?: string, query?: string): Promise<HotSignalResult> {
    if (!this.send) throw new Error("请先连接浏览器插件；热点读取需要已配对、已登录的创作中心");
    if (!this.capable) throw new Error("当前插件不支持热点读取，请升级插件并重新配对");
    if (query && !this.searchCapable) throw new Error("当前插件不支持按方向搜索热点，请升级插件并重新加载");
    if (this.pending) throw new Error("正在读取热点，请等待本次读取结束");
    const generation = this.generation;
    const task: HotSignalTask = {
      protocolVersion: HOT_SIGNAL_VERSION,
      requestId: randomUUID().replace(/-/g, ""),
      platform,
      ...(expectedAccountId ? { expectedAccountId } : {}),
      ...(accountName ? { accountName } : {}),
      ...(query ? { query: query.trim().slice(0, 100) } : {}),
    };
    this.message = query ? "正在按方向搜索相关热点" : "正在读取登录态创作中心热点";
    return new Promise<HotSignalResult>((resolve, reject) => {
      let timer!: ReturnType<typeof setTimeout>;
      const arm = (ms: number, message: string) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (this.pending?.task.requestId !== task.requestId) return;
          this.pending = null;
          reject(new Error(message));
        }, ms);
      };
      arm(90_000, "热点读取超时，请检查浏览器中的创作中心页面后重试");
      this.pending = {
        task,
        resolve: value => { if (generation === this.generation) resolve(value); },
        reject,
        get timer() { return timer; },
        extend: () => arm(330_000, "等待登录超时，请在浏览器完成登录后重新读取"),
      };
      try {
        this.send?.({ type: "HOT_SIGNAL_READ", task });
      } catch (error) {
        this.pending = null;
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error("热点读取任务下发失败"));
      }
    }).finally(() => {
      this.message = "";
      try {
        this.send?.({ type: "HOT_SIGNAL_CANCEL", requestId: task.requestId });
      } catch {
        // 插件断连时会自行取消；取消通知失败不覆盖读取结果。
      }
    });
  }
}
