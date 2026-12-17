import { emitToRenderer } from "./events";

/**
 * §3 段(评审 #XXX):strategy / plan 显式重算的进度状态。
 *
 * 设计原因:重算调 LLM(pro 档)耗时较长(5~30s)。原来 IPC handler 在 renderer
 * 端 await,StaleBanner 显示 spinner;用户切到其他页面时 banner 随 unmount 消失,
 * 误以为工作停了 —— 实际主进程还在跑。
 *
 * 改:IPC handler 改为 fire-and-forget(立即返 { started: true },后台跑 LLM),
 * 通过 emitToRenderer("chat:event", { type: "recompute-status-changed" }) 同步
 * 状态。renderer 端 RecomputeIndicator(全局组件)订阅,跨页面持久显示。
 */

export type RecomputeStatus =
  | { kind: "strategy" | "plan"; status: "running" }
  | { kind: "strategy" | "plan"; status: "error"; error: string };

/** 当前进行中的重算状态(模块级单例);null 表示无任务 */
let currentStatus: RecomputeStatus | null = null;
let controller: AbortController | null = null;

export function getRecomputeStatus(): RecomputeStatus | null {
  return currentStatus;
}

/** 设置新状态 + emit 给 renderer。null 表示清除。 */
export function setRecomputeStatus(next: RecomputeStatus | null): void {
  currentStatus = next;
  emitToRenderer("chat:event", { type: "recompute-status-changed", status: next });
}

/** Both entry points share one slot; do not let a second job overwrite progress. */
export function beginRecompute(kind: "strategy" | "plan"): boolean {
  if (currentStatus?.status === "running") return false;
  controller = new AbortController();
  setRecomputeStatus({ kind, status: "running" });
  return true;
}

export function recomputeSignal(): AbortSignal { return controller!.signal; }
export function cancelRecompute(): void {
  controller?.abort(); controller = null;
  setRecomputeStatus(null);
}
export function finishRecompute(signal: AbortSignal, status: RecomputeStatus | null): void {
  if (controller?.signal !== signal || signal.aborted) return;
  controller = null;
  setRecomputeStatus(status);
}
