import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import type {
  Asset,
  CadenceItem,
  ChatRole,
  Channel,
  ContentFormat,
  ContentVariant,
  ComplianceReport,
  DiagnosisIssue,
  Goal30d,
  Line,
  MetricEntry,
  PublishJobPayload,
  ReviewDecision,
  TaskStatus,
  TrackRecommendation,
} from "../types";
import type {
  CanvasEdgeRecord,
  CanvasNodeRecord,
  CanvasRunState,
  CanvasViewport,
} from "../canvas/types";

/**
 * SQLite schema(drizzle)。
 * 设计原则:高频筛选字段用列,复杂嵌套进 data JSON 列;
 * 列名与 apps/desktop 主进程 migrations.ts 中的 DDL 保持一致,改动必须同步。
 *
 * 时间戳约定(epoch 毫秒,8 字节有符号):所有 `createdAt` / `updatedAt` / `deletedAt` /
 * `publishedAt` / `capturedAt` / `confirmedAt` 列都存 Date.now() 输出。
 * SQLite 的 `INTEGER` 类型总是 8 字节有符号(dynamic typing 不限宽度),
 * 与 PostgreSQL 的 `bigint` 等价 —— 与服务端 `apps/site/lib/db/tenantSchema.ts`
 * 的 `bigint("deleted_at", { mode: "number" })` 同步,epoch ms 安全到公元 ~294276 年。
 * 不要把这些列换成 `real` 或 `text`(年份精度会丢)。
 * drizzle 的 sqlite-core 没有 `bigint` 导出,所以这里用 `integer()` —— 实际存的就是 8 字节。
 * 关键字显式在 migrations.ts 里写成 `BIGINT` 以与 PG bigint 对齐。
 */

export const profiles = sqliteTable("profiles", {
  id: text("id").primaryKey(),
  kind: text("kind").$type<Line>().notNull(),
  data: text("data", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  /** 软删时间戳(M2 多档案):null = 活跃;非空 = 已归档,可被还原或 15 天后自动清除。
   * 列名与主进程 migrations.ts 同步;migration 用 `BIGINT` 关键字显式 8 字节,
   * 与服务端 PG `bigint` 对齐,跨方言迁移时语义不漂移。 */
  deletedAt: integer("deleted_at"),
});

export const diagnoses = sqliteTable(
  "diagnoses",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id").notNull(),
    line: text("line").$type<Line>().notNull(),
    readiness: text("readiness").notNull(),
    summary: text("summary").notNull(),
    issues: text("issues", { mode: "json" }).$type<DiagnosisIssue[]>().notNull(),
    trackRecommendations: text("track_recommendations", { mode: "json" }).$type<TrackRecommendation[] | null>(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_diagnoses_profile").on(t.profileId)],
);

export const strategies = sqliteTable(
  "strategies",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id").notNull(),
    kind: text("kind").$type<Line>().notNull(),
    channelPriority: text("channel_priority", { mode: "json" }).$type<Channel[]>().notNull(),
    goals30d: text("goals_30d", { mode: "json" }).$type<Goal30d[]>().notNull(),
    cadence: text("cadence", { mode: "json" }).$type<CadenceItem[]>().notNull(),
    data: text("data", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    confirmedAt: integer("confirmed_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_strategies_profile").on(t.profileId)],
);

export const plans = sqliteTable(
  "plans",
  {
    id: text("id").primaryKey(),
    strategyId: text("strategy_id").notNull(),
    profileId: text("profile_id").notNull(),
    startDate: text("start_date").notNull(),
    days: integer("days").notNull(),
    rationale: text("rationale"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_plans_strategy").on(t.strategyId), index("idx_plans_profile").on(t.profileId)],
);

export const planTasks = sqliteTable(
  "plan_tasks",
  {
    workflowStartedAt: integer("workflow_started_at").notNull().$defaultFn(() => Date.now()),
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

export const contents = sqliteTable(
  "contents",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id"),
    profileId: text("profile_id").notNull(),
    channel: text("channel").$type<Channel>().notNull(),
    format: text("format").$type<ContentFormat>().notNull(),
    variants: text("variants", { mode: "json" }).$type<ContentVariant[]>().notNull(),
    usedAssetIds: text("used_asset_ids", { mode: "json" }).$type<string[]>().notNull(),
    compliance: text("compliance", { mode: "json" }).$type<ComplianceReport | null>(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_contents_task").on(t.taskId), index("idx_contents_profile").on(t.profileId)],
);

export const assets = sqliteTable(
  "assets",
  {
    id: text("id").primaryKey(),
    kind: text("kind").$type<Asset["kind"]>().notNull(),
    type: text("type").$type<Asset["type"]>().notNull(),
    title: text("title").notNull(),
    body: text("body"),
    filePath: text("file_path"),
    channel: text("channel").$type<Channel | null>(),
    tags: text("tags", { mode: "json" }).$type<string[]>().notNull(),
    taskId: text("task_id"),
    /** 决策 §17 reference videos: 'user' = 用户手传,'reference' = 账号拉取 */
    source: text("source").$type<"user" | "reference">().notNull().default("user"),
    /**
     * reference 来源的视频元数据(JSON):
     * platformNoteId / platformUrl / authorId / authorName / thumbnailPath /
     * collectedAt / stats:{ likes, collects, comments } / styleHint
     */
    sourceMeta: text("source_meta", { mode: "json" }).$type<Asset["sourceMeta"] | null>(),
    /** 所属档案;null = 共享素材(跨档案可见) */
    profileId: text("profile_id"),
    /** 软删除时间戳(epoch ms);非空表示在回收站。
     * 与 profiles.deletedAt 同口径:BIGINT / 8 字节有符号(见 schema 顶部说明)。 */
    deletedAt: integer("deleted_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_assets_kind").on(t.kind), index("idx_assets_profile").on(t.profileId, t.deletedAt)],
);

export const publishRecords = sqliteTable(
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
    publishedAt: integer("published_at").notNull(),
    deletedAt: integer("deleted_at"),
    deletionConfirmedBy: text("deletion_confirmed_by").$type<"user" | "plugin">(),
    replacesRecordId: text("replaces_record_id"),
    /** 当初发的是哪一版文案。老记录为 NULL = 版本未知,见 0022 迁移的注释。 */
    variantId: text("variant_id"),
  },
  (t) => [index("idx_publish_task").on(t.taskId), index("idx_publish_profile").on(t.profileId), uniqueIndex("uq_publish_account_note").on(t.profileId, t.accountId, t.platformNoteId).where(sql`${t.accountId} IS NOT NULL AND ${t.platformNoteId} IS NOT NULL AND ${t.deletedAt} IS NULL`)],
);

export const metricEntries = sqliteTable(
  "metric_entries",
  {
    id: text("id").primaryKey(),
    publishRecordId: text("publish_record_id").notNull(),
    profileId: text("profile_id").notNull(),
    capturedAt: integer("captured_at").notNull(),
    data: text("data", { mode: "json" }).$type<Partial<MetricEntry>>().notNull(),
  },
  (t) => [index("idx_metrics_publish").on(t.publishRecordId), index("idx_metrics_profile").on(t.profileId)],
);

// 评审 #177:②段打通平台 —— 媒体账号 + 自动发布队列
// 媒体账号(元数据上云 + cookie 留本地,§3.10 数据例外)
/** 用户级连接与档案使用关系分开；detached 保留对旧 profile_id 归属的显式覆盖。 */
export const mediaAccountLinks = sqliteTable("media_account_links", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull(),
  accountId: text("account_id").notNull(),
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  detached: integer("detached", { mode: "boolean" }).notNull().default(false),
}, (t) => [uniqueIndex("uq_media_account_link").on(t.profileId, t.accountId)]);

export const mediaAccounts = sqliteTable(
  "media_accounts",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id").notNull(),
    channel: text("channel").$type<Channel>().notNull(),
    /** 用户在 app 内取的别名,非平台账号名 */
    displayName: text("display_name").notNull(),
    /** 平台账号主页 URL(只用于在卡片里展示头像/粉丝数) */
    profileUrl: text("profile_url"),
    /** 上次健康检查时间戳 */
    lastHealthCheckAt: integer("last_health_check_at"),
    /** 同意发布协议时间戳(PRD §6 风险控制 — 逐平台知情同意) */
    consentAt: integer("consent_at"),
    /** 当时签署的告知书版本,形如 `编号@版本`(issue #340)。null = 版本未知 */
    consentVersion: text("consent_version"),
    /** 该账号连续失败次数(超阈值触发自动停用) */
    consecutiveFailures: integer("consecutive_failures").default(0).notNull(),
    /** 该账号是否被自动停用(失败即降级落地状态) */
    autoDisabled: integer("auto_disabled", { mode: "boolean" }).default(false).notNull(),
    createdAt: integer("created_at").notNull(),
    // ---- 账号级数据快照(评审 §3 段"读回来")----
    // 4 个数 nullable:老账号没拉过,UI 显示"—"等用户点"刷新数据"再读。
    /** 粉丝数(各家 adapter 实现) */
    followerCount: integer("follower_count"),
    /** 关注数 */
    followingCount: integer("following_count"),
    /** 笔记总数 */
    noteCount: integer("note_count"),
    /** 累计获赞 */
    totalLikes: integer("total_likes"),
    /** 上次刷新数据时间戳;null = 从未刷新 */
    lastStatsSyncAt: integer("last_stats_sync_at"),
  },
  (t) => [index("idx_media_accounts_profile").on(t.profileId)],
);

// 自动发布队列(jobs 与 publish_records 语义分离:records 是终态快照,jobs 是调度单元)
export const publishJobs = sqliteTable(
  "publish_jobs",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id").notNull(),
    profileId: text("profile_id").notNull(),
    accountId: text("account_id").notNull(),
    channel: text("channel").$type<Channel>().notNull(),
    /** PublishJobStatusName 枚举字符串 */
    status: text("status").notNull(),
    scheduledAt: integer("scheduled_at").notNull(),
    startedAt: integer("started_at"),
    finishedAt: integer("finished_at"),
    attemptCount: integer("attempt_count").default(0).notNull(),
    lastError: text("last_error"),
    /** 成功后回填的 publish_record id */
    publishRecordId: text("publish_record_id"),
    /** 调度时输入的 payload 快照,失败重试时重放 */
    payload: text("payload", { mode: "json" }).$type<PublishJobPayload>().notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("idx_jobs_p_status").on(t.profileId, t.status),
    index("idx_jobs_scheduled").on(t.scheduledAt),
  ],
);

export const weeklyReviews = sqliteTable(
  "weekly_reviews",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id").notNull(),
    weekStart: text("week_start").notNull(),
    summary: text("summary").notNull(),
    findings: text("findings", { mode: "json" }).$type<string[]>().notNull(),
    decisions: text("decisions", { mode: "json" }).$type<ReviewDecision[]>().notNull(),
    nextWeekFocus: text("next_week_focus").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_reviews_profile").on(t.profileId)],
);

// 评审 §3 段:comments 数据表(双端同构,§3.12)
export const noteComments = sqliteTable("note_comments", {
  id: text("id").primaryKey(),
  recordId: text("record_id").notNull(),
  /** 平台评论 id(判重键;手动录入为空)。部分唯一索引见 note_comments 重建迁移 */
  platformCommentId: text("platform_comment_id"),
  /** 平台用户 id;适配器与手动录入都拿不到,故可空(2026-09-21,见 docs/28) */
  authorId: text("author_id"),
  authorName: text("author_name").notNull(),
  authorFollowers: integer("author_followers"),
  content: text("content").notNull(),
  publishedAt: integer("published_at").notNull(),
  likes: integer("likes").default(0).notNull(),
  source: text("source").$type<"auto" | "manual">().notNull().default("manual"),
  isHighIntent: integer("is_high_intent", { mode: "boolean" }).default(false).notNull(),
  aiReply: text("ai_reply"),
  clusteredAt: integer("clustered_at"),
  createdAt: integer("created_at").notNull(),
});

export const commentClusters = sqliteTable("comment_clusters", {
  id: text("id").primaryKey(),
  recordId: text("record_id").notNull(),
  topic: text("topic").notNull(),
  count: integer("count").notNull(),
  sampleIds: text("sample_ids", { mode: "json" }).$type<string[]>().notNull(),
  sentiment: text("sentiment", { mode: "json" }).$type<{
    positive: number;
    neutral: number;
    negative: number;
  }>().notNull(),
  highIntentCount: integer("high_intent_count").default(0).notNull(),
  generatedAt: integer("generated_at").notNull(),
});

// 评审 §3 段:评论跟进调度(PR-C)— comment_followups
// 调度器扫到「高意向 + 未回复 + 超过 stale 阈值」的评论时,调 LLM draftReply 后
// 先落这张表(同日去重),再考虑回填 note_comments.ai_reply。
// 列名与 apps/desktop/src/main/migrations.ts v7 + apps/site/lib/db/tenantSchema.ts 双端同构。
export const commentFollowups = sqliteTable(
  "comment_followups",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id").notNull(),
    recordId: text("record_id").notNull(),
    commentId: text("comment_id").notNull(),
    channel: text("channel").$type<Channel>().notNull(),
    /** draftReply 输出的回复正文 */
    draft: text("draft").notNull(),
    /** draftReply 输出的免责提示(评审 §3 段保留字段,渲染层展示用) */
    disclaimer: text("disclaimer").notNull(),
    /** 草稿生成时刻(epoch ms),用于「同 comment 同日不重草」逻辑(冗余 drafted_at_date 便于按日聚合) */
    draftedAt: integer("drafted_at").notNull(),
    /** 当天零点 epoch ms(local 时区,与 publisher.todayStart 对齐) */
    draftedAtDate: integer("drafted_at_date").notNull(),
    /** 调度器是否已写回 note_comments.ai_reply(用于回填重试;PR-C 不写,留 null) */
    appliedAt: integer("applied_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("idx_followups_profile_record").on(t.profileId, t.recordId),
    /** 同日去重:同一 comment 同一天最多一条草稿(unique index 在迁移里用 CREATE UNIQUE INDEX 建) */
    uniqueIndex("uq_followups_comment_day").on(t.commentId, t.draftedAtDate),
  ],
);

export const chatSessions = sqliteTable(
  "chat_sessions",
  {
    id: text("id").primaryKey(),
    /** null = 孤儿会话(建档期),首登或切档时由 saveProfile 收养 */
    profileId: text("profile_id"),
    title: text("title").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_chat_sessions_profile").on(t.profileId)],
);

export const chatMemory = sqliteTable("chat_memory", {
  sessionId: text("session_id").primaryKey().references(() => chatSessions.id, { onDelete: "cascade" }),
  data: text("data").notNull(),
});

export const chatMessages = sqliteTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id").notNull(),
    role: text("role").$type<ChatRole>().notNull(),
    content: text("content").notNull(),
    toolName: text("tool_name"),
    createdAt: integer("created_at").notNull(),
    /** 发这条消息时用户在看什么(JSON 字符串,docs/43 §2.2);只有 user 消息会有 */
    viewContext: text("view_context"),
  },
  (t) => [index("idx_chat_messages_session").on(t.sessionId)],
);

/**
 * 账号级数据的**历史快照**(docs/46 §6)。与服务端 `account_stat_snapshots` 同构。
 *
 * `media_accounts` 上那几列只存当前值,每次刷新被覆盖 —— 这张表每次追加一行,不覆盖,
 * 「粉丝涨了多少」才答得出来。
 */
export const accountStatSnapshots = sqliteTable(
  "account_stat_snapshots",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    profileId: text("profile_id").notNull(),
    capturedAt: integer("captured_at").notNull(),
    followerCount: integer("follower_count"),
    followingCount: integer("following_count"),
    noteCount: integer("note_count"),
    totalLikes: integer("total_likes"),
  },
  (t) => [index("idx_account_snapshots_account").on(t.accountId)],
);

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/** 节点式创作画布（与服务端 `workflow_canvases` 双端同构） */
export const workflowCanvases = sqliteTable(
  "workflow_canvases",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id").notNull(),
    taskId: text("task_id"),
    name: text("name").notNull(),
    isTemplate: integer("is_template", { mode: "boolean" }).default(false).notNull(),
    nodesJson: text("nodes_json", { mode: "json" }).$type<CanvasNodeRecord[]>().notNull(),
    edgesJson: text("edges_json", { mode: "json" }).$type<CanvasEdgeRecord[]>().notNull(),
    viewportJson: text("viewport_json", { mode: "json" }).$type<CanvasViewport | null>(),
    runStateJson: text("run_state_json", { mode: "json" }).$type<CanvasRunState | null>(),
    finalAssetId: text("final_asset_id"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    index("idx_canvases_profile_updated").on(t.profileId, t.updatedAt),
    index("idx_canvases_task").on(t.taskId),
  ],
);
