import { sql } from "drizzle-orm";
import { bigint, boolean, index, integer, jsonb, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import type {
  Asset,
  CadenceItem,
  ChatRole,
  Channel,
  ComplianceReport,
  ContentFormat,
  ContentVariant,
  DiagnosisIssue,
  Goal30d,
  Line,
  MetricEntry,
  PublishJobPayload,
  ReviewDecision,
  TaskStatus,
  TrackRecommendation,
  CanvasEdgeRecord,
  CanvasNodeRecord,
  CanvasRunState,
  CanvasViewport,
} from "@gravity/core";

// 重导出 Channel,供 lib/channels/* 等其他模块直接 import
export type { Channel };

/**
 * 租户领域表(drizzle pg-core 镜像)。
 * 列名与 db/migrations/tenant/*.sql 保持一致;时间存 epoch 毫秒(bigint)。
 */

export const profiles = pgTable(
  "profiles",
  {
    id: text("id").primaryKey(),
    kind: text("kind").$type<Line>().notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    /** 软删时间戳;null = 活跃,非空 = 已归档(回收站),15 天后可永久清除。
     * 与 packages/core/src/db/schema.ts 的 profiles.deletedAt 同步。 */
    deletedAt: bigint("deleted_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("idx_profiles_deleted")
      .on(t.deletedAt)
      .where(sql`${t.deletedAt} IS NOT NULL`),
  ],
);

export const diagnoses = pgTable(
  "diagnoses",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id").notNull(),
    line: text("line").$type<Line>().notNull(),
    readiness: text("readiness").notNull(),
    summary: text("summary").notNull(),
    issues: jsonb("issues").$type<DiagnosisIssue[]>().notNull(),
    trackRecommendations: jsonb("track_recommendations").$type<TrackRecommendation[] | null>(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("idx_diagnoses_profile").on(t.profileId)],
);

export const strategies = pgTable(
  "strategies",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id").notNull(),
    kind: text("kind").$type<Line>().notNull(),
    channelPriority: jsonb("channel_priority").$type<Channel[]>().notNull(),
    goals30d: jsonb("goals_30d").$type<Goal30d[]>().notNull(),
    cadence: jsonb("cadence").$type<CadenceItem[]>().notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    confirmedAt: bigint("confirmed_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("idx_strategies_profile").on(t.profileId)],
);

export const plans = pgTable(
  "plans",
  {
    id: text("id").primaryKey(),
    strategyId: text("strategy_id").notNull(),
    profileId: text("profile_id").notNull(),
    startDate: text("start_date").notNull(),
    days: integer("days").notNull(),
    rationale: text("rationale"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("idx_plans_strategy").on(t.strategyId), index("idx_plans_profile").on(t.profileId)],
);

export const planTasks = pgTable(
  "plan_tasks",
  {
    workflowRevision: integer("workflow_revision").notNull().default(sql`public.current_vedmax_revision()`),
    id: text("id").primaryKey(),
    planId: text("plan_id").notNull(),
    profileId: text("profile_id").notNull(),
    date: text("date").notNull(),
    channel: text("channel").$type<Channel>().notNull(),
    format: text("format").$type<ContentFormat>().notNull(),
    topic: text("topic").notNull(),
    angle: text("angle"),
    goal: text("goal").notNull(),
    status: text("status").$type<TaskStatus>().notNull().default("todo"),
    contentId: text("content_id"),
  },
  (t) => [index("idx_plan_tasks_plan_date").on(t.planId, t.date), index("idx_plan_tasks_profile").on(t.profileId)],
);

export const contents = pgTable(
  "contents",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id"),
    profileId: text("profile_id").notNull(),
    channel: text("channel").$type<Channel>().notNull(),
    format: text("format").$type<ContentFormat>().notNull(),
    variants: jsonb("variants").$type<ContentVariant[]>().notNull(),
    usedAssetIds: jsonb("used_asset_ids").$type<string[]>().notNull(),
    compliance: jsonb("compliance").$type<ComplianceReport | null>(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("idx_contents_task").on(t.taskId), index("idx_contents_profile").on(t.profileId)],
);

export const assets = pgTable(
  "assets",
  {
    id: text("id").primaryKey(),
    kind: text("kind").$type<Asset["kind"]>().notNull(),
    type: text("type").$type<Asset["type"]>().notNull(),
    title: text("title").notNull(),
    body: text("body"),
    filePath: text("file_path"),
    channel: text("channel").$type<Channel | null>(),
    tags: jsonb("tags").$type<string[]>().notNull(),
    taskId: text("task_id"),
    /** 决策 §17 reference videos: 'user' = 用户手传(默认);'reference' = 账号拉取 */
    source: text("source").$type<"user" | "reference">().notNull().default("user"),
    /**
     * reference 来源的视频元数据:
     * { platformNoteId, platformUrl, authorId, authorName, thumbnailPath,
     *   collectedAt, stats: { likes, collects, comments }, styleHint }
     * user 来源不需要此字段(null)
     */
    sourceMeta: jsonb("source_meta"),
    /** 所属档案;null = 共享素材(跨档案可见) */
    profileId: text("profile_id"),
    /** 软删除时间戳;非空表示在回收站 */
    deletedAt: bigint("deleted_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("idx_assets_kind").on(t.kind),
    index("idx_assets_profile").on(t.profileId, t.deletedAt),
    index("idx_assets_source_profile").on(t.source, t.profileId),
  ],
);

export const publishRecords = pgTable(
  "publish_records",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id").notNull(),
    profileId: text("profile_id").notNull(),
    channel: text("channel").$type<Channel>().notNull(),
    url: text("url").notNull(),
    accountId: text("account_id"),
    source: text("source").$type<"gravity" | "external">().notNull().default("gravity"),
    title: text("title"),
    platformNoteId: text("platform_note_id"),
    utmCampaign: text("utm_campaign"),
    publishedAt: bigint("published_at", { mode: "number" }).notNull(),
    deletedAt: bigint("deleted_at", { mode: "number" }),
    deletionConfirmedBy: text("deletion_confirmed_by").$type<"user" | "plugin">(),
    replacesRecordId: text("replaces_record_id"),
    /** 当初发的是哪一版文案。老记录为 NULL = 版本未知,见 0022 迁移的注释。 */
    variantId: text("variant_id"),
    /** 最近一次插件核实平台作品是否还在的时间；present/missing/unknown 都写。 */
    lastVerifiedAt: bigint("last_verified_at", { mode: "number" }),
    /** 连续 missing 次数；present 清零。 */
    missingChecks: integer("missing_checks").notNull().default(0),
    /** 连续两次 missing 后的「疑似已删除」时间；只提示，不自动标记删除。 */
    deletionSuspectedAt: bigint("deletion_suspected_at", { mode: "number" }),
    /** 最近一次核实的证据/失败原因，便于排查，不展示为删除结论。 */
    verificationDetail: text("verification_detail"),
  },
  (t) => [index("idx_publish_task").on(t.taskId), index("idx_publish_profile").on(t.profileId), uniqueIndex("uq_publish_account_note").on(t.profileId, t.accountId, t.platformNoteId).where(sql`${t.accountId} IS NOT NULL AND ${t.platformNoteId} IS NOT NULL AND ${t.deletedAt} IS NULL`)],
);

export const metricEntries = pgTable(
  "metric_entries",
  {
    id: text("id").primaryKey(),
    publishRecordId: text("publish_record_id").notNull(),
    profileId: text("profile_id").notNull(),
    /** PR-D1 新增:绑到具体渠道账号(null = 老数据 / 不区分账号) */
    channelAccountId: text("channel_account_id"),
    capturedAt: bigint("captured_at", { mode: "number" }).notNull(),
    data: jsonb("data").$type<Partial<MetricEntry>>().notNull(),
  },
  (t) => [
    index("idx_metrics_publish").on(t.publishRecordId),
    index("idx_metrics_profile").on(t.profileId),
    index("idx_metric_entries_channel").on(t.channelAccountId),
  ],
);

// 评审 #177:②段打通平台 —— 媒体账号 + 自动发布队列
// 媒体账号元数据(cookie 留本地不镜像,§3.10 数据例外)
/** 用户级连接与档案使用关系分开；detached 保留对旧 profile_id 归属的显式覆盖。 */
export const mediaAccountLinks = pgTable("media_account_links", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull(),
  accountId: text("account_id").notNull(),
  isDefault: boolean("is_default").notNull().default(false),
  detached: boolean("detached").notNull().default(false),
}, (t) => [uniqueIndex("uq_media_account_link").on(t.profileId, t.accountId)]);

export const mediaAccounts = pgTable(
  "media_accounts",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id").notNull(),
    channel: text("channel").$type<Channel>().notNull(),
    displayName: text("display_name").notNull(),
    profileUrl: text("profile_url"),
    lastHealthCheckAt: bigint("last_health_check_at", { mode: "number" }),
    consentAt: bigint("consent_at", { mode: "number" }),
    /** 当时签署的告知书版本,形如 `编号@版本`(issue #340)。null = 版本未知 */
    consentVersion: text("consent_version"),
    // 与 SQL 的 bigint 对齐(check:schema-sync 的 COL_TYPE_MISMATCH)。**这是计数器,
    // integer 更自然 —— 但已部署的列就是 bigint,声明必须说真话**
    consecutiveFailures: bigint("consecutive_failures", { mode: "number" }).default(0).notNull(),
    autoDisabled: boolean("auto_disabled").default(false).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    // ---- 账号级数据快照(评审 §3 段"读回来")----
    // 4 个数字 + 1 时间戳,nullable —— 老账号这 5 列是 NULL,UI 显示"—" + 引导刷新。
    // 双端同构:与 packages/core/src/db/schema.ts + apps/desktop/src/main/migrations.ts v8 对齐。
    followerCount: bigint("follower_count", { mode: "number" }),
    followingCount: bigint("following_count", { mode: "number" }),
    noteCount: bigint("note_count", { mode: "number" }),
    totalLikes: bigint("total_likes", { mode: "number" }),
    lastStatsSyncAt: bigint("last_stats_sync_at", { mode: "number" }),
    creatorOverview: jsonb("creator_overview").$type<import("@gravity/core").CreatorOverview>(),
  },
  (t) => [index("idx_media_accounts_profile").on(t.profileId)],
);

// 自动发布队列
export const publishJobs = pgTable(
  "publish_jobs",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id").notNull(),
    profileId: text("profile_id").notNull(),
    accountId: text("account_id").notNull(),
    /** PR-D1 新增:绑到 channel_accounts.id(老数据 null) */
    channelAccountId: text("channel_account_id"),
    /** PR-D1 新增:成功后回填的平台原生内容 id */
    platformContentId: text("platform_content_id"),
    channel: text("channel").$type<Channel>().notNull(),
    status: text("status").notNull(),
    scheduledAt: bigint("scheduled_at", { mode: "number" }).notNull(),
    startedAt: bigint("started_at", { mode: "number" }),
    finishedAt: bigint("finished_at", { mode: "number" }),
    // 与 SQL 的 bigint 对齐(check:schema-sync 的 COL_TYPE_MISMATCH)。**这是计数器,
    // integer 更自然 —— 但已部署的列就是 bigint,声明必须说真话**
    attemptCount: bigint("attempt_count", { mode: "number" }).default(0).notNull(),
    lastError: text("last_error"),
    publishRecordId: text("publish_record_id"),
    payload: jsonb("payload").$type<PublishJobPayload>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("idx_jobs_p_status").on(t.profileId, t.status),
    index("idx_jobs_scheduled").on(t.scheduledAt),
    index("idx_publish_jobs_channel").on(t.channelAccountId),
  ],
);

export const weeklyReviews = pgTable(
  "weekly_reviews",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id").notNull(),
    weekStart: text("week_start").notNull(),
    summary: text("summary").notNull(),
    findings: jsonb("findings").$type<string[]>().notNull(),
    decisions: jsonb("decisions").$type<ReviewDecision[]>().notNull(),
    nextWeekFocus: text("next_week_focus").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("idx_reviews_profile").on(t.profileId)],
);

export const chatSessions = pgTable(
  "chat_sessions",
  {
    id: text("id").primaryKey(),
    /** null = 孤儿会话(建档期),首登或切档时由 saveProfile 收养 */
    profileId: text("profile_id"),
    title: text("title").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [index("idx_chat_sessions_profile").on(t.profileId)],
);

export const chatMemory = pgTable("chat_memory", {
  sessionId: text("session_id").primaryKey().references(() => chatSessions.id, { onDelete: "cascade" }),
  data: text("data").notNull(),
});

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id").notNull(),
    role: text("role").$type<ChatRole>().notNull(),
    content: text("content").notNull(),
    toolName: text("tool_name"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    /** 发这条消息时用户在看什么(JSON 字符串,docs/43 §2.2);只有 user 消息会有 */
    viewContext: text("view_context"),
  },
  (t) => [index("idx_chat_messages_session").on(t.sessionId)],
);

/**
 * 账号级数据的**历史快照**(docs/46 §6)。
 *
 * `media_accounts` 上那 5 列只存**当前**值 —— 每次刷新都被覆盖,于是「粉丝涨了多少」
 * 这种最基本的问题反而答不了。这张表每刷新一次追加一行,不覆盖。
 *
 * 只存四个累计数:`creator_overview`(近 30 日周期统计)是平台自己算好的一段区间,
 * 不是时间点上的值,混进来会让"趋势"变成两种口径叠在一起。
 */
export const accountStatSnapshots = pgTable(
  "account_stat_snapshots",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    profileId: text("profile_id").notNull(),
    capturedAt: bigint("captured_at", { mode: "number" }).notNull(),
    followerCount: bigint("follower_count", { mode: "number" }),
    followingCount: bigint("following_count", { mode: "number" }),
    noteCount: bigint("note_count", { mode: "number" }),
    totalLikes: bigint("total_likes", { mode: "number" }),
  },
  (t) => [index("idx_account_snapshots_account").on(t.accountId)],
);

export const tenantKv = pgTable("tenant_kv", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

// 评审 §3 段:comments + attribution 数据表(双端同构,§3.12)
export const noteComments = pgTable(
  "note_comments",
  {
    id: text("id").primaryKey(),
    recordId: text("record_id").notNull(),
    /** 平台评论 id(判重键;手动录入为空)。部分唯一索引见 0018 迁移 */
    platformCommentId: text("platform_comment_id"),
    /** 平台用户 id;适配器与手动录入都拿不到,故可空(2026-09-21,见 docs/28) */
    authorId: text("author_id"),
    authorName: text("author_name").notNull(),
    authorFollowers: bigint("author_followers", { mode: "number" }),
    content: text("content").notNull(),
    publishedAt: bigint("published_at", { mode: "number" }).notNull(),
    likes: bigint("likes", { mode: "number" }).notNull().default(0),
    source: text("source").notNull().default("manual"),
    isHighIntent: boolean("is_high_intent").notNull().default(false),
    aiReply: text("ai_reply"),
    clusteredAt: bigint("clustered_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("idx_note_comments_record").on(t.recordId),
    index("idx_note_comments_high_intent").on(t.isHighIntent),
    // 判重键:同一 record 下同一条平台评论只应有一行。**部分**索引把 NULL 排除在外 ——
    // 手动录入的评论没有平台 id,不该参与判重(与 0018 迁移里的 SQL 一致)。
    uniqueIndex("uq_note_comments_platform")
      .on(t.recordId, t.platformCommentId)
      .where(sql`${t.platformCommentId} IS NOT NULL`),
  ],
);

export const commentClusters = pgTable(
  "comment_clusters",
  {
    id: text("id").primaryKey(),
    recordId: text("record_id").notNull(),
    topic: text("topic").notNull(),
    count: bigint("count", { mode: "number" }).notNull(),
    sampleIds: jsonb("sample_ids").$type<string[]>().notNull(),
    sentiment: jsonb("sentiment")
      .$type<{ positive: number; neutral: number; negative: number }>()
      .notNull(),
    highIntentCount: bigint("high_intent_count", { mode: "number" }).notNull().default(0),
    generatedAt: bigint("generated_at", { mode: "number" }).notNull(),
  },
  (t) => [index("idx_comment_clusters_record").on(t.recordId)],
);

// 评审 §3 段 PR-C:评论跟进调度持久化(本地 + 服务端双存,§3 决策 C)
// scheduler 本期 API 模式短路(if apiMode() return),但 schema 端仍按约定三端同构
// (packages/core/src/db/schema.ts + apps/desktop/src/main/migrations.ts v7 +
// apps/site/lib/db/tenantSchema.ts),后续 API 模式 scheduler 接入无需再补。
export const commentFollowups = pgTable(
  "comment_followups",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id").notNull(),
    recordId: text("record_id").notNull(),
    commentId: text("comment_id").notNull(),
    channel: text("channel").notNull(),
    /** draftReply 输出的回复正文 */
    draft: text("draft").notNull(),
    /** draftReply 输出的免责提示 */
    disclaimer: text("disclaimer").notNull(),
    /** 草稿生成时刻(epoch ms) */
    draftedAt: bigint("drafted_at", { mode: "number" }).notNull(),
    /** 当天零点 epoch ms(local 时区) — 与 unique index uq_followups_comment_day 对齐 */
    draftedAtDate: bigint("drafted_at_date", { mode: "number" }).notNull(),
    /** 调度器是否已写回 note_comments.ai_reply(PR-C 不写,留 null) */
    appliedAt: bigint("applied_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("idx_followups_profile_record").on(t.profileId, t.recordId),
    uniqueIndex("uq_followups_comment_day").on(t.commentId, t.draftedAtDate),
  ],
);

// ---- M3 商业化:配额 + 用量镜像(配套 docs/24-cloud-llm-proxy-and-billing.md §5.3)----

/**
 * 租户级实时配额状态,per-tenant × per-quota-kind × per-period。
 * 配额判断走 `tenantDb` 事务内 `SELECT FOR UPDATE`,**强一致**;不超卖。
 * 周期切由 22- 的 systemd timer 月底 cron 触发重置(`used_value=0, period_start=下月, reset_at=下月初`)。
 */
export const tenantQuotas = pgTable(
  "tenant_quotas",
  {
    id: text("id").primaryKey(),
    quotaKind: text("quota_kind").notNull(),
    periodStart: bigint("period_start", { mode: "number" }).notNull(),
    periodEnd: bigint("period_end", { mode: "number" }).notNull(),
    usedValue: bigint("used_value", { mode: "number" }).notNull().default(0),
    limitValue: bigint("limit_value", { mode: "number" }).notNull(),
    resetAt: bigint("reset_at", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (t) => [
    uniqueIndex("tenant_quotas_kind_period_idx").on(t.quotaKind, t.periodStart),
  ],
);

/**
 * public.usage_records 在租户 schema 的镜像,只存轻量元数据(总量 + model + kind + profile),
 * 供用户自查用量;明细(token 数 / 收据)走 public.usage_records。
 */
export const usageRecordsMirror = pgTable(
  "usage_records_mirror",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    profileId: text("profile_id"),
    model: text("model").notNull(),
    kind: text("kind").notNull(),
    totalTokens: integer("total_tokens").notNull(),
    occurredAt: bigint("occurred_at", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("usage_records_mirror_occurred_idx").on(t.occurredAt),
    index("usage_records_mirror_user_idx").on(t.userId, t.occurredAt),
  ],
);

// ---- 告警中心:业务事件 + 订阅(配套 docs/22- §3.3)----

/** 业务事件落点(append-only)。同 tenant+event_type+dedupe_key 唯一,避免重复。 */
export const tenantAlertEvents = pgTable(
  "tenant_alert_events",
  {
    id: text("id").primaryKey(),
    eventType: text("event_type").notNull(),
    severity: text("severity").notNull(),
    payload: jsonb("payload").notNull(),
    dedupeKey: text("dedupe_key"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    uniqueIndex("uniq_tenant_alert_events_dedupe").on(t.dedupeKey),
    index("idx_tenant_alert_events_type_created").on(t.eventType, t.createdAt),
  ],
);

/**
 * 订阅(per-tenant × per-event × per-recipient)。
 * `recipient_user_id NOT NULL` 是为让唯一索引生效(PG 把 NULL 当 distinct 多行
 * 会破坏订阅去重,见 24-A spec §3 实施反馈)。新租户初始化时 seed 默认 owner。
 */
export const tenantAlertSubscriptions = pgTable(
  "tenant_alert_subscriptions",
  {
    id: text("id").primaryKey(),
    eventType: text("event_type").notNull(),
    channel: text("channel").notNull().default("email"),
    recipientUserId: text("recipient_user_id").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (t) => [
    uniqueIndex("uniq_tenant_alert_subs_key").on(t.eventType, t.channel, t.recipientUserId),
    index("idx_tenant_alert_subs_enabled").on(t.enabled),
  ],
);

// ---- M3 渠道扩展(配套 docs/27-channel-expansion.md §13)----

/** 渠道账号(per-tenant × per-profile × per-channel) */
export const channelAccounts = pgTable(
  "channel_accounts",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    profileId: text("profile_id").notNull(),
    channel: text("channel").$type<Channel>().notNull(),
    platformUserId: text("platform_user_id").notNull(),
    displayName: text("display_name").notNull(),
    profileUrl: text("profile_url"),
    avatarUrl: text("avatar_url"),
    // OAuth 元数据(走服务端 safeStorage 加密,见 27-D §5.4)
    accessTokenEncrypted: text("access_token_encrypted"),
    refreshTokenEncrypted: text("refresh_token_encrypted"),
    tokenExpiresAt: bigint("token_expires_at", { mode: "number" }),
    scope: text("scope"),
    appCredentialsId: text("app_credentials_id"),
    // 状态
    status: text("status").notNull().default("active"),
    lastSyncAt: bigint("last_sync_at", { mode: "number" }),
    lastHealthCheckAt: bigint("last_health_check_at", { mode: "number" }),
    consecutiveFailures: integer("consecutive_failures").default(0).notNull(),
    autoDisabled: boolean("auto_disabled").default(false).notNull(),
    // 账号级数据快照
    followerCount: bigint("follower_count", { mode: "number" }),
    followingCount: bigint("following_count", { mode: "number" }),
    contentCount: bigint("content_count", { mode: "number" }),
    totalEngagement: bigint("total_engagement", { mode: "number" }),
    lastStatsSyncAt: bigint("last_stats_sync_at", { mode: "number" }),

    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("idx_channel_accounts_profile").on(t.profileId),
    index("idx_channel_accounts_channel").on(t.channel),
    uniqueIndex("uniq_channel_accounts_platform_user").on(t.channel, t.platformUserId, t.profileId),
    index("idx_channel_accounts_status").on(t.status, t.tokenExpiresAt),
  ],
);

/** app 凭证(每渠道账号绑一对 app_id / app_secret) */
export const appCredentials = pgTable(
  "app_credentials",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    channel: text("channel").$type<Channel>().notNull(),
    appId: text("app_id").notNull(),
    appSecretEncrypted: text("app_secret_encrypted").notNull(),
    purpose: text("purpose").notNull(),
    label: text("label"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("idx_app_credentials_tenant").on(t.tenantId, t.channel),
  ],
);

/** token 刷新日志(append-only 审计) */
export const channelTokenRefreshLog = pgTable(
  "channel_token_refresh_log",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    tenantId: text("tenant_id").notNull(),
    refreshedAt: bigint("refreshed_at", { mode: "number" }).notNull(),
    outcome: text("outcome").notNull(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
  },
  (t) => [
    index("idx_token_refresh_account").on(t.accountId, t.refreshedAt),
  ],
);

/** 节点式创作画布（与客户端 SQLite `workflow_canvases` 双端同构） */
export const workflowCanvases = pgTable(
  "workflow_canvases",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id").notNull(),
    taskId: text("task_id"),
    name: text("name").notNull(),
    isTemplate: boolean("is_template").default(false).notNull(),
    nodesJson: jsonb("nodes_json").$type<CanvasNodeRecord[]>().notNull(),
    edgesJson: jsonb("edges_json").$type<CanvasEdgeRecord[]>().notNull(),
    viewportJson: jsonb("viewport_json").$type<CanvasViewport | null>(),
    runStateJson: jsonb("run_state_json").$type<CanvasRunState | null>(),
    finalAssetId: text("final_asset_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (t) => [
    index("idx_canvases_profile_updated").on(t.profileId, t.updatedAt),
    index("idx_canvases_task").on(t.taskId),
  ],
);
