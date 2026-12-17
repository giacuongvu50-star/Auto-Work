import { sql } from "drizzle-orm";
import { genId } from "@gravity/core";
import { getDb } from "@/lib/db/client";
import { opsEvents } from "@/lib/db/schema";
import { opsLog } from "@/lib/opsLog";

/**
 * 运维事件聚合 —— 「不该让请求失败、只能落日志」的那些内部失败,落这里(issue #343)。
 *
 * 与 `lib/opsLog.ts` 的关系:那条路打 journald(被动、要有人去捞),
 * 这条路落库、由 admin 控制台读(**不用登服务器就能看见**)。
 * 同一个事件两个出口都写,事件名保持一致(`recordUsage_failed` 等)。
 *
 * ## 为什么按时间窗聚合,不逐条落
 *
 * 系统性故障的瞬间失败是**每笔请求一次**。逐条落库会把表灌满 —— 而那正是最需要
 * 看清全貌的时候,结果被一百万行淹掉。按分钟聚合后,「一直在失败」表现为
 * **一个窗口里 count 很大**,一眼看得出。
 *
 * ## 为什么不抛错
 *
 * 它是**尽力而为的信号**,不是业务逻辑。调用方通常在一个「已经出错了、再错也不能
 * 影响用户」的 catch 里 —— 让观测代码把请求带崩,就本末倒置了。
 * 落库失败时退化成一条 journald 日志(opsLog),链路的最后一环仍然存在。
 */

/** 时间窗长度:1 分钟。窗口越小越灵敏,行数也越多 */
const WINDOW_MS = 60_000;

/**
 * 把时刻对齐到它所在的时间窗起点(按分钟取整)。
 *
 * 导出是为了测试能构造「同一窗口」与「跨窗口」两种情形,而不用去 mock 时钟。
 */
export function opsWindowStart(at: number = Date.now()): Date {
  return new Date(Math.floor(at / WINDOW_MS) * WINDOW_MS);
}

/**
 * 记一条运维事件。同一 (kind, 时间窗) 内重复调用是**累加 count**,不新增行。
 *
 * ⚠️ 累加靠 `ON CONFLICT (kind, window_start)`,而它要求那个唯一索引是**普通**唯一索引 ——
 * PostgreSQL 不接受部分索引用作 arbiter。给它加 WHERE 会让这里静默退回成
 * 「每次失败插一行」(甚至更糟),且**不会报错**。这正是 issue #333 的根因
 * (那次 `usage_records` 至今 0 行)。
 *
 * @param kind   事件名,与 `opsLog` 用的一致(snake_case)。**改名字 = 历史断成两种**
 * @param detail 最近一次的字段摘录,用于定位根因。不参与聚合,每次覆盖
 */
export async function recordOpsEvent(
  kind: string,
  detail?: Record<string, unknown>,
): Promise<void> {
  try {
    await getDb()
      .insert(opsEvents)
      .values({
        id: genId("ops"),
        kind,
        count: 1,
        windowStart: opsWindowStart(),
        sampleDetail: detail ?? null,
      })
      .onConflictDoUpdate({
        target: [opsEvents.kind, opsEvents.windowStart],
        set: {
          count: sql`${opsEvents.count} + 1`,
          lastSeenAt: new Date(),
          // 覆盖成最近一次 —— 要的是「现在长什么样」,不是第一次的样子
          sampleDetail: detail ?? null,
        },
      });
  } catch (err) {
    // 落库失败不能抛(见文件头)。退化成一条 journald 日志,链路的最后一环还在。
    // 注意这里用 opsLog 而不是 recordOpsEvent 自己 —— 否则就是递归。
    const msg = err instanceof Error ? err.message : String(err);
    opsLog("ops_event_write_failed", { kind, err: msg.slice(0, 300) });
  }
}
