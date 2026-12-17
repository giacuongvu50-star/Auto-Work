import { AsyncLocalStorage } from 'node:async_hooks';

const scope = new AsyncLocalStorage<number>();
let generation = 0;
const listeners = new Set<() => void>();
export function onSessionInvalidated(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** 先撤销执行资格，再逐个通知；磁盘异常不能阻止其他任务停止。 */
export function invalidateSessionWork(): void {
  generation++;
  for (const listener of listeners) {
    try { listener(); } catch { console.warn('[gravity] 后台任务中断状态未能保存，请重启后核对'); }
  }
}
export function assertSessionWork(): void {
  const started = scope.getStore();
  if (started !== undefined && started !== generation) throw new Error('登录会话已变化，旧任务已停止，请重新打开任务核对结果');
}
export function runSessionWork<T>(execute: () => T): T {
  assertSessionWork();
  return scope.run(scope.getStore() ?? generation, execute);
}
