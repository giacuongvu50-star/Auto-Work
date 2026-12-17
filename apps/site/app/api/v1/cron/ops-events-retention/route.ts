import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withCronAuth } from "@/lib/cron/withCronAuth";
import { getDb } from "@/lib/db/client";
import { opsEvents } from "@/lib/db/schema";
import { recordOpsEvent } from "@/lib/opsEvents";

export const runtime = "nodejs";

/**
 * 运维事件聚合表的保留期清理(issue #343 留的 follow-up)。
 *
 * ## 为什么需要
 *
 * `ops_events` 按 `(kind, 时间窗)` 聚合,**正常时几乎不写行** —— 健康系统的这张表
 * 一直很小。但**持续故障时按分钟 1 行**累积:1440 行/天/kind。
 *
 * 那恰恰是最该看清历史的时候,而表无限涨下去会让读侧(admin 的「服务健康」区,
 * `getOpsHealth`)越来越慢 —— 于是「出问题时它帮你」这件事本身被它自己拖垮。
 *
 * ## 保留 30 天
 *
 * 这个数是按**读侧的实际用途**取的,不是随手定的:
 *
 * - 那张表回答的问题是「**最近**有没有内部失败」,判据按天算(近 24 小时);
 * - 30 天远长于任何一次排查所需的回溯窗口(「上周三是不是也这样」仍然答得上);
 * - 又不至于让它无限增长。
 *
 * 真要长期留存运维历史,该做的是把它导到别处(或做成按月汇总),而不是让这张表越长越大 ——
 * **那是一个独立的决定,不在本 cron 里**。
 *
 * ## 幂等
 *
 * `DELETE ... WHERE window_start < ...` 天然幂等,重复跑没有副作用。
 *
 * ## 它自己失败也不静默
 *
 * 清理失败的后果是「表慢慢涨」—— 一个**没人会立刻发现**的问题,而这类问题正是
 * `ops_events` 这张表存在的理由。所以这里把失败也记成一条运维事件,
 * 于是它会出现在 admin 的「服务健康」区里(与 `recordUsage_failed` 同一条链路)。
 */
const RETENTION_DAYS = 30;

export async function POST(req: Request) {
  const auth = withCronAuth(req);
  if ("response" in auth) return auth.response;

  try {
    const res = await getDb().execute(sql`
      DELETE FROM ${opsEvents}
       WHERE window_start < now() - (${RETENTION_DAYS} || ' days')::interval
    `);
    return NextResponse.json({
      ok: true,
      // node-postgres 的 QueryResult:删了 0 行是正常的(健康系统的表本来就没多少行)
      deleted: res.rowCount ?? 0,
      retentionDays: RETENTION_DAYS,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    await recordOpsEvent("ops_events_cleanup_failed", {
      retentionDays: RETENTION_DAYS,
      err: detail.slice(0, 300),
    });
    return NextResponse.json(
      { ok: false, error: "清理失败(已记入运维事件)" },
      { status: 500 },
    );
  }
}
