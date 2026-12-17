import { genId } from "@gravity/core";
import { getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { alertOutbox } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

/**
 * 告警事件 → 写 outbox(22- §3.3 公共队列)。
 *
 * 简化版:不写 tenant_alert_events(私有归档,留给 Phase 1 之后),只写 public
 * `alert_outbox`。Drain worker(22- §6 systemd timer)按 outbox.status='pending'
 * 扫,Resend 发邮件,失败按 22- §7.2 退避表重试。
 *
 * 模板 key 暂硬编码(eventType → templateKey),后续 22- 子 spec 落地时抽到
 * `lib/alerts/registry.ts` 走 EVENT_REGISTRY(22- §5.3 模式)。
 *
 * `dedupeKey` 用于事件层去重(同 tenant+template+dedupeKey 已发过的不再写),
 * `alert_outbox` 已有 partial unique index 保证。
 */

const TEMPLATE_KEY_MAP: Record<string, string> = {
  "quota.exhausted": "quota_exhausted",
  "quota.warning": "quota_warning",
  "subscription.renewal_failed": "subscription_renewal_failed",
  "subscription.expired": "subscription_expired",
  "payment.failed": "payment_failed",
  "plan.changed": "plan_changed",
  "invoice.issued": "invoice_issued",
  "automation.failed": "automation_failed",
};

export interface WriteAlertInput {
  /** 接收告警邮件的用户(走 public.users 查 email) */
  userId: string;
  /** tenant(写 alert_outbox.tenant_id + 用于 dedupe key 命名空间) */
  tenantId: string;
  /** 事件类型,见 TEMPLATE_KEY_MAP */
  eventType:
    | "quota.exhausted"
    | "quota.warning"
    | "subscription.renewal_failed"
    | "subscription.expired"
    | "payment.failed"
    | "plan.changed"
    | "invoice.issued"
    | "automation.failed";
  /** 模板渲染变量(JSON 序列化到 template_vars) */
  templateVars: Record<string, unknown>;
  /** 业务去重 key,同 tenant+template+dedupeKey 唯一 */
  dedupeKey: string;
  /** 首次发送时间,默认 now() */
  nextAttemptAt?: Date;
}

/**
 * 把告警事件写进 public.alert_outbox(pending)。
 * 失败抛错(让上层 handler 决定是返回 500 还是只 console.error)。
 * 重复 dedupeKey 不会插入(partial unique index),调用方拿不到反馈(简化)。
 */
export async function writeAlert(input: WriteAlertInput): Promise<{ outboxId: string }> {
  const templateKey = TEMPLATE_KEY_MAP[input.eventType];
  if (!templateKey) {
    throw new Error(`未注册的事件类型:${input.eventType}`);
  }

  // 查收件人邮箱
  const userRows = await getDb()
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, input.userId))
    .limit(1);
  const recipientEmail = userRows[0]?.email;
  if (!recipientEmail) {
    throw new Error(`user ${input.userId} 不存在或无 email,告警无法送达`);
  }

  const outboxId = genId("outbox");
  await getDb()
    .insert(alertOutbox)
    .values({
      id: outboxId,
      tenantId: input.tenantId,
      eventType: input.eventType,
      channel: "email",
      recipientEmail,
      templateKey,
      templateVars: { ...input.templateVars, dedupeKey: input.dedupeKey },
      status: "pending",
      nextAttemptAt: input.nextAttemptAt ?? new Date(),
    })
    // 部分 unique index 不直接 onConflictDoNothing(drizzle 0.45.2 限制),
    // 改用 raw SQL INSERT ... ON CONFLICT DO NOTHING,失败即"已存在",无声返回。
    .onConflictDoNothing();

  return { outboxId };
}
