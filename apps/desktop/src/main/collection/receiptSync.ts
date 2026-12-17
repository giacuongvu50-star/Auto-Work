import type { PublishJob } from "@gravity/core";

/** Read-only follow-up, independent of auto-publish switches. Never uploads or submits. */
export class ReceiptSync {
  private running = false;
  private context = "";
  private checked = new Map<string, number>();
  constructor(private deps: {
    ready: () => boolean;
    context: () => string;
    list: () => Promise<PublishJob[]>;
    inspect: (id: string) => Promise<unknown>;
    now?: () => number;
  }) {}
  async tick() {
    if (this.running || !this.deps.ready()) return;
    this.running = true;
    try {
      const context = this.deps.context();
      if (context !== this.context) { this.checked.clear(); this.context = context; }
      const jobs = await this.deps.list();
      if (context !== this.deps.context() || !this.deps.ready()) return;
      const now = this.deps.now?.() ?? Date.now();
      const candidates = jobs.filter(job => {
        const meta = job.payload.extension;
        const interval = meta?.phase === "reviewing" ? 60_000 : 5 * 60_000;
        return ["xiaohongshu", "bilibili", "douyin"].includes(job.channel) && !job.publishRecordId && !!meta?.submittedAt
          && ["reviewing", "unknown"].includes(meta.phase)
          && now - Math.max(meta.updatedAt, this.checked.get(job.id) ?? 0) >= interval;
      }).sort((a, b) => (this.checked.get(a.id) ?? a.payload.extension!.updatedAt) - (this.checked.get(b.id) ?? b.payload.extension!.updatedAt));
      const job = candidates[0];
      if (!job) return;
      // Remember before dispatch so a failed read cannot cause a retry storm.
      this.checked.set(job.id, now);
      await this.deps.inspect(job.id);
    } catch (error) {
      console.warn("[gravity] 发布状态核对暂未完成:", error instanceof Error ? error.message : "连接不可用");
    } finally { this.running = false; }
  }
}
