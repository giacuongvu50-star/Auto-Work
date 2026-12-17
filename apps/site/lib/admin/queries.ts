/**
 * M3 admin dashboard 数据查询(供 admin/dashboard page.tsx 服务端组件调用)
 *
 * 复用路径:同 query 也供 /api/v1/admin/* 路由用(refactor 后续 PR)。
 * v1:直连 PG,无权限检查(由调用方负责,M3 admin 鉴权在 page.tsx 顶部做)。
 */

import { sql, eq, and, desc, gte, lte, inArray, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { loadEntitlements, loadPlanActive, type Entitlements } from "@/lib/billing/entitlements";
import {
  alertOutbox,
  invoices,
  opsEvents,
  planOverrides,
  plans,
  privacyRequests,
  subscriptions,
  usageRecords,
  users,
} from "@/lib/db/schema";
import { channelAccounts } from "@/lib/db/tenantSchema";
import { cache } from "react";

/** `/admin/plans` 的一行(见 docs/30-plan-entitlements.md) */
export interface PlanEntitlementsView {
  id: string;
  displayName: string;
  priceCents: number;
  active: boolean;
  /** 生效值(代码基线 + 管理员覆写合并后) */
  effective: Entitlements;
  /** 当前处于「被覆写」状态的 field —— 页面要把它们标出来,否则看不出哪些改过 */
  overridden: string[];
  /** 完整变更历史(追加式表,倒序即最新在前) */
  history: Array<{
    id: string;
    field: string;
    value: unknown;
    reason: string | null;
    updatedByEmail: string;
    createdAt: Date;
  }>;
}

/**
 * 各档位的生效权益 + 覆写历史。
 *
 * 生效值**直接复用 `loadEntitlements`** —— 与校验路径(`assertCanCreate`)是同一个函数,
 * 页面看到的就是服务端实际用来拦的值,不会出现「界面写 5、实际按 3 拦」这类对不上。
 */
export async function getPlanEntitlements(): Promise<PlanEntitlementsView[]> {
  const db = getDb();
  const planRows = await db
    .select({
      id: plans.id,
      displayName: plans.displayName,
      priceCents: plans.priceCents,
      active: plans.active,
    })
    .from(plans)
    .orderBy(plans.priceCents);

  const overrideRows = await db
    .select()
    .from(planOverrides)
    .orderBy(desc(planOverrides.createdAt));

  return Promise.all(
    planRows.map(async (p) => {
      const effective = await loadEntitlements(p.id);
      const mine = overrideRows.filter((o) => o.planId === p.id);
      // 每个 field 只认最新一条:它不是 null 才算「当前处于覆写状态」
      const latestByField = new Map<string, (typeof mine)[number]>();
      for (const o of mine) if (!latestByField.has(o.field)) latestByField.set(o.field, o);

      return {
        ...p,
        // **生效的**在售状态(基线 + 覆写)—— 页面上显示和按钮文案都以此为准
        active: (await loadPlanActive(p.id)) ?? p.active,
        // `loadEntitlements` 只在**档位不存在**时返回 null,而 p 是刚从 plans 查出来的 ——
        // 理论上到不了这里。真到了(两次查询之间档位被删)也按全 0 渲染,让页面能出来:
        // 报错不如让人看见「这个档位现在是 0」。
        effective: effective ?? {
          maxProfiles: 0,
          maxAccounts: 0,
          monthlyPublishLimit: 0,
          imageDailyQuota: 0,
          videoDailyQuota: 0,
          taskImageRequestLimit:0,taskImageRepairLimit:0,taskVideoStartLimit:0,
        },
        overridden: [...latestByField.entries()]
          .filter(([, o]) => o.value !== null)
          .map(([field]) => field),
        history: mine.map((o) => ({
          id: o.id,
          field: o.field,
          value: o.value,
          reason: o.reason,
          updatedByEmail: o.updatedByEmail,
          createdAt: o.createdAt,
        })),
      };
    }),
  );
}

/** 24-A §7.1 + PR-A5:admin 看板总览 */
export interface MrrSummary {
  mrrCents: number;
  mrrCny: number;
  planBreakdown: Array<{ plan: string; count: number }>;
  newUsersThisMonth: number;
}

/** 当月 MRR(分)+ 套餐分布 + 本月新用户数 */
export async function getMrrSummary(): Promise<MrrSummary> {
  const db = getDb();
  const mrrRows = await db.execute(sql`
    SELECT COALESCE(SUM(p.price_cents), 0)::bigint AS mrr_cents
      FROM subscriptions s
      JOIN plans p ON p.id = s.plan_id
     WHERE s.status IN ('active', 'past_due')
  `);
  const mrrCents = Number(mrrRows.rows?.[0]?.mrr_cents ?? 0);

  const breakdown = await db
    .select({
      plan: subscriptions.planId,
      count: sql<number>`COUNT(*)::int`,
    })
    .from(subscriptions)
    .where(sql`${subscriptions.status} IN ('active', 'past_due')`)
    .groupBy(subscriptions.planId);

  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const newUsersRow = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(users)
    .where(gte(users.createdAt, monthStart));
  const newUsersThisMonth = newUsersRow[0]?.count ?? 0;

  return {
    mrrCents,
    mrrCny: mrrCents / 100,
    planBreakdown: breakdown,
    newUsersThisMonth,
  };
}

/** 24-A §7.1:最近 N 个用户(默认 20) */
export async function getRecentUsers(limit = 20) {
  const db = getDb();
  return db
    .select({
      id: users.id,
      email: users.email,
      plan: users.plan,
      subscriptionStatus: users.subscriptionStatus,
      createdAt: users.createdAt,
    })
    .from(users)
    .orderBy(sql`${users.createdAt} DESC`)
    .limit(limit);
}

/** 22- §9 + PR-A4:outbox 各状态计数 */
export interface OutboxStats {
  pending: number;
  sent: number;
  failed_permanent: number;
  refunded: number;  // 预留(payment.failed 等)
  oldestPending: Date | null;
  deliveryFailed: number;
  released: number;
}

export async function getOutboxStats(): Promise<OutboxStats> {
  const db = getDb();
  const rows = await db
    .select({ status: alertOutbox.status, count: sql<number>`COUNT(*)::int` })
    .from(alertOutbox)
    .groupBy(alertOutbox.status);

  const byStatus: Record<string, number> = {
    pending: 0, sent: 0, failed_permanent: 0, refunded: 0,
  };
  for (const r of rows) {
    byStatus[r.status] = (byStatus[r.status] ?? 0) + r.count;
  }

  // 最早 pending 行
  const oldest = await db.execute(sql`
    SELECT MIN(created_at) AS oldest
      FROM ${alertOutbox}
     WHERE status = 'pending'
  `);
  const oldestTs = (oldest.rows?.[0]?.oldest ?? null) as Date | string | null;
  const classified=await db.execute(sql`SELECT
    count(*) FILTER (WHERE status='failed_permanent' AND coalesce(last_error,'')<>'admin: clear-dedupe')::int AS delivery_failed,
    count(*) FILTER (WHERE status='failed_permanent' AND last_error='admin: clear-dedupe')::int AS released FROM ${alertOutbox}`);
  return {
    ...byStatus,
    oldestPending: oldestTs ? new Date(oldestTs) : null,
    deliveryFailed:Number(classified.rows[0]?.delivery_failed??0),
    released:Number(classified.rows[0]?.released??0),
  } as OutboxStats;
}

// ---------------------------------------------------------------------------
// 服务健康(issue #343)
// ---------------------------------------------------------------------------

/** 「最近」的口径。改这里同时会改页面上那行文案 —— 它们必须一致 */
export const OPS_HEALTH_WINDOW_HOURS = 24;

export interface OpsHealthEvent {
  kind: string;
  /** 最近一个时间窗内的次数(窗口大小见 opsEvents.ts 的 WINDOW_MS) */
  latestCount: number;
  latestWindow: Date;
  /** 最近一次发生的时间 */
  lastSeenAt: Date;
  /** 最近一次的字段摘录 —— 定位根因用(如 recordUsage_failed 的 err) */
  sampleDetail: Record<string, unknown> | null;
  /** 最近 `OPS_HEALTH_WINDOW_HOURS` 小时的总次数 */
  recentCount: number;
}

export interface OpsHealth {
  windowHours: number;
  /** 每个事件类型的最近状态,按最近发生时间倒序 */
  events: OpsHealthEvent[];
  /** 最近窗口内**有没有**发生过内部失败 —— 徽章用 */
  hasRecentFailure: boolean;
  /** 最近窗口内所有事件的总次数 */
  recentTotal: number;
}

/**
 * 读运维事件聚合表(issue #343)。
 *
 * 存在的意义就是回答一个问题:**「不用登服务器,能不能知道最近有没有内部失败」**。
 * 起点是 #333 —— 那次 `usage_records` 一行都没写进去过,潜伏很久,
 * 因为发现它的唯一途径是有人主动去 journald 里捞。
 *
 * 两条语义上的注意:
 * - **有事件 ≠ 服务挂了**:具体是 1 次抖动还是每笔都在失败,看 `latestCount` 与
 *   各窗口的分布。这里只如实呈现,不做「正常/异常」的黑白判断 ——
 *   一个会在 1 次抖动时就喊「服务异常」的指示灯,很快就会被无视。
 * - `kind` 直接透传自 `lib/opsLog.ts` 的事件名,两边**必须同名**。
 */
export async function getOpsHealth(): Promise<OpsHealth> {
  const db = getDb();
  // 一次查询拿两样东西:每个 kind 的**最新一行**(DISTINCT ON),以及最近窗口内的累计。
  // 分两次查也行,但这里没有理由多一个往返。
  const res = await db.execute(sql`
    WITH latest AS (
      SELECT DISTINCT ON (kind) kind, count, window_start, last_seen_at, sample_detail
        FROM ${opsEvents}
       ORDER BY kind, window_start DESC
    ),
    recent AS (
      SELECT kind, SUM(count)::int AS total
        FROM ${opsEvents}
       WHERE window_start >= now() - (${OPS_HEALTH_WINDOW_HOURS} || ' hours')::interval
       GROUP BY kind
    )
    SELECT l.kind,
           l.count          AS latest_count,
           l.window_start   AS latest_window,
           l.last_seen_at   AS last_seen_at,
           l.sample_detail  AS sample_detail,
           COALESCE(r.total, 0) AS recent_count
      FROM latest l
      LEFT JOIN recent r ON r.kind = l.kind
     ORDER BY l.last_seen_at DESC
  `);

  type Row = {
    kind: string;
    latest_count: number;
    latest_window: Date | string;
    last_seen_at: Date | string;
    sample_detail: Record<string, unknown> | null;
    recent_count: number;
  };

  const events: OpsHealthEvent[] = ((res.rows ?? []) as Row[]).map((r) => ({
    kind: r.kind,
    latestCount: Number(r.latest_count),
    latestWindow: new Date(r.latest_window),
    lastSeenAt: new Date(r.last_seen_at),
    sampleDetail: r.sample_detail ?? null,
    recentCount: Number(r.recent_count),
  }));

  const recentTotal = events.reduce((sum, e) => sum + e.recentCount, 0);
  return {
    windowHours: OPS_HEALTH_WINDOW_HOURS,
    events,
    hasRecentFailure: recentTotal > 0,
    recentTotal,
  };
}

/**
 * 24-A §7.1:当月 invoice 总数 + 已支付金额(分)
 *
 * 口径「当月」= `COALESCE(issued_at, created_at)` 落在本月(账单在月底出账,
 * issued_at 可能晚于 period_start,按出账时间算才符合看板上的「本月账单」)。
 */
export interface InvoiceStats {
  totalIssued: number;
  paidCount: number;
  draftCount: number;
  voidCount: number;
  paidAmountCents: number;
}

export async function getInvoiceStats(): Promise<InvoiceStats> {
  const db = getDb();
  // 注意:status 列在 Drizzle 推断里是 string(union);用 sql 写原生类型安全
  const rows = await db.execute(sql`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE status = 'paid')::int AS paid,
      COUNT(*) FILTER (WHERE status = 'draft')::int AS draft,
      COUNT(*) FILTER (WHERE status = 'void')::int AS void,
      COALESCE(SUM(total_cents) FILTER (WHERE status = 'paid'), 0)::bigint AS paid_cents
    FROM invoices
   WHERE COALESCE(issued_at, created_at) >= date_trunc('month', now())
  `);
  const r = (rows.rows?.[0] ?? {}) as {
    total?: number; paid?: number; draft?: number; void?: number; paid_cents?: number;
  };
  return {
    totalIssued: r.total ?? 0,
    paidCount: r.paid ?? 0,
    draftCount: r.draft ?? 0,
    voidCount: r.void ?? 0,
    paidAmountCents: Number(r.paid_cents ?? 0),
  };
}

// ============================================================
// 控制台列表页查询(/admin/users · /admin/users/[id] · /admin/billing · /admin/alerts)
// 与 /api/v1/admin/* 同口径,页面直接调这里,不必绕 HTTP(鉴权见 lib/admin/session.ts)。
// ============================================================

/** 用户列表一行(字段与 /api/v1/admin/users 返回保持一致) */
export interface AdminUserRow {
  id: string;
  email: string;
  plan: string;
  planRenewsAt: Date | null;
  subscriptionStatus: string;
  billingEmail: string | null;
  createdAt: Date;
}

export const USER_STATUS_FILTERS = ["active", "expiring", "past_due"] as const;
export type UserStatusFilter = (typeof USER_STATUS_FILTERS)[number];

/** 待人工处理的账号注销申请数量（用于控制台概览合规待办提醒） */
export async function getPendingPrivacyCount(): Promise<number> {
  const db = getDb();
  const rows = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(privacyRequests)
    .where(eq(privacyRequests.status, "requested"));
  return rows[0]?.count ?? 0;
}

/** 用户列表(plan + 订阅状态 + 邮箱搜索过滤 + 分页);total 用于翻页 */
export async function getUsersPage(
  opts: { plan?: string; status?: UserStatusFilter; query?: string; limit?: number; offset?: number } = {},
): Promise<{ items: AdminUserRow[]; total: number; limit: number; offset: number }> {
  const db = getDb();
  const limit = Math.min(2000, Math.max(1, opts.limit ?? 25));
  const now = new Date();
  const in7Days = new Date(now.getTime() + 7 * 86_400_000);
  const statusCond =
    opts.status === "active"
      ? eq(users.subscriptionStatus, "active")
      : opts.status === "past_due"
        ? eq(users.subscriptionStatus, "past_due")
        : opts.status === "expiring"
          ? and(
              inArray(users.subscriptionStatus, ["active", "past_due"]),
              gte(users.planRenewsAt, now),
              lte(users.planRenewsAt, in7Days),
            )
          : undefined;
  const filter = and(
    opts.plan ? eq(users.plan, opts.plan) : undefined,
    statusCond,
    opts.query ? sql`strpos(lower(${users.email}), lower(${opts.query})) > 0` : undefined,
  );

  // 先取总数:offset 必须按总数夹住 —— pg 把 OFFSET 当 int8 解析,超出 bigint
  // 范围会抛 `bigint out of range`,把整页打成 500(?page=1e18 就能触发)。
  const totalRows = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(users)
    .where(filter);
  const total = totalRows[0]?.count ?? 0;
  const lastPageOffset = Math.max(0, Math.ceil(total / limit) - 1) * limit;
  const offset = Math.min(Math.max(0, opts.offset ?? 0), lastPageOffset);

  const items = await db
    .select({
      id: users.id,
      email: users.email,
      plan: users.plan,
      planRenewsAt: users.planRenewsAt,
      subscriptionStatus: users.subscriptionStatus,
      billingEmail: users.billingEmail,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(filter)
    .orderBy(sql`${users.createdAt} DESC`)
    .limit(limit)
    .offset(offset);

  return { items, total, limit, offset };
}

/** plan 选项(改 plan 表单用) */
export async function getPlanOptions() {
  return getDb()
    .select({
      id: plans.id,
      displayName: plans.displayName,
      priceCents: plans.priceCents,
      currency: plans.currency,
    })
    .from(plans)
    .where(eq(plans.active, true))
    .orderBy(sql`${plans.priceCents} ASC`);
}

/** 用户详情:用户 + 最近订阅 + 本月用量 + 最近账单;用户不存在返回 null */
export async function getUserDetail(id: string) {
  const db = getDb();
  // 逐列取,不要 select() 整行 —— 否则 password_hash / stripe_customer_id 会被读进
  // 服务端渲染的作用域,页面用不到,少一份外泄面。
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      plan: users.plan,
      planRenewsAt: users.planRenewsAt,
      billingEmail: users.billingEmail,
      subscriptionStatus: users.subscriptionStatus,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  const user = rows[0];
  if (!user) return null;

  const subs = await db
    .select({
      id: subscriptions.id,
      planId: subscriptions.planId,
      status: subscriptions.status,
      currentPeriodStart: subscriptions.currentPeriodStart,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
      cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd,
      createdAt: subscriptions.createdAt,
    })
    .from(subscriptions)
    .where(eq(subscriptions.userId, id))
    .orderBy(sql`${subscriptions.createdAt} DESC`)
    .limit(5);

  // 本月用量按 kind 聚合。月份边界取 **UTC** 自然月,与配额周期对齐:
  // 卡用户的是 tenant_quotas(period 由 plansData.currentPeriodRange 按 UTC 算),
  // 用会话时区的 date_trunc('month', now()) 会在月初几小时对不上,管理员据此
  // 看到的占比与用户实际被拦的情况会不一致。
  const usage = await db
    .select({
      kind: usageRecords.kind,
      totalTokens: sql<number>`COALESCE(SUM(${usageRecords.totalTokens}), 0)::int`,
      calls: sql<number>`COUNT(*)::int`,
    })
    .from(usageRecords)
    .where(
      and(
        eq(usageRecords.userId, id),
        sql`${usageRecords.occurredAt} >= (date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`,
      ),
    )
    .groupBy(usageRecords.kind);

  const inv = await db
    .select({
      id: invoices.id,
      periodStart: invoices.periodStart,
      periodEnd: invoices.periodEnd,
      totalCents: invoices.totalCents,
      status: invoices.status,
      issuedAt: invoices.issuedAt,
      paidAt: invoices.paidAt,
    })
    .from(invoices)
    .where(eq(invoices.userId, id))
    .orderBy(sql`${invoices.periodStart} DESC`)
    .limit(10);

  // 当前档位元数据(拿 monthlyQuota 展示「本月用量 / 配额上限」)
  const planRows = await db
    .select({
      id: plans.id,
      displayName: plans.displayName,
      priceCents: plans.priceCents,
      monthlyQuota: plans.monthlyQuota,
      overagePolicy: plans.overagePolicy,
    })
    .from(plans)
    .where(eq(plans.id, user.plan))
    .limit(1);

  return { user, plan: planRows[0] ?? null, subscriptions: subs, usageThisMonth: usage, invoices: inv };
}

/** 账单列表(status 过滤 + 带用户邮箱) */
export async function getInvoices(opts: { status?: string; limit?: number } = {}) {
  const db = getDb();
  const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
  const filter = opts.status ? eq(invoices.status, opts.status) : undefined;

  return db
    .select({
      id: invoices.id,
      userId: invoices.userId,
      email: users.email,
      periodStart: invoices.periodStart,
      periodEnd: invoices.periodEnd,
      subtotalCents: invoices.subtotalCents,
      overageCents: invoices.overageCents,
      totalCents: invoices.totalCents,
      status: invoices.status,
      issuedAt: invoices.issuedAt,
      paidAt: invoices.paidAt,
    })
    .from(invoices)
    .innerJoin(users, eq(users.id, invoices.userId))
    .where(filter)
    .orderBy(sql`${invoices.periodStart} DESC`)
    .limit(limit);
}

/** outbox 合法状态(与 alert_outbox CHECK 约束一致) */
export type OutboxStatus = "pending" | "sent" | "failed_permanent";

export const OUTBOX_STATUSES: readonly OutboxStatus[] = [
  "pending",
  "sent",
  "failed_permanent",
];

/** outbox 列表;dedupeKey 从 template_vars 提出来,供「清 dedupe」表单预填 */
export async function getOutboxRows(opts: { status: OutboxStatus; limit?: number }) {
  const db = getDb();
  const limit = Math.min(200, Math.max(1, opts.limit ?? 50));

  return db
    .select({
      id: alertOutbox.id,
      tenantId: alertOutbox.tenantId,
      eventType: alertOutbox.eventType,
      templateKey: alertOutbox.templateKey,
      recipientEmail: alertOutbox.recipientEmail,
      status: alertOutbox.status,
      attempts: alertOutbox.attempts,
      nextAttemptAt: alertOutbox.nextAttemptAt,
      lastError: alertOutbox.lastError,
      sentAt: alertOutbox.sentAt,
      createdAt: alertOutbox.createdAt,
      dedupeKey: sql<string | null>`${alertOutbox.templateVars}->>'dedupeKey'`,
    })
    .from(alertOutbox)
    .where(eq(alertOutbox.status, opts.status))
    .orderBy(sql`${alertOutbox.createdAt} DESC`)
    .limit(limit);
}

// ============================================================
// 渠道账号健康度(27-D §12.2 验收:「任一渠道异常在 admin 面板可见」)
// ============================================================

/** 一条异常渠道账号(足够运营定位到「哪个用户的哪个渠道账号挂了」) */
export interface ChannelAccountIssue {
  /** users.id(带横线的 uuid)—— 页面用它跳用户详情 */
  userId: string;
  /** 租户 schema 名去掉 tenant_ 前缀(32 位十六进制,展示用) */
  tenantId: string;
  email: string | null;
  profileId: string;
  /** channel_accounts(官方 API 渠道)还是 media_accounts(CDP 自动化渠道) */
  source: "channel" | "media";
  channel: string;
  displayName: string;
  autoDisabled: boolean;
  consecutiveFailures: number;
  /** 官方 API 渠道:token 已过期或 7 天内到期 */
  tokenExpiring: boolean;
}

export interface ChannelHealth {
  /** 按渠道汇总(总数 / 已停用 / 连续失败) */
  byChannel: Array<{ channel: string; total: number; autoDisabled: number; failing: number }>;
  issues: ChannelAccountIssue[];
  /** 读不到的租户 schema(权限 / 半迁移状态)—— 非空时页面上要标「统计不完整」 */
  failedSchemas: string[];
}

/**
 * 跨租户聚合渠道账号健康度。
 *
 * 为什么用 fan-out 而不是 public 汇总表:`channel_accounts` / `media_accounts` 都在
 * **租户 schema** 里,建汇总表就得让所有写路径同步维护 + 回填历史数据;而这是只读的
 * 运营视图,单机单库、租户量级不大,一次 fan-out(先从 information_schema 找出租户
 * schema,再逐个查)足够。租户规模上去后再换物化视图。
 *
 * 「异常」口径(与用户侧 UI 一致):
 *   - `auto_disabled = true` —— 用户侧显示「已自动停用」,必须让人看到;
 *   - `consecutive_failures >= 3` —— 还没到停用阈值,但已经在连续失败;
 *   - 官方 API 渠道的 `token_expires_at` 已过期或 7 天内到期(CDP 渠道无此字段)。
 */
async function queryChannelHealth(): Promise<ChannelHealth> {
  const db = getDb();

  const tables = await db.execute(sql`
    SELECT table_schema, table_name
      FROM information_schema.tables
     WHERE table_name IN ('channel_accounts', 'media_accounts')
       AND table_schema LIKE 'tenant\_%'
     ORDER BY table_schema, table_name
  `);

  const tokenDeadline = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const accounts: Array<Omit<ChannelAccountIssue, "email">> = [];
  const failedSchemas: string[] = [];

  for (const row of (tables.rows ?? []) as Array<{ table_schema: string; table_name: string }>) {
    const schema = String(row.table_schema);
    const table = String(row.table_name);
    // 防御:只认合法的租户 schema 名(下面要把它拼进标识符,不能放任意字符串过去)。
    // information_schema 的内容理论上不可控于外部输入,但拼标识符的地方一律先校验。
    if (!/^tenant_[0-9a-f]{32}$/.test(schema)) {
      failedSchemas.push(schema);
      continue;
    }
    const isChannelAccounts = table === "channel_accounts";
    try {
      const r = await db.execute(
        sql.raw(`
          SELECT '${isChannelAccounts ? "channel" : "media"}' AS source,
                 channel, display_name, profile_id, auto_disabled, consecutive_failures,
                 ${isChannelAccounts ? "token_expires_at" : "NULL::bigint"} AS token_expires_at
            FROM "${schema}"."${isChannelAccounts ? "channel_accounts" : "media_accounts"}"
        `),
      );
      for (const a of (r.rows ?? []) as Array<Record<string, unknown>>) {
        const tokenExpiresAt = a.token_expires_at === null || a.token_expires_at === undefined
          ? null
          : Number(a.token_expires_at);
        const hex = schema.replace(/^tenant_/, "");
        accounts.push({
          userId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
          tenantId: hex,
          profileId: String(a.profile_id ?? ""),
          source: isChannelAccounts ? "channel" : "media",
          channel: String(a.channel ?? ""),
          displayName: String(a.display_name ?? ""),
          autoDisabled: Boolean(a.auto_disabled),
          consecutiveFailures: Number(a.consecutive_failures ?? 0),
          tokenExpiring: tokenExpiresAt !== null && tokenExpiresAt < tokenDeadline,
        });
      }
    } catch (err) {
      console.error(`[admin] 读租户 schema ${schema} 的 ${table} 失败:`, err);
      failedSchemas.push(schema);
    }
  }

  // 按渠道汇总
  const byChannelMap = new Map<string, { total: number; autoDisabled: number; failing: number }>();
  for (const a of accounts) {
    const cur = byChannelMap.get(a.channel) ?? { total: 0, autoDisabled: 0, failing: 0 };
    cur.total += 1;
    if (a.autoDisabled) cur.autoDisabled += 1;
    if (a.consecutiveFailures >= 3) cur.failing += 1;
    byChannelMap.set(a.channel, cur);
  }

  const issues = accounts.filter(
    (a) => a.autoDisabled || a.consecutiveFailures >= 3 || a.tokenExpiring,
  );

  // 补用户邮箱:tenant_<uuid 去横线> → users.id(只查异常账号涉及的用户)
  const emails = new Map<string, string | null>();
  const userIds = Array.from(new Set(issues.map((i) => i.userId)));
  if (userIds.length > 0) {
    const userRows = await db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(inArray(users.id, userIds));
    for (const u of userRows) {
      emails.set(u.id, u.email);
    }
  }

  return {
    byChannel: Array.from(byChannelMap.entries())
      .map(([channel, v]) => ({ channel, ...v }))
      .sort((a, b) => b.total - a.total),
    issues: issues
      .map((i) => ({ ...i, email: emails.get(i.userId) ?? null }))
      .sort((a, b) => Number(b.autoDisabled) - Number(a.autoDisabled) || b.consecutiveFailures - a.consecutiveFailures),
    failedSchemas,
  };
}

/** 同一渲染请求内共用跨租户扫描；不会跨请求缓存状态。 */
export const getChannelHealth = cache(queryChannelHealth);
