import type { readEmbeddedStats } from './embeddedReads';
import { randomUUID } from "node:crypto";
import { idParserFor, type MediaAccount } from "@gravity/core";
import { ACCOUNT_READ_VERSION, accountStatsPatch, type AccountReadTask } from "../../../../../packages/core/src/collection/accounts/account-collection";

interface Api {
  getContextKey(): string;
  getActiveProfile(): Promise<{ profile: { id: string } | null }>;
  listMediaAccounts(): Promise<{ accounts: MediaAccount[] }>;
  updateMediaAccount(id: string, patch: Partial<MediaAccount>): Promise<unknown>;
}

export class AccountCollector {
  private send: ((message: unknown) => void) | null = null;
  private capable = false;
  private douyinCapable = false;
  private busy = false;
  private generation = 0;
  private pending: { taskId: string; resolve(value: unknown): void; reject(error: Error): void; progress(state: string, message: string): void } | null = null;
  private message = '';
  constructor(private api: Api, private embeddedReader?: () => typeof readEmbeddedStats | undefined) {}
  status() { return { accountReadSupported: !!this.embeddedReader?.() || this.capable, accountReadMessage: this.message }; }
  connect(send: (message: unknown) => void) { this.send = send; this.capable = false; this.douyinCapable = false; this.generation++; }
  disconnect() {
    this.send = null; this.capable = false; this.douyinCapable = false; this.generation++;
    this.pending?.reject(new Error("插件已断开，请重新配对后刷新账号"));
  }
  receive(raw: unknown) {
    const m = raw as { type?: string; version?: number; taskId?: string; result?: unknown; error?: string; state?: string; message?: string };
    if (m?.type === "ACCOUNT_CAPABILITIES" && m.version === 1 && this.send) this.capable = true;
    if (m?.type === "ACCOUNT_CAPABILITIES" && m.version === 2 && this.send) { this.capable = true; this.douyinCapable = true; }
    if (m?.type === 'ACCOUNT_PROGRESS' && m.taskId === this.pending?.taskId && typeof m.state === 'string') { this.pending?.progress(m.state, typeof m.message === 'string' ? m.message.slice(0,500) : ''); return; }
    if (m?.type !== "ACCOUNT_RESULT" || m.taskId !== this.pending?.taskId) return;
    if (typeof m.error === "string") this.pending?.reject(new Error(m.error.slice(0, 500)));
    else this.pending?.resolve(m.result);
  }
  async refresh(accountId: string) {
    const reader = this.embeddedReader?.();
    if (!reader && !this.send) throw new Error("请在数据中心显示配对码，并连接浏览器插件；账号绑定不等于插件配对");
    if (!reader && !this.capable) throw new Error("当前插件不支持账号刷新，请升级至 0.3.0 并重新配对、刷新小红书页面");
    if (this.busy) throw new Error("账号正在读取，请等待本次读取结束");
    this.busy = true;
    this.message = '正在核对账号并读取总体指标';
    const context = this.api.getContextKey(), generation = this.generation;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const { profile } = await this.api.getActiveProfile();
      const { accounts } = await this.api.listMediaAccounts();
      const account = accounts.find(a => a.id === accountId && a.profileId === profile?.id);
      if (!account || (account.channel !== "xiaohongshu" && account.channel !== "douyin") || account.autoDisabled) throw new Error("请选择当前档案中已启用的小红书或抖音账号");
      const channel = account.channel;
      if (!reader && channel === "douyin" && !this.douyinCapable) throw new Error("抖音账号刷新需要新版插件，请升级插件至 0.8.65 并重新加载");
      const parseAccount = idParserFor(channel)!.account;
      const expectedAccountId = parseAccount(account.profileUrl);
      if (!expectedAccountId) throw new Error("请先到数据中心为此账号保存本人的平台主页链接");
      const task: AccountReadTask = {
        protocolVersion: channel === "douyin" ? "account-v2" : ACCOUNT_READ_VERSION,
        ...(channel === "douyin" ? { platform: "douyin" as const } : {}),
        taskId: randomUUID(), expectedAccountId, accountName: account.displayName,
      };
      const check = () => { if (context !== this.api.getContextKey() || (!reader && (generation !== this.generation || !this.send))) throw new Error("登录会话、服务地址或插件连接已变化，请重新读取"); };
      check();
      const raw = reader ? await reader(task, { accountId: account.id, profileId: profile!.id }) : await new Promise<unknown>((resolve, reject) => {
        const startedAt = Date.now();
        let waited = false, resumed = false;
        this.pending = { taskId: task.taskId, resolve, reject, progress: (state, message) => {
          if (state === 'waiting_login' && !waited) {
            waited = true; this.message = message;
            clearTimeout(timer); timer = setTimeout(() => reject(new Error('等待登录超时，请完成登录后重新读取')),330_000);
          } else if (state === 'collecting' && waited && !resumed) {
            resumed = true; this.message = '已确认目标账号，正在继续读取总体指标';
            clearTimeout(timer); timer = setTimeout(() => reject(new Error('账号数据读取超时，请重新读取')),90_000);
          } else if (state === 'collecting') {
            this.message = message;
            clearTimeout(timer);
            timer = setTimeout(() => reject(new Error('账号页面读取超时，现场已保留，请稍后继续')), Math.max(1, Math.min(90_000, startedAt + 8 * 60_000 - Date.now())));
          }
        } };
        timer = setTimeout(() => reject(new Error("读取超时，请检查浏览器中本人主页是否已加载，再重试")), 90_000);
        this.send!({ type: "ACCOUNT_READ", task });
      });
      check();
      const patch = accountStatsPatch(raw, task);
      // 再次核对当前档案及主页，防止等待浏览器期间修改绑定后误写。
      const current = await this.api.getActiveProfile();
      const latest = (await this.api.listMediaAccounts()).accounts.find(a => a.id === accountId);
      if (current.profile?.id !== profile?.id || latest?.profileId !== profile?.id || latest?.autoDisabled || latest?.channel !== channel || parseAccount(latest?.profileUrl ?? null) !== expectedAccountId) throw new Error("档案或账号绑定已变化，请重新读取");
      check();
      await this.api.updateMediaAccount(accountId, { ...patch, lastStatsSyncAt: Date.now() });
      if (patch.creatorOverview) {
        const saved=(await this.api.listMediaAccounts()).accounts.find(a=>a.id===accountId)?.creatorOverview;
        if(saved?.capturedAt!==patch.creatorOverview.capturedAt) throw new Error("服务端未保存总体数据，请更新服务端后重试");
      }
      return { ok: true, ...patch, message: patch.creatorOverview ? "账号快照与周期统计已保存至 Gravity 服务端" : "已保存页面可见的精确指标；缺失值、约数及获赞与收藏合计保留原数据" };
    } finally {
      clearTimeout(timer);
      const taskId = this.pending?.taskId;
      this.pending = null; this.busy = false; this.message = '';
      // 结束通知是尽力而为，连接错误不能覆盖保存结果或阻止释放读取锁。
      try { if (taskId) this.send?.({ type: 'ACCOUNT_CANCEL', taskId }); }
      catch { /* 插件断连时会自行取消读取。 */ }
    }
  }
}
