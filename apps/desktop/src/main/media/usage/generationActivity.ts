import { runSessionWork } from '../../sessionWork';
/** 所有媒体执行入口共用计数，覆盖并发任务、失败与提前返回。 */
let active = 0;

export function hasActiveGenerations(): boolean { return active > 0; }

export function trackGeneration<A extends unknown[], R>(execute: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return async (...args: A): Promise<R> => {
    active++;
    try { return await runSessionWork(() => execute(...args)); }
    finally { active--; }
  };
}
