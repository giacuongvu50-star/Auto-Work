// 判据本体已搬到 `@gravity/core`(`profile-guard.ts`)—— 渲染层也要用同一个:
// 主进程崩的是 `buildSystemContext`,渲染层崩的是 `StatePanel` 的白屏,两处同一个空壳。
// 这里保留 re-export,调用点与 `systemContext.test.ts` 的 import 路径不用动。
export { hasRealProfile } from "@gravity/core";
