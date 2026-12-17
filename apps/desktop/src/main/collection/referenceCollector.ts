import type { readEmbeddedFavorites } from './embeddedReads';
/**
 * 参考收藏列表采集器(reference-list-v2)
 *
 * 与 AccountCollector / HotSignalCollector 同一套模式：desktop 只发任务、收结果，
 * 不直接持有平台 Cookie，也不自己打开平台页面。v2 支持小红书和抖音；没有真实
 * 收藏时返回空列表，不再有 mock / fallback 数据。
 */

import { randomUUID } from "node:crypto";
import {
  REFERENCE_LIST_VERSION,
  validateReferenceListResult,
  type ReferenceListPlatform,
  type ReferenceListItem,
  type ReferenceListTask,
} from "@gravity/core";
import { idParserFor } from "@gravity/core";

interface Api {
  getContextKey(): string;
  getActiveProfile(): Promise<{ profile: { id: string } | null }>;
  listMediaAccounts(): Promise<{ accounts: Array<{ id: string; profileId: string; channel: string; displayName?: string; profileUrl: string | null; autoDisabled: boolean }> }>;
}

interface ReferenceResult {
  items: ReferenceListItem[];
  nextCursor: string | null;
}

const PLATFORM_LABELS: Record<ReferenceListPlatform, string> = {
  xiaohongshu: "小红书",
  douyin: "抖音",
};

export class ReferenceListCollector {
  private send: ((message: unknown) => void) | null = null;
  private capable = false;
  private platforms = new Set<ReferenceListPlatform>();
  private busy = false;
  private generation = 0;
  private pending: { taskId: string; resolve(value: unknown): void; reject(error: Error): void } | null = null;
  constructor(private api: Api, private embeddedReader?: () => typeof readEmbeddedFavorites | undefined) {}

  status() {
    return {
      referenceListSupported: !!this.embeddedReader?.() || this.capable,
      referenceListPlatforms: this.embeddedReader?.() ? ["xiaohongshu", "douyin"] : [...this.platforms],
    };
  }

  connect(send: (message: unknown) => void) {
    this.send = send;
    this.capable = false;
    this.platforms.clear();
    this.generation++;
  }

  disconnect() {
    this.send = null;
    this.capable = false;
    this.platforms.clear();
    this.generation++;
    this.pending?.reject(new Error("插件已断开，请重新配对后刷新"));
    this.pending = null;
  }

  receive(raw: unknown) {
    const m = raw as { type?: string; version?: number; taskId?: string; result?: unknown; error?: string; platforms?: unknown };
    if (m?.type === "REFERENCE_CAPABILITIES" && m.version === 2 && this.send) {
      const platforms = Array.isArray(m.platforms) ? m.platforms.filter((p): p is ReferenceListPlatform => p === "xiaohongshu" || p === "douyin") : [];
      this.capable = true;
      this.platforms = new Set(platforms);
    }
    if (m?.type !== "REFERENCE_RESULT" || m.taskId !== this.pending?.taskId) return;
    if (typeof m.error === "string") this.pending?.reject(new Error(m.error.slice(0, 500)));
    else this.pending?.resolve(m.result);
  }

  async list(platform: ReferenceListPlatform, accountId: string, opts: { limit?: number; cursor?: string } = {}): Promise<ReferenceResult> {
    const reader = this.embeddedReader?.();
    if (!reader && !this.send) throw new Error("请在数据中心显示配对码，并连接浏览器插件");
    if (!reader && !this.capable) throw new Error("当前插件不支持参考收藏读取，请升级插件后重新加载");
    if (!reader && !this.platforms.has(platform)) throw new Error(`当前插件还不支持读取${PLATFORM_LABELS[platform]}收藏，请升级插件`);
    if (this.busy) throw new Error("参考列表正在拉取，请等待本次结束");
    this.busy = true;
    const context = this.api.getContextKey(), generation = this.generation;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const { profile } = await this.api.getActiveProfile();
      const { accounts } = await this.api.listMediaAccounts();
      const account = accounts.find(a => a.id === accountId);
      if (!account || account.profileId !== profile?.id) throw new Error("账号不属于当前档案");
      if (account.channel !== platform) throw new Error("所选账号与要读取的平台不一致");
      if (account.autoDisabled) throw new Error("该账号已自动停用，请先在账号中心恢复");
      const expectedAccountId = idParserFor(platform)?.account(account.profileUrl ?? null) ?? null;
      if (!expectedAccountId) throw new Error(`请先在账号中心填写${PLATFORM_LABELS[platform]}账号的主页链接`);
      const task: ReferenceListTask = {
        protocolVersion: REFERENCE_LIST_VERSION,
        taskId: randomUUID(),
        platform,
        expectedAccountId,
        ...(account.displayName ? { accountName: account.displayName } : {}),
        limit: opts.limit ?? 20,
        ...(opts.cursor ? { cursor: opts.cursor } : {}),
      };
      const check = () => {
        if (context !== this.api.getContextKey() || (!reader && (generation !== this.generation || !this.send))) {
          throw new Error("登录会话、服务地址或插件连接已变化，请重新拉取");
        }
      };
      check();
      const raw = reader ? await reader(task, { accountId: account.id, profileId: profile!.id }) : await new Promise<unknown>((resolve, reject) => {
        this.pending = { taskId: task.taskId, resolve, reject };
        timer = setTimeout(() => reject(new Error(
          platform === "xiaohongshu"
            ? "参考列表拉取超时，请确认浏览器打开你的小红书收藏页"
            : "参考列表拉取超时，请确认浏览器打开你的抖音收藏页",
        )), 60_000);
        this.send!({ type: "READ_REFERENCES", task });
      });
      check();
      const result = validateReferenceListResult(raw, task);
      const latestProfile = await this.api.getActiveProfile();
      const latest = (await this.api.listMediaAccounts()).accounts.find(a => a.id === accountId);
      check();
      if (latestProfile.profile?.id !== profile?.id || !latest || latest.profileId !== profile?.id || latest.autoDisabled ||
          latest.channel !== platform || idParserFor(platform)?.account(latest.profileUrl) !== expectedAccountId) throw Error("档案或收藏账号绑定已变化，请重新读取");
      return { items: result.items, nextCursor: result.nextCursor };
    } finally {
      clearTimeout(timer);
      this.pending = null;
      this.busy = false;
    }
  }
}
