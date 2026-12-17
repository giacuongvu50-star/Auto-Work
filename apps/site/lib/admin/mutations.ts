/**
 * 控制台写操作(纯服务端逻辑:不管 HTTP、不做鉴权,由调用方负责)。
 *
 * 调用方:
 * - Server Action(`lib/admin/actions.ts`):cookie 会话鉴权,给控制台页面用;
 * - 告警重试已与管理 API 共用 `lib/alerts/retry.ts`，其余服务按各自路由调用。
 *
 * 语义与既有路由保持一致(users/[id]/plan · alerts/outbox/[id]/retry · alerts/clear-dedupe ·
 * billing/trigger-monthly-close)需保持一致；未共用的服务改动须同时核对 API。
 */

import { and, eq, sql } from "drizzle-orm";
import { genId } from "@gravity/core";
import { ACTIVE_FIELD, ENTITLEMENT_FIELDS } from "@/lib/billing/entitlements";
import { ACTIVE_PLAN_IDS, PLANS_SEED } from "@/lib/billing/plansData";
import { getDb } from "@/lib/db/client";
import { alertOutbox, planOverrides, plans, users } from "@/lib/db/schema";

/** 失败时带一个稳定的 code,供 Server Action 拼查询串 —— 页面对 code 做白名单,
 *  不把 error 文案直接透传到 URL / 页面(否则构造链接能伪造提示)。 */
export type WriteResult = { ok: true } | { ok: false; error: string; code: string };
export type ClearDedupeResult = { ok: true; cleared: number } | { ok: false; error: string };
export type MonthlyCloseResult =
  | { ok: true; summary: string }
  | { ok: false; error: string; code: "no_secret" | "upstream" };

/** 合法档位从 PLANS_SEED 派生(加档位时不用改这里)。
 *  用 ACTIVE_PLAN_IDS 而不是"全部":下架档位不该再能被设给用户。 */
const VALID_PLANS = ACTIVE_PLAN_IDS;

/**
 * **全部**已知档位(含已下架的),只给「改档位定义」用。
 *
 * 与 `VALID_PLANS` 的区别:`VALID_PLANS` 管的是「能不能把**用户**设到这个档位」——
 * 下架的不行;这里管的是「能不能改**档位本身**」—— 已下架的更要能改,否则没法重新上架。
 */
const ALL_KNOWN_PLAN_IDS: readonly string[] = PLANS_SEED.map((p) => p.id);

/**
 * 改用户 plan(补偿 / 客服介入)。
 * 只改 `users.plan`;`tenant_quotas.limit_value` 由下次 consumeQuota 调用按新 plan 自动同步。
 */
export async function setUserPlan(userId: string, plan: string): Promise<WriteResult> {
  if (!VALID_PLANS.includes(plan)) {
    return { ok: false, error: `plan 必须是:${VALID_PLANS.join(" / ")}`, code: "invalid" };
  }
  const db = getDb();

  const planRows = await db
    .select({ id: plans.id })
    .from(plans)
    .where(eq(plans.id, plan))
    .limit(1);
  if (planRows.length === 0) {
    return { ok: false, error: `plans 表里没有档位 ${plan}`, code: "invalid" };
  }

  const updated = await db
    .update(users)
    .set({ plan })
    .where(eq(users.id, userId))
    .returning({ id: users.id });
  if (updated.length === 0) {
    return { ok: false, error: "用户不存在", code: "missing" };
  }
  return { ok: true };
}

export { retryOutboxRow, retryFailedOutboxBatch } from "@/lib/alerts/retry";

/**
 * 清 dedupeKey:把同 (tenant, template, dedupeKey) 的行置为 failed_permanent,
 * 让 partial unique index(pending/sent)不再阻塞同 dedupeKey 的新事件写入。
 * 与 /api/v1/admin/alerts/clear-dedupe 一致:不按 status 过滤,重复执行是幂等的。
 */
export async function clearOutboxDedupe(
  tenantId: string,
  templateKey: string,
  dedupeKey: string,
): Promise<ClearDedupeResult> {
  const db = getDb();
  const updated = await db
    .update(alertOutbox)
    .set({ status: "failed_permanent", lastError: "admin: clear-dedupe", updatedAt: new Date() })
    .where(
      and(
        eq(alertOutbox.tenantId, tenantId),
        eq(alertOutbox.templateKey, templateKey),
        sql`${alertOutbox.templateVars}->>'dedupeKey' = ${dedupeKey}`,
      ),
    )
    .returning({ id: alertOutbox.id });

  return { ok: true, cleared: updated.length };
}

/**
 * 手动触发月底出账 —— 复用 cron 路由(systemd 定时器打的是同一个端点),
 * 不把出账逻辑抄第二份。需要服务端配了 CRON_SECRET。
 */
export async function triggerMonthlyClose(): Promise<MonthlyCloseResult> {
  const secret = process.env.CRON_SECRET ?? "";
  if (!secret) {
    return {
      ok: false,
      error: "服务端未配置 CRON_SECRET,无法触发出账",
      code: "no_secret",
    };
  }
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://127.0.0.1:3000";

  try {
    const res = await fetch(`${baseUrl}/api/v1/cron/monthly-close`, {
      method: "POST",
      headers: { "x-cron-secret": secret },
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const reason = typeof body.error === "string" ? body.error : `HTTP ${res.status}`;
      return { ok: false, error: `出账失败:${reason}`, code: "upstream" };
    }

    const num = (k: string) => (typeof body[k] === "number" ? (body[k] as number) : 0);
    return {
      ok: true,
      summary: `候选订阅 ${num("candidates")} 个 · 新出账单 ${num("created")} 张 · 跳过重复 ${num(
        "skippedDuplicate",
      )} 张 · 续期 ${num("renewed")} 个`,
    };
  } catch (err) {
    console.error("[admin/mutations] triggerMonthlyClose", err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      code: "upstream",
    };
  }
}

/**
 * 覆写某个档位的某项权益(`/admin/plans`)。
 *
 * **追加式**:插一行,从不 UPDATE。带来两件事 ——
 * - 审计历史天然就有(按 created_at 倒序即完整变更史),不用另建历史表;
 * - 「恢复默认」也留痕:`value = null` 表示回到代码 seed 值,而不是把历史抹掉。
 *
 * 生效值由 `lib/billing/entitlements.ts` 在**读取时**合并(`plans.entitlements` 打底,
 * 每个 field 取最新一条覆写);这里只负责写。分成两张表而不是就地改 `plans`,是因为
 * `seedPlans()` 每次启动都 upsert —— 就地改会被下次启动覆盖回去。
 */
export async function setPlanOverride(input: {
  planId: string;
  field: string;
  /** null = 撤销覆写,回到代码 seed 值 */
  value: number | boolean | null;
  reason?: string;
}): Promise<WriteResult> {
  // 能改的是**全部已知档位**(含已下架的)—— 这正是「把下架的档位重新上架」要用的。
  // 不能复用 VALID_PLANS(ACTIVE_PLAN_IDS):那样已下架的档位就再也改不动了。
  if (!ALL_KNOWN_PLAN_IDS.includes(input.planId)) {
    return {
      ok: false,
      error: `未知档位:${input.planId}(可选:${ALL_KNOWN_PLAN_IDS.join(" / ")})`,
      code: "invalid",
    };
  }

  const isActiveField = input.field === ACTIVE_FIELD;
  if (!isActiveField && !ENTITLEMENT_FIELDS.includes(input.field)) {
    return { ok: false, error: `未知的档位字段:${input.field}`, code: "invalid" };
  }
  if (isActiveField) {
    if (input.value !== null && typeof input.value !== "boolean") {
      return { ok: false, error: "在售状态必须是布尔值", code: "invalid" };
    }
  } else if (
    // 权益是「能建多少个」:负数、小数、以及大到离谱的值都没有意义。
    // 上界 100 万只是防手滑多打几个 0,不是产品约束。
    input.value !== null &&
    (typeof input.value !== "number" ||
      !Number.isInteger(input.value) ||
      input.value < 0 ||
      input.value > 1_000_000)
  ) {
    return { ok: false, error: "数值必须是不小于 0 的整数", code: "invalid" };
  }

  await getDb()
    .insert(planOverrides)
    .values({
      id: genId("ppo"),
      planId: input.planId,
      field: input.field,
      value: input.value,
      reason: input.reason?.trim() || null,
      // 控制台页面走的是**单人账号**(ADMIN_ACCOUNT),拿不到 users 邮箱 —— 先存账号标识。
      // 将来控制台接上 users.role 之后应换成邮箱;字段名是 updated_by_email,语义是「操作者」。
      updatedByEmail: process.env.ADMIN_ACCOUNT ?? "admin",
    });
  return { ok: true };
}
