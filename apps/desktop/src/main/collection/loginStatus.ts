import { randomUUID } from "node:crypto";
import { CHANNELS, type Channel } from "@gravity/core";

/**
 * 浏览器登录状态是**扩展**的事实，不是桌面端能自己知道的。
 *
 * 这里只做一次短问短答：扩展读自己浏览器里的 Cookie 后回一个布尔值，不传 Cookie 值。
 * 老扩展不认识这条消息时会超时，结果回到 `known:false` —— 界面必须照实说“不确定”，
 * 不能据此拦发布，也不能假装已登录。
 */
export interface LoginStatus {
  known: boolean;
  loggedIn: boolean;
  message?: string;
}

interface Pending {
  timer: ReturnType<typeof setTimeout>;
  resolve(status: LoginStatus): void;
}

const UNKNOWN = (message: string): LoginStatus => ({ known: false, loggedIn: false, message });

export class LoginStatusCollector {
  private send: ((message: unknown) => void) | null = null;
  private pending = new Map<string, Pending>();
  private cache = new Map<Channel, { at: number; status: LoginStatus }>();

  connect(send: (message: unknown) => void) {
    this.send = send;
    this.cache.clear();
  }

  disconnect() {
    this.send = null;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.resolve(UNKNOWN("浏览器连接已断开"));
    }
    this.pending.clear();
    this.cache.clear();
  }

  /** 返回 true 表示这条消息属于登录探测，调用方不必再交给其它 collector。 */
  receive(raw: unknown): boolean {
    const m = raw as { type?: unknown; requestId?: unknown; channel?: unknown; known?: unknown; loggedIn?: unknown; message?: unknown };
    if (m?.type !== "LOGIN_STATUS_RESULT" || typeof m.requestId !== "string") return false;
    const pending = this.pending.get(m.requestId);
    if (!pending) return true;
    clearTimeout(pending.timer);
    this.pending.delete(m.requestId);
    const status: LoginStatus = {
      known: m.known === true,
      loggedIn: m.loggedIn === true,
      ...(typeof m.message === "string" && m.message ? { message: m.message } : {}),
    };
    const channel = m.channel;
    if (status.known && typeof channel === "string" && (CHANNELS as string[]).includes(channel)) {
      this.cache.set(channel as Channel, { at: Date.now(), status });
    }
    pending.resolve(status);
    return true;
  }

  async query(channel: Channel, options: { fresh?: boolean } = {}): Promise<LoginStatus> {
    if (!(CHANNELS as string[]).includes(channel)) return UNKNOWN("该平台暂不支持登录状态检测");
    if (!options.fresh) {
      const cached = this.cache.get(channel);
      if (cached && Date.now() - cached.at < 10_000) return cached.status;
    }
    if (!this.send) return UNKNOWN("浏览器未连接");
    const requestId = randomUUID();
    return new Promise<LoginStatus>((resolve) => {
      const finish = (status: LoginStatus) => {
        clearTimeout(timer);
        this.pending.delete(requestId);
        if (status.known) this.cache.set(channel, { at: Date.now(), status });
        resolve(status);
      };
      const timer = setTimeout(() => finish(UNKNOWN("登录状态读取超时")), 2_000);
      this.pending.set(requestId, {
        timer,
        resolve: finish,
      });
      try {
        this.send!({ type: "LOGIN_STATUS", requestId, channel });
      } catch {
        finish(UNKNOWN("浏览器连接已断开"));
      }
    });
  }
}
