import { sql } from "drizzle-orm";
import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import type { IndustryTemplate } from "@/lib/templates/registry";

export const adminAuditEvents = pgTable("admin_audit_events", {
  id: text("id").primaryKey().default(sql`gen_random_uuid()::text`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  actor: text("actor").notNull(), action: text("action").notNull(), target: text("target").notNull(),
  outcome: text("outcome").notNull(), requestId: text("request_id").notNull(),
  beforeData: jsonb("before_data"), afterData: jsonb("after_data"),
}, (table) => [index("admin_audit_events_time_idx").on(table.createdAt, table.id), index("admin_audit_events_request_idx").on(table.requestId)]);

/** Browser console sessions, separate from application bearer sessions (0015). */
export const adminConsoleSessions = pgTable("admin_console_sessions", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  account: text("account").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  deviceLabel: text("device_label").notNull().default("设备未知"),
  sourceLabel: text("source_label").notNull().default("来源未知"),
  verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("admin_console_sessions_expiry_idx").on(table.expiresAt)]);

/**
 * 官网内容(公告 / 版本 / 下载链接)。单行表,id 恒为 1,管理后台 upsert。
 * DDL 与 db/migrations/*.sql 保持一致,改动必须同步(见技术方案 §3.9)。
 */
export const siteContent = pgTable("site_content", {
  id: smallint("id").primaryKey(),
  announcement: text("announcement").notNull().default(""),
  version: text("version").notNull().default("0.1.0"),
  downloadWinUrl: text("download_win_url").notNull().default(""),
  downloadMacUrl: text("download_mac_url").notNull().default(""),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 账号(public schema)。passwordHash 为 scrypt 哈希,见 lib/auth/password.ts */
export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  // ---- M3 商业化扩展(0003_billing.sql)----
  plan: text("plan").notNull().default("free"),
  planRenewsAt: timestamp("plan_renews_at", { withTimezone: true }),
  billingEmail: text("billing_email"),
  subscriptionStatus: text("subscription_status").notNull().default("inactive"),
  stripeCustomerId: text("stripe_customer_id"),
  // ---- 管理员角色(0009_plan_entitlements.sql)----
  /**
   * 能不能进后台。`'user' | 'admin' | 'owner'`。
   * Owner 由受信部署人员按固定账号 ID 显式授予，邮箱白名单不再授权。只有 owner 能改
   * 别人的 role / canWrite(见 lib/admin/requireWrite.ts)。
   */
  role: text("role").notNull().default("user"),
  /**
   * 能不能**改**。默认 false = **只读**:进得了后台、看得到数据,但所有写操作都被拒。
   * 「被 Owner 授权的管理者」= `canWrite: true`。
   */
  canWrite: boolean("can_write").notNull().default(false),
});

/** 会话(public schema)。tokenHash 为 SHA-256,原始令牌不落库 */
export const sessions = pgTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

// ---- M3 商业化:计费 + 配额 + 用量计量(配套 docs/24-cloud-llm-proxy-and-billing.md §5.2)----

/**
 * 档位元数据。`monthly_quota` 形如 `{ llm_flash_tokens: 1_000_000, llm_pro_tokens: 200_000 }`。
 * seed 由 `seedPlans()` 在 Next.js 启动 hook 写入(24-A §6.1.1~6.1.3 推荐值)。
 */
export const plans = pgTable("plans", {
  id: text("id").primaryKey(),
  displayName: text("display_name").notNull(),
  priceCents: integer("price_cents").notNull(),
  currency: text("currency").notNull().default("CNY"),
  monthlyQuota: jsonb("monthly_quota").notNull(),
  /**
   * 档位权益**基线值**(2026-09-21,见 docs/30-plan-entitlements.md):
   * `{ maxProfiles, maxAccounts, monthlyPublishLimit }`。
   *
   * 与 monthlyQuota 并存、不互相替代:token 配额是**成本护栏**,权益是**产品边界**。
   * 管理员改的**覆写值**在 planOverrides 表,读取时要合并(见 lib/billing/entitlements.ts)。
   */
  entitlements: jsonb("entitlements").notNull().default({}),
  overagePolicy: text("overage_policy").notNull().default("hard_limit"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * 档位权益的**管理员覆写**(2026-09-21,见 docs/30-plan-entitlements.md)。
 *
 * **追加式**:每次修改插一行、不 UPDATE —— 审计历史天然就有(按 created_at 倒序即完整
 * 变更史),「恢复默认」也留痕(`value = null` 表示回到代码 seed 值)。
 * 生效值 = `plans.entitlements` 打底 + 每个 (plan_id, field) 最新一条覆写。
 *
 * 不给 `updatedByEmail` 设外键:追加式记录要能在用户注销后独立存活(与 usageRecords
 * 同风格),所以冗余存邮箱 —— 追人靠邮箱,不靠一行可能已经不存在的 users 记录。
 *
 * 注:实际索引是 `(plan_id, field, created_at DESC)`(见 0009 迁移),drizzle 的
 * index 定义不表达排序方向,两侧无需逐字一致。
 */
export const planOverrides = pgTable(
  "plan_overrides",
  {
    id: text("id").primaryKey(),
    planId: text("plan_id").notNull(),
    field: text("field").notNull(),
    /** null = 撤销覆写,回到代码 seed 值 */
    value: jsonb("value"),
    reason: text("reason"),
    updatedByEmail: text("updated_by_email").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_plan_overrides_lookup").on(t.planId, t.field, t.createdAt)],
);

/** 订阅实例(per user × per plan)。`status` 流转:pending → active → past_due/canceled/expired */
export const subscriptions = pgTable(
  "subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    planId: text("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("pending"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    currentPeriodStart: timestamp("current_period_start", { withTimezone: true }).notNull().defaultNow(),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }).notNull(),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_subscriptions_user_status").on(t.userId, t.status),
    index("idx_subscriptions_period_end").on(t.currentPeriodEnd),
  ],
);

/** 支付意图(预下单 → 回调)。`provider_intent_id` 是平台侧 prepay_id,用于幂等。 */
export const paymentIntents = pgTable(
  "payment_intents",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    planId: text("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "restrict" }),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("CNY"),
    provider: text("provider").notNull(),
    providerIntentId: text("provider_intent_id"),
    status: text("status").notNull().default("pending"),
    failureReason: text("failure_reason"),
    succeededAt: timestamp("succeeded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("uniq_payment_intents_provider").on(t.provider, t.providerIntentId),
    index("idx_payment_intents_user_status").on(t.userId, t.status, t.createdAt),
  ],
);

/** 月度账单。月底 cron 自动生成 draft → issued → paid。`subscription_id` SET NULL:订阅删除后账单保留 */
export const invoices = pgTable(
  "invoices",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    subscriptionId: text("subscription_id").references(() => subscriptions.id, {
      onDelete: "set null",
    }),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    subtotalCents: integer("subtotal_cents").notNull().default(0),
    overageCents: integer("overage_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull(),
    currency: text("currency").notNull().default("CNY"),
    status: text("status").notNull().default("draft"),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    invoicePdfUrl: text("invoice_pdf_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_invoices_user_period").on(t.userId, t.periodStart),
    index("idx_invoices_status").on(t.status, t.periodEnd),
  ],
);

/**
 * 用量计量权威表(public)。每次 LLM 代理调用落一行,服务端**自己数 token**,
 * 客户端禁止上报 prompt_tokens / completion_tokens(防刷,见 24-A §7.4)。
 * `request_dedupe_key` 用于幂等(见下方 uniqueIndex)。⚠️ 它**不能**建成部分索引:PG 不接受
 * 部分索引用作 `ON CONFLICT` 的 arbiter,建错了会让插入全部失败(0008 迁移修的就是这个)。
 */
export const usageRecords = pgTable(
  "usage_records",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tenantId: text("tenant_id").notNull(),
    profileId: text("profile_id"),
    model: text("model").notNull(),
    kind: text("kind").notNull(),
    promptTokens: integer("prompt_tokens").notNull(),
    completionTokens: integer("completion_tokens").notNull(),
    totalTokens: integer("total_tokens").notNull(),
    requestId: text("request_id"),
    requestDedupeKey: text("request_dedupe_key"),
    /** true = 客户端中途断连、没等到上游 usage 帧,按已回传内容估算(见 docs/24 §5.5) */
    estimated: boolean("estimated").notNull().default(false),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_usage_records_user_occurred").on(t.userId, t.occurredAt),
    index("idx_usage_records_tenant_occurred").on(t.tenantId, t.occurredAt),
    // 必须是**非部分**唯一索引:`recordUsage` 的 ON CONFLICT (request_dedupe_key) 要它当
    // arbiter,而 PG 不接受部分索引(0003 建的就是部分的,导致插入全部失败 —— 见 0008 迁移)
    uniqueIndex("idx_usage_records_dedupe").on(t.requestDedupeKey),
  ],
);

// ---- 告警中心:outbox 队列(配套 docs/22-server-side-cron-and-email-alerts.md §3.3)----

/**
 * 告警邮件 outbox,跨租户,public schema。
 * drain worker(`gravity-cron-drain-alerts.timer`)每 1 分钟扫 `status='pending' AND
 * next_attempt_at <= now()` 走 Resend API 发送,失败按 22- §7.2 退避表重试。
 * `template_vars->>'dedupeKey'` 是事件层 dedupeKey,同 tenant+template+dedupeKey
 * 唯一(partial unique index)防重复发同事件。
 */
export const alertOutbox = pgTable(
  "alert_outbox",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    eventId: text("event_id"),
    eventType: text("event_type").notNull(),
    channel: text("channel").notNull().default("email"),
    recipientEmail: text("recipient_email").notNull(),
    templateKey: text("template_key").notNull(),
    templateVars: jsonb("template_vars").notNull(),
    status: text("status").notNull().default("pending"),
    claimToken: text("claim_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    firstAttemptAt: timestamp("first_attempt_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_alert_outbox_pending").on(t.status, t.nextAttemptAt),
    index("idx_alert_outbox_tenant").on(t.tenantId, t.createdAt),
  ],
);

/**
 * 运维事件聚合(issue #343)—— 内部失败的「信号」。
 *
 * 「不该让请求失败、只能落日志」的那些错误按 **(kind, window_start)** 聚合落在这里,
 * admin 控制台读它。逐条落会把表灌满 —— 而那正是最需要看清全貌的时候。
 *
 * ⚠️ `uq_ops_events_kind_window` 必须是**普通**唯一索引:写入侧靠
 * `ON CONFLICT (kind, window_start) DO UPDATE` 做累加,而 PostgreSQL 不接受
 * **部分**索引用作 ON CONFLICT 的 arbiter —— 给它加 WHERE 会让聚合静默失效。
 * 这正是 issue #333 的根因(那次表现在是 0 行),别再踩。
 */
export const opsEvents = pgTable(
  "ops_events",
  {
    id: text("id").primaryKey(),
    /** 事件名,与 `lib/opsLog.ts` 的 `[ops]` 事件名一致。改名字 = 历史断成两种,别改 */
    kind: text("kind").notNull(),
    /** 该时间窗内累计次数。同窗口再失败是 +1,不是新增行 */
    count: integer("count").notNull().default(0),
    /** 时间窗起点(按分钟取整),与 kind 一起构成唯一键 */
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    /** 最近一次的字段摘录(定位根因用),不参与聚合 */
    sampleDetail: jsonb("sample_detail"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // 给 ON CONFLICT 用的,不能是部分索引(见上面注释)
    uniqueIndex("uq_ops_events_kind_window").on(t.kind, t.windowStart),
    index("idx_ops_events_window").on(t.windowStart),
  ],
);

// ---- 桌面端更新分发(配套 docs/29-desktop-update-distribution.md §6)----

/**
 * 桌面端发布记录(public,跨租户)。每个「版本 × 平台 × 架构」一行。
 *
 * 包体本体放在服务器磁盘(`/var/gravity/releases/<version>/<platform>/`),由 Caddy
 * 直接托管;这张表只登记元数据。客户端只认「我们自己的更新源」—— 包体将来从磁盘换成
 * 对象存储 / CDN 时,客户端零改动。
 *
 * `sha512` 必须是**上传后实测**的值(登记接口自己算),不采信 CI 自报 —— 它是
 * electron-updater 校验包体完整性的唯一依据。
 */
export const desktopReleases = pgTable(
  "desktop_releases",
  {
    id: text("id").primaryKey(),
    version: text("version").notNull(),
    /** mac | win | linux */
    platform: text("platform").notNull(),
    /** x64 | arm64 | universal */
    arch: text("arch").notNull(),
    channel: text("channel").notNull().default("latest"),
    filename: text("filename").notNull(),
    filePath: text("file_path").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha512: text("sha512").notNull(),
    /** draft(待下发)| active(已下发)| paused(已暂停)| superseded(被新版本取代) */
    status: text("status").notNull().default("draft"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    releasedBy: text("released_by"),
  },
  (t) => [
    index("idx_desktop_releases_status").on(t.channel, t.platform, t.status),
    index("idx_desktop_releases_version").on(t.version, t.platform, t.arch),
  ],
);

/** 更新策略(单行,id 恒为 1):强制更新的最低可用版本 */
export const desktopUpdatePolicy = pgTable("desktop_update_policy", {
  id: smallint("id").primaryKey(),
  minimumSupportedVersion: text("minimum_supported_version").notNull().default("0.0.0"),
  /** hard = 低于最低版本直接阻断主流程;soft = 只提示可跳过 */
  enforce: text("enforce").notNull().default("hard"),
  message: text("message").notNull().default(""),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---- M3 行业模板库(配套 docs/25-multi-profile-build-and-templates.md §7.2)----

/** 行业模板主表(public,跨租户)。客户端 API 拉取,seed 启动 hook 写入。 */
export const industryTemplates = pgTable(
  "industry_templates",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    displayName: text("display_name").notNull(),
    description: text("description").notNull(),
    line: text("line").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    payload: jsonb("payload").$type<IndustryTemplate>().notNull(),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_industry_templates_line").on(t.line)],
);

/** seed hook 留痕(启动 seed 写入,失败排查用)。 */
export const templatesSeedLog = pgTable(
  "templates_seed_log",
  {
    id: text("id").primaryKey(),
    triggeredBy: text("triggered_by").notNull(),
    slug: text("slug").notNull(),
    action: text("action").notNull(),
    fromVersion: integer("from_version"),
    toVersion: integer("to_version"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_templates_seed_log_created").on(t.createdAt)],
);

/** 人工注销申请，只表示申请状态，不表示账号或数据已删除。 */
export const privacyRequests = pgTable("privacy_requests", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().unique().references(() => users.id, {onDelete:"cascade"}),
  status: text("status").notNull().default("requested"),
  createdAt: timestamp("created_at", {withTimezone:true}).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", {withTimezone:true}).notNull().defaultNow(),
}, t => [index("idx_privacy_requests_status").on(t.status,t.updatedAt)]);

/** Platform AI credentials are encrypted; never include keyEncrypted in API DTOs or audit snapshots. */
export const aiServiceConfigs = pgTable('ai_service_configs', {
 id:text('id').primaryKey(), enabled:boolean('enabled').notNull().default(false),baseUrl:text('base_url').notNull(),
 keyEncrypted:text('key_encrypted').notNull(),revision:integer('revision').notNull().default(1),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
});
export const aiMediaRequests = pgTable('ai_media_requests', {
 id:text('id').primaryKey(),userId:text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),kind:text('kind').notNull(),
 apiPath:text('api_path').notNull(),baseUrl:text('base_url').notNull(),status:text('status').notNull().default('reserved'),taskId:text('task_id'),fileId:text('file_id'),videoUnitKey:text('video_unit_key'),requestKey:text('request_key'),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[uniqueIndex('ai_media_requests_request_idx').on(t.userId,t.requestKey).where(sql`${t.requestKey} IS NOT NULL`),index('ai_media_requests_quota_idx').on(t.userId,t.kind,t.createdAt),uniqueIndex('ai_media_requests_task_idx').on(t.taskId).where(sql`${t.taskId} IS NOT NULL`),index('ai_media_requests_file_idx').on(t.userId,t.fileId)]);

export const videoUsageUnits = pgTable('video_usage_units', {
 userId:text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),unitKey:text('unit_key').notNull(),phase:text('phase').notNull(),
 completedAt:timestamp('completed_at',{withTimezone:true}),reservedUntil:timestamp('reserved_until',{withTimezone:true}).notNull().default(sql`now() + interval '30 minutes'`),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[primaryKey({columns:[t.userId,t.unitKey]}),index('video_usage_units_daily_idx').on(t.userId,t.completedAt)]);

/** Private workflow payloads are encrypted. Console DTOs select operational columns only. */
export const productionJobs = pgTable('production_jobs', {
 id:text('id').primaryKey(),userId:text('user_id').references(()=>users.id,{onDelete:'cascade'}),profileId:text('profile_id'),taskId:text('task_id'),
 kind:text('kind').notNull(),status:text('status').notNull().default('queued'),requestKey:text('request_key').notNull(),
 payloadEncrypted:text('payload_encrypted').notNull(),payloadHash:text('payload_hash').notNull(),parentId:text('parent_id').references(():any=>productionJobs.id),roundId:text('round_id').notNull(),
 approvedAt:timestamp('approved_at',{withTimezone:true}),deliveredAt:timestamp('delivered_at',{withTimezone:true}),promptId:text('prompt_id').notNull().unique(),workflowVersion:text('workflow_version').notNull(),
 result:jsonb('result'),errorCode:text('error_code'),leaseOwner:text('lease_owner'),leaseUntil:timestamp('lease_until',{withTimezone:true}),nextCheckAt:timestamp('next_check_at',{withTimezone:true}).notNull().defaultNow(),
 reviewStatus:text('review_status').notNull().default('not_required'),reviewEncrypted:text('review_encrypted'),reviewStartedAt:timestamp('review_started_at',{withTimezone:true}),reviewAcknowledgedAt:timestamp('review_acknowledged_at',{withTimezone:true}),
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[uniqueIndex('production_jobs_request_idx').on(t.userId,t.requestKey).where(sql`${t.userId} IS NOT NULL`),uniqueIndex('production_jobs_final_idx').on(t.parentId).where(sql`${t.kind}='final'`),index('production_jobs_queue_idx').on(t.nextCheckAt).where(sql`${t.status} IN ('queued','submitting','running','collecting')`)]);
export const productionOperations = pgTable('production_operations', {
 jobId:text('job_id').notNull().references(()=>productionJobs.id,{onDelete:'cascade'}),operation:text('operation').notNull(),status:text('status').notNull(),responseEncrypted:text('response_encrypted'),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[primaryKey({columns:[t.jobId,t.operation]})]);
export const productionWorkers = pgTable('production_workers', {
 id:text('id').primaryKey(),lastSeenAt:timestamp('last_seen_at',{withTimezone:true}).notNull().defaultNow(),state:text('state').notNull(),
});
export const productionCleanup = pgTable('production_cleanup', {
 jobId:text('job_id').primaryKey(),promptId:text('prompt_id').notNull(),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
});
export const productionPreparations = pgTable('production_preparations', {
 id:text('id').primaryKey(),userId:text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),profileId:text('profile_id').notNull(),taskId:text('task_id').notNull(),
 requestKey:text('request_key').notNull(),inputHash:text('input_hash').notNull(),status:text('status').notNull(),packetEncrypted:text('packet_encrypted').notNull(),version:text('version'),errorCode:text('error_code'),
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[uniqueIndex('production_preparations_user_id_request_key_key').on(t.userId,t.requestKey)]);
