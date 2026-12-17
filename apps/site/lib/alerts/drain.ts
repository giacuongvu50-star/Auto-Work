import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/db/client";
import { alertOutbox } from "@/lib/db/schema";
import { getMailer, type Mailer } from "./mailer";
import { renderAlert, type AlertEventType } from "./types";

const BACKOFF_MS = [60_000, 300_000, 1_800_000, 7_200_000, 43_200_000];
const MAX_ATTEMPTS = 5;
export interface DrainResult { processed: number; sent: number; failedRetry: number; failedPermanent: number }

/** 每次原子领取一条，邮件调用不持数据库锁；租约过期可恢复。 */
export async function drainAlerts(opts: { batchSize?: number; mailer?: Mailer } = {}): Promise<DrainResult> {
  const batchSize = opts.batchSize ?? 50;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 50) throw new Error("告警批量数量须为 1 至 50");
  // 缺生产配置时在领取之前退出，不消耗重试次数，也不伪造 sent。
  const mailer = opts.mailer ?? getMailer();
  const db = getDb();
  const result: DrainResult = { processed: 0, sent: 0, failedRetry: 0, failedPermanent: 0 };
  // Resend 的幂等窗口为 24 小时，留一小时余量；超窗不自动重发。
  await db.execute(sql`UPDATE ${alertOutbox} SET status='failed_permanent', claim_token=NULL, lease_expires_at=NULL,
    last_error='发送状态需人工核对：已超重试次数或幂等时限', updated_at=now()
    WHERE status='pending' AND (lease_expires_at IS NULL OR lease_expires_at <= now())
      AND (attempts >= ${MAX_ATTEMPTS} OR first_attempt_at <= now() - interval '23 hours')`);
  for (let i = 0; i < batchSize; i++) {
    const token = randomUUID();
    const claimed = await db.execute(sql`
      WITH candidate AS (
        SELECT id FROM ${alertOutbox}
        WHERE status='pending' AND channel='email' AND next_attempt_at <= now()
          AND (lease_expires_at IS NULL OR lease_expires_at <= now()) AND attempts < ${MAX_ATTEMPTS}
          AND (first_attempt_at IS NULL OR first_attempt_at > now() - interval '23 hours')
        ORDER BY next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE ${alertOutbox} AS a SET claim_token=${token}, lease_expires_at=now()+interval '2 minutes',
        first_attempt_at=coalesce(a.first_attempt_at,now()), attempts=a.attempts+1, updated_at=now()
      FROM candidate WHERE a.id=candidate.id
      RETURNING a.id,a.event_type,a.recipient_email,a.template_vars,a.attempts
    `);
    const row = claimed.rows[0] as {id:string;event_type:AlertEventType;recipient_email:string;template_vars:Record<string,unknown>;attempts:number} | undefined;
    if (!row) break;
    result.processed++;
    const owned = and(eq(alertOutbox.id,row.id),eq(alertOutbox.claimToken,token),eq(alertOutbox.status,"pending"));
    try {
      const rendered = renderAlert(row.event_type,row.template_vars);
      await mailer.send({to:row.recipient_email,...rendered,idempotencyKey:`gravity-alert/${row.id}`});
      const saved = await db.update(alertOutbox).set({status:"sent",sentAt:new Date(),claimToken:null,leaseExpiresAt:null,lastError:null,updatedAt:new Date()})
        .where(owned).returning({id:alertOutbox.id});
      result.sent += saved.length;
    } catch {
      const permanent = row.attempts >= MAX_ATTEMPTS;
      const saved = await db.update(alertOutbox).set({status:permanent ? "failed_permanent":"pending",claimToken:null,leaseExpiresAt:null,
        nextAttemptAt:new Date(Date.now()+BACKOFF_MS[row.attempts-1]),lastError:"邮件发送或结果确认未完成，请核对服务配置及发送记录",updatedAt:new Date()})
        .where(owned).returning({id:alertOutbox.id});
      if (permanent) result.failedPermanent += saved.length; else result.failedRetry += saved.length;
    }
  }
  return result;
}
export { retryOutboxRow as retryOutbox } from "./retry";
