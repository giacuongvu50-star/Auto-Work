import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { plans, usageRecords, users } from "@/lib/db/schema";
import { tenantQuotas, usageRecordsMirror } from "@/lib/db/tenantSchema";
import { withTenant } from "@/lib/db/tenantDb";
import { genId } from "@gravity/core";
import { currentPeriodRange, type PlanSeed } from "./plansData";
import { writeAlert } from "@/lib/alerts/outbox";

/**
 * 配额判断 + 扣减 + 计量(24-A §5.5 流程)。
 *
 * 调用顺序:consumeQuota() 预扣 + 写 mirror,LLM 调用完成后 recordUsage() 写
 * public.usage_records 权威表(两次写,mirror 走租户,authoritative 走 public)。
 *
 * 写 outbox 失败不抛:配额判断成功 = 用户付了钱,告警发不出不该被拒。
 */

export class QuotaExceededError extends Error {
  readonly quotaKind: "llm_flash" | "llm_pro" | "image_gen" | "video_gen" | "platform_publish";
  readonly usedValue: number;
  readonly limitValue: number;
  constructor(
    kind: QuotaExceededError["quotaKind"],
    usedValue: number,
    limitValue: number,
  ) {
    super(`配额耗尽:${kind} used=${usedValue} limit=${limitValue}`);
    this.quotaKind = kind;
    this.usedValue = usedValue;
    this.limitValue = limitValue;
  }
}

export interface ConsumeQuotaInput {
  userId: string;
  tenantId: string;
  profileId?: string;
  quotaKind: "llm_flash" | "llm_pro";
  model: "deepseek-flash" | "deepseek-v4-flash" | "deepseek-v4-pro" | "qwen3.8-omni-flash";
  requestDedupeKey: string;
  estimatedTokens: number;
  promptTokens: number;
  completionTokens: number;
}

export interface ConsumeQuotaResult {
  reservationId: string;
  periodStart: number;
  totalTokens: number;
  newUsedValue: number;
  newLimitValue: number;
  warningsEmitted: ("quota.warning" | "quota.exhausted")[];
}

async function loadUserPlan(userId: string): Promise<{
  planId: string;
  monthlyQuota: PlanSeed["monthlyQuota"];
} | null> {
  const userRows = await getDb()
    .select({ plan: users.plan })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (userRows.length === 0) return null;
  const planId = userRows[0].plan ?? "free";

  const planRows = await getDb().select().from(plans).where(eq(plans.id, planId)).limit(1);
  if (planRows.length === 0) return null;
  return {
    planId: planRows[0].id,
    monthlyQuota: planRows[0].monthlyQuota as PlanSeed["monthlyQuota"],
  };
}

/**
 * 预扣:在租户事务里初始化/查询 tenant_quotas、扣减 used、写 mirror。
 * 失败抛 QuotaExceededError;成功返回新 used + 触发的告警类型。
 */
export async function consumeQuota(input: ConsumeQuotaInput): Promise<ConsumeQuotaResult> {
  const plan = await loadUserPlan(input.userId);
  if (!plan) {
    throw new Error(`user ${input.userId} 不存在或 plan 元数据缺失`);
  }
  const limitValue =
    plan.monthlyQuota[`${input.quotaKind}_tokens` as keyof PlanSeed["monthlyQuota"]] ?? 0;
  const totalTokens = input.promptTokens + input.completionTokens;
  if (totalTokens <= 0) {
    throw new Error("promptTokens + completionTokens 必须 > 0");
  }

  const warnings: ("quota.warning" | "quota.exhausted")[] = [];

  const reservationId = genId("usage");
  const result = await withTenant(input.tenantId, async (tenantDb) => tenantDb.transaction(async (db) => {
    const period = currentPeriodRange();

    await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`${input.tenantId}:${input.quotaKind}:${period.periodStart}`}))`);
    // 1) 初始化(无 row 则插入)
    const existing = await db
      .select()
      .from(tenantQuotas)
      .where(
        and(
          eq(tenantQuotas.quotaKind, input.quotaKind),
          eq(tenantQuotas.periodStart, period.periodStart),
        ),
      )
      .limit(1);

    if (existing.length === 0) {
      await db.insert(tenantQuotas).values({
        id: genId("quota"),
        quotaKind: input.quotaKind,
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        usedValue: 0,
        limitValue,
        resetAt: period.resetAt,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    } else if (existing[0].limitValue !== limitValue) {
      // 升档后 plans.monthly_quota 变,这里同步 limit
      await db
        .update(tenantQuotas)
        .set({ limitValue, updatedAt: Date.now() })
        .where(eq(tenantQuotas.id, existing[0].id));
    }

    // 2) 事务 advisory lock 内读写，跨进程串行化同一额度桶
    const current = await db
      .select()
      .from(tenantQuotas)
      .where(
        and(
          eq(tenantQuotas.quotaKind, input.quotaKind),
          eq(tenantQuotas.periodStart, period.periodStart),
        ),
      )
      .limit(1);
    const used = current[0]?.usedValue ?? 0;
    const newUsed = used + totalTokens;

    // 3) 超额拒绝(limitValue=0 也算耗尽,如 Free 档 llm_pro=0)
    if (newUsed > limitValue) {
      throw new QuotaExceededError(input.quotaKind, used, limitValue);
    }

    // 4) 扣减
    await db
      .update(tenantQuotas)
      .set({ usedValue: newUsed, updatedAt: Date.now() })
      .where(
        and(
          eq(tenantQuotas.quotaKind, input.quotaKind),
          eq(tenantQuotas.periodStart, period.periodStart),
        ),
      );

    // 5) 写 mirror(tenant 轻量元数据)
    await db.insert(usageRecordsMirror).values({
      id: reservationId,
      userId: input.userId,
      profileId: input.profileId ?? null,
      model: input.model,
      kind: input.quotaKind,
      totalTokens,
      occurredAt: Date.now(),
      createdAt: Date.now(),
    });

    return { newUsed, limitValue, periodStart: period.periodStart };
  }));

  // 6) 触发 80% / 100% 告警(在事务外,失败不抛)
  const ratio = result.newUsed / result.limitValue;
  if (ratio >= 1.0) {
    try {
      await writeAlert({
        userId: input.userId,
        tenantId: input.tenantId,
        eventType: "quota.exhausted",
        templateVars: {
          quotaKind: input.quotaKind,
          usedValue: result.newUsed,
          limitValue: result.limitValue,
          periodEnd: new Date(currentPeriodRange().periodEnd).toISOString(),
        },
        dedupeKey: `quota:${input.quotaKind}:${currentPeriodRange().periodStart}`,
      });
      warnings.push("quota.exhausted");
    } catch (err) {
      console.error("[gravity] 写 quota.exhausted outbox 失败:", err);
    }
  } else if (ratio >= 0.8) {
    try {
      await writeAlert({
        userId: input.userId,
        tenantId: input.tenantId,
        eventType: "quota.warning",
        templateVars: {
          quotaKind: input.quotaKind,
          usedValue: result.newUsed,
          limitValue: result.limitValue,
          ratio: Math.round(ratio * 100),
        },
        dedupeKey: `quota:warning:${input.quotaKind}:${currentPeriodRange().periodStart}`,
      });
      warnings.push("quota.warning");
    } catch (err) {
      console.error("[gravity] 写 quota.warning outbox 失败:", err);
    }
  }

  return {
    reservationId,
    periodStart: result.periodStart,
    totalTokens,
    newUsedValue: result.newUsed,
    newLimitValue: result.limitValue,
    warningsEmitted: warnings,
  };
}

/** 把预留额度改为实际用量。锁和镜像更新在同一事务内，重复结算不会重复扣减。
 * 上游调用失败 actualTokens=0 释放预留；跨月结算始终落在原预留周期。
 */
export async function settleQuota(input: {
  tenantId: string; quotaKind: ConsumeQuotaInput["quotaKind"];
  reservationId: string; periodStart: number; actualTokens: number;
}): Promise<void> {
  if (!Number.isSafeInteger(input.actualTokens) || input.actualTokens < 0) throw new Error("无效实际用量");
  await withTenant(input.tenantId, tenantDb => tenantDb.transaction(async db => {
    await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`${input.tenantId}:${input.quotaKind}:${input.periodStart}`}))`);
    const [mirror] = await db.select().from(usageRecordsMirror).where(eq(usageRecordsMirror.id, input.reservationId)).for("update");
    if (!mirror || mirror.kind !== input.quotaKind) throw new Error("额度预留不存在");
    const updated = await db.update(tenantQuotas).set({
      usedValue: sql`greatest(0, ${tenantQuotas.usedValue} + ${input.actualTokens - mirror.totalTokens})`, updatedAt: Date.now(),
    }).where(and(eq(tenantQuotas.quotaKind, input.quotaKind), eq(tenantQuotas.periodStart, input.periodStart))).returning({ id: tenantQuotas.id });
    if (!updated.length) throw new Error("额度周期不存在");
    await db.update(usageRecordsMirror).set({ totalTokens: input.actualTokens }).where(eq(usageRecordsMirror.id, input.reservationId));
  }));
}

/**
 * LLM 调用结束后,把 token 数写到 public.usage_records。幂等(同 request_dedupe_key 不重复)。
 *
 * `estimated`:客户端中途断连时拿不到上游 usage 帧,只能按已回传内容估算(#330)。
 * 这类行必须被标记 —— 月底对账要能区分「实测」与「估算」,否则估算会冒充实际值。
 */
export async function recordUsage(
  input: ConsumeQuotaInput & { requestId?: string; estimated?: boolean },
): Promise<void> {
  const totalTokens = input.promptTokens + input.completionTokens;
  if (totalTokens <= 0) return;
  await getDb()
    .insert(usageRecords)
    .values({
      id: genId("usage"),
      userId: input.userId,
      tenantId: input.tenantId,
      profileId: input.profileId ?? null,
      model: input.model,
      kind: input.quotaKind,
      promptTokens: input.promptTokens,
      completionTokens: input.completionTokens,
      totalTokens,
      requestId: input.requestId ?? null,
      requestDedupeKey: input.requestDedupeKey,
      estimated: input.estimated ?? false,
    })
    .onConflictDoNothing({ target: usageRecords.requestDedupeKey });
}
