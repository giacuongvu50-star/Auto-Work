// 引力场 Gravity · 视频任务的轮询骨架(H3 与海螺共用,2026-09-23 抽)
//
// 两家都是「提交拿 task_id → 轮询到终态 → 下载」,差异只在**查一次怎么查、怎么判终态**
// (H3:`task.status` 是 succeeded/failed,成片地址直接在响应里;海螺:v1 是
// Success/Fail,还要再拿 file_id 换下载链接)。
//
// 抽出来的是**与平台无关的那部分**:轮询间隔 / 总超时 / 偶发失败容忍 / 进度回调。
// 这几条都是踩过才定下来的,复制第二份迟早漂 —— 而漂的是「单次网络抖动判不判死刑」这种
// 花了钱才发现错了的地方。

import type { VideoProgress } from "@gravity/core";

/** 查一次的结果:还没完 / 完了 / 失败了 */
export type PollOutcome<T> =
  | { kind: "pending"; status: VideoProgress["status"] }
  | { kind: "done"; payload: T }
  | { kind: "failed"; reason: string; confirmed?:boolean };

export interface PollOptions<T> {
  /** 查询间隔(官方建议 10 秒;测试注入毫秒级) */
  intervalMs: number;
  /** 总超时 —— 到点就放弃,不无限等 */
  timeoutMs: number;
  /**
   * 查一次。
   * - 返回 `pending` / `done` / `failed` 表示**查询成功**,骨架照结果走;
   * - **抛错**表示这次查询本身失败(网络断了 / 一个 5xx),骨架会计数重试。
   */
  query: (elapsedMs: number) => Promise<PollOutcome<T>>;
  /** 超时的解释(要带上 task_id —— 用户能拿它去平台回查) */
  describeTimeout: (elapsedMs: number) => string;
  /**
   * 连续失败、放弃等待时的解释。
   * **同样要带上 task_id**:这时任务大概率还在平台侧跑,钱也花了 —— 不给出 id,
   * 用户就只能干看着一句「查询失败」。
   */
  describeGiveUp: (lastError: string) => string;
  onProgress?: (p: VideoProgress) => void;
  /** 连续失败多少次才放弃。默认 3 */
  maxConsecutiveFailures?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * 轮询到终态,返回 `query` 在 done 时给的 payload。
 *
 * **为什么要容忍偶发失败**:轮询要跑几分钟,中途一次网络抖动 / 一个 5xx / 一次 429 都不该
 * 判这次生成死刑 —— 任务在平台那边还在正常跑,用户的钱也已经花了。连续失败到上限才算断了。
 *
 * **终态失败(平台明确报 Fail)必须走 `failed` 结果,不能靠抛错** —— 抛错在这里的含义是
 * 「这次查询没成功、可以重试」,把终态失败混进去会让它被重试到超时,用户等 15 分钟才看到
 * 一句「超时」,而真相早就在第一次查询里了。(这是第一版真踩到的坑,测试抓出来的。)
 */
export class VideoTaskRejectedError extends Error {}

export async function pollVideoTask<T>(opts: PollOptions<T>): Promise<T> {
  const maxFailures = opts.maxConsecutiveFailures ?? 3;
  const startedAt = Date.now();
  let consecutiveFailures = 0;

  while (true) {
    await sleep(opts.intervalMs);
    const elapsedMs = Date.now() - startedAt;

    if (elapsedMs > opts.timeoutMs) throw new Error(opts.describeTimeout(elapsedMs));

    let outcome: PollOutcome<T>;
    try {
      outcome = await opts.query(elapsedMs);
    } catch (err) {
      // 只有「查询本身失败」会走到这里(终态失败是上面的 failed 结果)
      const message = err instanceof Error ? err.message : String(err);
      consecutiveFailures++;
      if (consecutiveFailures >= maxFailures) throw new Error(opts.describeGiveUp(message));
      continue; // 下一轮继续
    }

    consecutiveFailures = 0;
    if (outcome.kind === "done") return outcome.payload;
    if (outcome.kind === "failed") throw outcome.confirmed ? new VideoTaskRejectedError(outcome.reason) : new Error(outcome.reason);
    opts.onProgress?.({ status: outcome.status, elapsedMs });
  }
}
