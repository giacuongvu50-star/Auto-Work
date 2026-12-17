import { and, eq, ne, isNull, or, lte, gt, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { alertOutbox } from "@/lib/db/schema";
import type { WriteResult } from "@/lib/admin/mutations";

/** 手动重试某条 outbox(attempts=0、status=pending、next_attempt_at=now),交给 drain 重发 */
export async function retryOutboxRow(id: string): Promise<WriteResult> {
  const db = getDb();
  const rows = await db
    .select({ status: alertOutbox.status, sentAt: alertOutbox.sentAt, leaseExpiresAt: alertOutbox.leaseExpiresAt, firstAttemptAt: alertOutbox.firstAttemptAt })
    .from(alertOutbox)
    .where(eq(alertOutbox.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) return { ok: false, error: "outbox 行不存在", code: "missing" };

  // 服务端守卫:已发送的行不给重试(重试 = 打回 pending,drain 会再发一封)。
  // UI 已经藏了按钮,但 Server Function 可以被直接 POST,只靠 UI 挡不住。
  if (row.status === "sent" || row.sentAt) {
    return { ok: false, error: "已发送的告警不提供重试(会重复发信)", code: "sent" };
  }

  const now = new Date(), cutoff = new Date(Date.now() - 23 * 3600_000);
  if (row.leaseExpiresAt && row.leaseExpiresAt > now) return {ok:false,error:"告警正在发送，请稍后核对",code:"busy"};
  if (row.firstAttemptAt && row.firstAttemptAt <= cutoff) return {ok:false,error:"已超过发送幂等时限，请先人工核对邮件发送记录",code:"delivery_unknown"};
  const updated = await db.update(alertOutbox).set({status:"pending",attempts:0,nextAttemptAt:new Date(),lastError:null,updatedAt:new Date()})
    .where(and(eq(alertOutbox.id,id),ne(alertOutbox.status,"sent"),isNull(alertOutbox.sentAt),or(isNull(alertOutbox.leaseExpiresAt),lte(alertOutbox.leaseExpiresAt,now)),or(isNull(alertOutbox.firstAttemptAt),gt(alertOutbox.firstAttemptAt,cutoff)))).returning({id:alertOutbox.id});
  if (!updated.length) return { ok: false, error: "告警已发送或状态已改变，请刷新列表", code: "sent" };
  return { ok: true };
}

/**
 * 批量重试「停止重试且因投递失败」的告警（排除人为释放去重记录、已发送、租约中与超 23h 幂等窗口的行）。
 */
export async function retryFailedOutboxBatch(maxRows = 50): Promise<{ retried: number }> {
  const db = getDb();
  const limit = Math.min(100, Math.max(1, maxRows));
  const now = new Date();
  const cutoff = new Date(Date.now() - 23 * 3600_000);
  const candidates = await db
    .select({ id: alertOutbox.id })
    .from(alertOutbox)
    .where(
      and(
        eq(alertOutbox.status, "failed_permanent"),
        sql`coalesce(${alertOutbox.lastError}, '') <> 'admin: clear-dedupe'`,
        isNull(alertOutbox.sentAt),
        or(isNull(alertOutbox.leaseExpiresAt), lte(alertOutbox.leaseExpiresAt, now)),
        or(isNull(alertOutbox.firstAttemptAt), gt(alertOutbox.firstAttemptAt, cutoff)),
      ),
    )
    .limit(limit);
  if (!candidates.length) return { retried: 0 };
  const ids = candidates.map((c) => c.id);
  const updated = await db
    .update(alertOutbox)
    .set({ status: "pending", attempts: 0, nextAttemptAt: now, lastError: null, updatedAt: now })
    .where(
      and(
        inArray(alertOutbox.id, ids),
        eq(alertOutbox.status, "failed_permanent"),
        isNull(alertOutbox.sentAt),
      ),
    )
    .returning({ id: alertOutbox.id });
  return { retried: updated.length };
}
