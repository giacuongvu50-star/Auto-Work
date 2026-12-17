import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withCronAuth } from "@/lib/cron/withCronAuth";
import { getDb } from "@/lib/db/client";

export const runtime = "nodejs";

/**
 * 自然月初(Asia/Shanghai 00:00 之后)重置所有租户的 tenant_quotas:
 * - 把上一周期(period_end < now)的行 used_value=0,新 period_start/end/reset_at
 * - 跨租户,走 raw SQL 直接在所有租户 schema 内遍历
 *
 * 实现:遍历 `tenant_*` schema,逐个 `UPDATE tenant_quotas SET used_value=0,
 * period_start=?, period_end=?, reset_at=? WHERE period_end < now AND status='pending'`。
 *
 * 为简化,本批采用"lazy 重置":consumeQuota() 入口检查 period_end < now 就
 * 自动新建当期 row(实现见 quota.ts:initialize)。本 cron 留作主动清理过期行,
 * 不阻塞用户调用。
 */

export async function POST(req: Request) {
  const auth = withCronAuth(req);
  if ("response" in auth) return auth.response;
  const t0 = Date.now();

  try {
    const db = getDb();
    // 找所有 tenant_* schema
    const schemas = await db.execute(sql`
      SELECT schema_name FROM information_schema.schemata
       WHERE schema_name LIKE 'tenant_%'
    `);
    const list = (schemas.rows ?? []) as Array<{ schema_name: string }>;

    let totalReset = 0;
    for (const { schema_name } of list) {
      const r = await db.execute(sql`
        UPDATE ${sql.raw(`"${schema_name}".tenant_quotas`)}
           SET used_value = 0,
               period_start = EXTRACT(EPOCH FROM date_trunc('month', now()))::bigint * 1000,
               period_end   = EXTRACT(EPOCH FROM date_trunc('month', now()) + interval '1 month')::bigint * 1000,
               reset_at     = EXTRACT(EPOCH FROM date_trunc('month', now()) + interval '1 month')::bigint * 1000,
               updated_at   = ${Date.now()}
         WHERE period_end < ${Date.now()}
      `);
      // @ts-ignore — pg 返回 rowCount
      totalReset += (r as { rowCount?: number }).rowCount ?? 0;
    }

    return NextResponse.json({
      ok: true,
      tookMs: Date.now() - t0,
      tenants: list.length,
      quotasReset: totalReset,
    });
  } catch (err) {
    console.error("[cron/monthly-quota-reset]", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
