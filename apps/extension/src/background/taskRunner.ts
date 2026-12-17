import { validateCollectionBatch, type CollectionTask, type CollectionBatch, type CollectionReceipt } from "../../../../packages/core/src/collection/accounts/collection";
import type { CollectionReadOptions } from './collection-read-options';

/** 最多一个批次保留在运行内存；不写 chrome.storage、IndexedDB 或文件。 */
export class CollectionRunner {
  private taskId: string | null = null;
  private pending: CollectionBatch | null = null;
  private cancelled = false;
  private controller: AbortController | null = null;
  message = "等待 Gravity 下发任务";
  constructor(private read: (task: CollectionTask, options?: CollectionReadOptions) => Promise<CollectionBatch>, private send: (message: unknown) => void) {}
  async start(task: CollectionTask) {
    if (this.taskId === task.taskId) { this.retry(); return; }
    this.controller?.abort();
    this.controller = new AbortController();
    this.taskId = task.taskId;
    this.cancelled = false;
    this.pending = null;
    this.message = "正在核对账号并读取作品";
    try {
      const batch = validateCollectionBatch(await this.read(task, { signal: this.controller.signal, progress: (state, message) => {
        if (this.cancelled || this.taskId !== task.taskId) return;
        this.message = message;
        this.send({ type: 'TASK_PROGRESS', taskId: task.taskId, state, message });
      } }));
      if (this.cancelled || this.taskId !== task.taskId) return;
      this.pending = batch;
      this.retry();
    } catch (error) {
      if (this.cancelled || this.taskId !== task.taskId) return;
      this.message = error instanceof Error ? error.message : "采集失败";
      this.send({ type: "TASK_ERROR", taskId: task.taskId, error: this.message.slice(0, 500) });
    }
  }
  retry() {
    if (this.pending && !this.cancelled) {
      this.message = "等待 Gravity 服务端提交确认";
      this.send({ type: "DATA_BATCH", batch: this.pending });
    }
  }
  acknowledge(receipt: CollectionReceipt) {
    if (!this.cancelled && this.pending?.taskId === receipt.taskId && this.pending.batchId === receipt.batchId) {
      this.pending = null;
      this.message = receipt.completeness === "complete" ? "作品指标已保存至 Gravity" : "数据已保存，部分指标不可见";
    }
  }
  cancel(taskId: string) {
    if (taskId !== this.taskId) return;
    this.cancelled = true;
    this.controller?.abort();
    this.pending = null;
    this.message = "任务已取消";
  }
  disconnect() { if (this.taskId) this.cancel(this.taskId); }
}
