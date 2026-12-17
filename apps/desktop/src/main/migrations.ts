import type Database from "better-sqlite3";

/**
 * SQLite 迁移(按数组顺序执行,user_version 记录进度)。
 * 每条可以是纯 SQL 字符串(适合幂等 DDL),也可以是 (db) => void 函数
 * (适合需 PRAGMA table_info introspection 的复杂迁移,函数内必须 db.transaction() 包裹)。
 * 列名与 @gravity/core/db 的 drizzle schema 保持一致,任何一侧改动必须同步。
 */
export const MIGRATIONS: Array<string | ((db: Database.Database) => void)> = [
  // v1 · M1 全量初始表
  `
  CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS diagnoses (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    line TEXT NOT NULL,
    readiness TEXT NOT NULL,
    summary TEXT NOT NULL,
    issues TEXT NOT NULL,
    track_recommendations TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_diagnoses_profile ON diagnoses(profile_id);

  CREATE TABLE IF NOT EXISTS strategies (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    channel_priority TEXT NOT NULL,
    goals_30d TEXT NOT NULL,
    cadence TEXT NOT NULL,
    data TEXT NOT NULL,
    confirmed_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_strategies_profile ON strategies(profile_id);

  CREATE TABLE IF NOT EXISTS plans (
    id TEXT PRIMARY KEY,
    strategy_id TEXT NOT NULL,
    start_date TEXT NOT NULL,
    days INTEGER NOT NULL,
    rationale TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_plans_strategy ON plans(strategy_id);

  CREATE TABLE IF NOT EXISTS plan_tasks (
    id TEXT PRIMARY KEY,
    plan_id TEXT NOT NULL,
    date TEXT NOT NULL,
    channel TEXT NOT NULL,
    format TEXT NOT NULL,
    topic TEXT NOT NULL,
    angle TEXT,
    goal TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'todo',
    content_id TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_plan_tasks_plan_date ON plan_tasks(plan_id, date);

  CREATE TABLE IF NOT EXISTS contents (
    id TEXT PRIMARY KEY,
    task_id TEXT,
    channel TEXT NOT NULL,
    format TEXT NOT NULL,
    variants TEXT NOT NULL,
    used_asset_ids TEXT NOT NULL,
    compliance TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_contents_task ON contents(task_id);

  CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT,
    file_path TEXT,
    channel TEXT,
    tags TEXT NOT NULL,
    task_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_assets_kind ON assets(kind);

  CREATE TABLE IF NOT EXISTS publish_records (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    url TEXT NOT NULL,
    utm_campaign TEXT,
    published_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_publish_task ON publish_records(task_id);

  CREATE TABLE IF NOT EXISTS metric_entries (
    id TEXT PRIMARY KEY,
    publish_record_id TEXT NOT NULL,
    captured_at INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_metrics_publish ON metric_entries(publish_record_id);

  CREATE TABLE IF NOT EXISTS weekly_reviews (
    id TEXT PRIMARY KEY,
    week_start TEXT NOT NULL,
    summary TEXT NOT NULL,
    findings TEXT NOT NULL,
    decisions TEXT NOT NULL,
    next_week_focus TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chat_sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    tool_name TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id);

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,

  // v2 · 多档案隔离:档案级表冗余直挂 profile_id,素材库软删 deleted_at
  // 改为函数式迁移,因为:
  // (1) SQLite 的 ALTER TABLE ADD COLUMN 不支持 IF NOT EXISTS,需 PRAGMA table_info 判断
  // (2) 8 张表的回填需要保证 active_profile_id 存在,缺失时自动建 default 档案兜底
  // 函数内用 db.transaction() 包裹,任何一步失败全部回滚
  (db) => {
    db.transaction(() => {
      // 0. 确保 default 档案存在(单档案时代的数据归宿)
      const hasDefault = db.prepare(`SELECT 1 FROM profiles WHERE id = 'default'`).get();
      if (!hasDefault) {
        const now = Date.now();
        db.prepare(
          `INSERT INTO profiles (id, kind, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
        ).run("default", "product", "{}", now, now);
      }

      // 0.1 确保 active_profile_id 指向真实档案(resetWorkbench 兜底)
      const apidRow = db
        .prepare(`SELECT value FROM settings WHERE key = 'active_profile_id'`)
        .get() as { value: string } | undefined;
      if (!apidRow) {
        db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)`).run(
          "active_profile_id",
          "default",
        );
      }
      const apid = apidRow?.value ?? "default";

      // 1. 给 8 张档案级表加 profile_id 列(幂等:用 PRAGMA table_info 检查列存在)
      const PROFILE_TABLES = [
        "plans",
        "plan_tasks",
        "contents",
        "assets",
        "publish_records",
        "metric_entries",
        "weekly_reviews",
        "chat_sessions",
      ];
      for (const t of PROFILE_TABLES) {
        const cols = db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>;
        if (!cols.some((c) => c.name === "profile_id")) {
          db.exec(`ALTER TABLE ${t} ADD COLUMN profile_id TEXT`);
        }
      }

      // 2. assets.deleted_at(幂等)
      // 用 BIGINT 关键字显式声明 8 字节,与服务端 PG bigint 对齐:
      // SQLite 的 INTEGER / BIGINT 都是 8 字节有符号(dynamic typing,实际无差别),
      // 但关键字差异会让任何未来跨方言迁移更明确(CLAUDE.md 硬约束)。
      const assetCols = db.prepare(`PRAGMA table_info(assets)`).all() as Array<{ name: string }>;
      if (!assetCols.some((c) => c.name === "deleted_at")) {
        db.exec(`ALTER TABLE assets ADD COLUMN deleted_at BIGINT`);
      }

      // 3. 回填 NULL profile_id(apid 此时保证是真实档案)
      for (const t of PROFILE_TABLES) {
        db.exec(`UPDATE ${t} SET profile_id = '${apid}' WHERE profile_id IS NULL`);
      }

      // 4. 索引(CREATE INDEX IF NOT EXISTS 自带幂等)
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_contents_profile ON contents(profile_id);
        CREATE INDEX IF NOT EXISTS idx_assets_profile ON assets(profile_id, deleted_at);
        CREATE INDEX IF NOT EXISTS idx_publish_profile ON publish_records(profile_id);
        CREATE INDEX IF NOT EXISTS idx_reviews_profile ON weekly_reviews(profile_id);
        CREATE INDEX IF NOT EXISTS idx_chat_sessions_profile ON chat_sessions(profile_id);
      `);
    })();
  },
  // v3 · profiles 软删(M2 多档案回收站):新增 deleted_at 列 + 索引
  // deleted_at 用 BIGINT 显式 8 字节,与服务端 PG bigint 对齐:
  // SQLite INTEGER / BIGINT 实际等价(都是 8 字节有符号),但关键字显式 8 字节意图,
  // 防止误读为 4 字节(配合 migrations.test.ts 的合同测试锁住)。
  (db) => {
    db.transaction(() => {
      const cols = db.prepare(`PRAGMA table_info(profiles)`).all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === "deleted_at")) {
        db.exec(`ALTER TABLE profiles ADD COLUMN deleted_at BIGINT`);
      }
      db.exec(`CREATE INDEX IF NOT EXISTS idx_profiles_deleted ON profiles(deleted_at)`);
    })();
  },

  // v4 · 评审 #177 ②段打通平台:media_accounts + publish_jobs 两张新表。
  // CREATE TABLE IF NOT EXISTS 自带幂等,可重复跑。
  // 列名/类型与 packages/core/src/db/schema.ts + apps/site/lib/db/tenantSchema.ts 双端同构。
  // 注意:metric_entries.data 已用 jsonb 模式存 Partial<MetricEntry>,shares 字段是
  // 可选项,旧条目无 shares 值,UI 视为 0 即可,无需 schema 迁移。
  //
  // ⚠️ 不在此加"防御性删幽灵 default"——客户端已有 PR #151 的 hasRealProfile
  // (name 为空即视同未建档)做运行时过滤,无需硬删。服务端那份 ghost default 清理
  // 在 apps/site/db/migrations/tenant/0007*.sql 由租户侧把控。
  `
  CREATE TABLE IF NOT EXISTS media_accounts (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    display_name TEXT NOT NULL,
    profile_url TEXT,
    last_health_check_at BIGINT,
    consent_at BIGINT,
    consecutive_failures BIGINT NOT NULL DEFAULT 0,
    auto_disabled INTEGER NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_media_accounts_profile ON media_accounts(profile_id);

  CREATE TABLE IF NOT EXISTS publish_jobs (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    scheduled_at BIGINT NOT NULL,
    started_at BIGINT,
    finished_at BIGINT,
    attempt_count BIGINT NOT NULL DEFAULT 0,
    last_error TEXT,
    publish_record_id TEXT,
    payload TEXT NOT NULL,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_jobs_p_status ON publish_jobs(profile_id, status);
  CREATE INDEX IF NOT EXISTS idx_jobs_scheduled ON publish_jobs(scheduled_at);
  `,

  // v5 · 评审 §3 段:评论与互动(comments)— note_comments + comment_clusters
  // 客户端已有 publish_records(主发布记录),评论按 recordId 外键关联。
  // isHighIntent 与 clusteredAt 由 LLM 聚类时回写,初次插入默认 false / null。
  `
  CREATE TABLE IF NOT EXISTS note_comments (
    id TEXT PRIMARY KEY,
    record_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    author_followers BIGINT,
    content TEXT NOT NULL,
    published_at BIGINT NOT NULL,
    likes BIGINT NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'manual',
    is_high_intent INTEGER NOT NULL DEFAULT 0,
    ai_reply TEXT,
    clustered_at BIGINT,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_note_comments_record ON note_comments(record_id);
  CREATE INDEX IF NOT EXISTS idx_note_comments_high_intent ON note_comments(is_high_intent);

  CREATE TABLE IF NOT EXISTS comment_clusters (
    id TEXT PRIMARY KEY,
    record_id TEXT NOT NULL,
    topic TEXT NOT NULL,
    count BIGINT NOT NULL,
    sample_ids TEXT NOT NULL,
    sentiment TEXT NOT NULL,
    high_intent_count BIGINT NOT NULL DEFAULT 0,
    generated_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_comment_clusters_record ON comment_clusters(record_id);
  `,

  // v6 · 评审 §3 段:转化归因(attribution)— funnel_events
  // 本地 + 服务端双存(§3 决策 C),由客户端埋点 SDK 写本地 + 批量 flush 到服务端。
  // 漏斗 5 级:page_view / link_click / signup / activation / purchase。
  // 暂用 events 总表 + eventType 字段,不拆 5 张表(后续若量大可按月分表)。
  //
  // 2026-09-21:这条链路已整体移除(见文件末尾的清理块 + docs/02 §3.7 的定位修订)。
  // 本块保留原样 —— 迁移是历史,别改写;新库建了也会被末尾那块立刻删掉。
  `
  CREATE TABLE IF NOT EXISTS funnel_events (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    record_id TEXT,
    event_type TEXT NOT NULL,
    amount BIGINT,
    utm_source TEXT,
    utm_campaign TEXT,
    properties TEXT NOT NULL DEFAULT '{}',
    -- 事件发生时刻(客户端墙钟);created_at 是入库时刻,见 core/types.ts
    occurred_at BIGINT NOT NULL,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_funnel_events_profile_type ON funnel_events(profile_id, event_type);
  CREATE INDEX IF NOT EXISTS idx_funnel_events_created ON funnel_events(created_at);
  `,

  // v7 · 评审 §3 段:评论跟进调度持久化(PR-C)— comment_followups
  // comment-followup 调度器扫到「高意向 + 未回复 + 超过 stale 阈值」的评论,
  // 调 draftReply 后先写这里,再考虑回填 note_comments.ai_reply。
  // 同日去重:同一 comment 同一天最多一条草稿 —— 用 UNIQUE INDEX 兜底崩在 tick 中间
  // 也不会再生成当天第 2 条;跨天允许重(昨天被拒可以今天再试)。
  // note_comments 删除时 comment_followups 保留作历史,但 uq_followups_comment_day
  // 是软约束(没有 FK 级联),需要定期 vacuum / 用户手动清理 —— 留作后续 PR。
  `
  CREATE TABLE IF NOT EXISTS comment_followups (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    comment_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    draft TEXT NOT NULL,
    disclaimer TEXT NOT NULL,
    drafted_at BIGINT NOT NULL,
    drafted_at_date BIGINT NOT NULL,
    applied_at BIGINT,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_followups_profile_record ON comment_followups(profile_id, record_id);
  CREATE UNIQUE INDEX IF NOT EXISTS uq_followups_comment_day ON comment_followups(comment_id, drafted_at_date);
  `,

  // v8 · 评审 §3 段账号级数据:media_accounts 加 5 列(粉丝/关注/笔记数/总获赞/上次同步时间)
  // 函数式迁移:SQLite ALTER TABLE ADD COLUMN 不支持 IF NOT EXISTS,需 PRAGMA table_info
  // 自检(沿 v3 profiles.deleted_at 模式)。4 个数字列 + 1 个时间戳,nullable ——
  // 老账号这 5 列是 NULL,UI 显示"—" + 引导用户点"刷新数据"再读。
  (db) => {
    db.transaction(() => {
      const cols = db.prepare(`PRAGMA table_info(media_accounts)`).all() as Array<{ name: string }>;
      const addIfMissing = (col: string, decl: string) => {
        if (!cols.some((c) => c.name === col)) {
          db.exec(`ALTER TABLE media_accounts ADD COLUMN ${decl}`);
        }
      };
      addIfMissing("follower_count", "follower_count BIGINT");
      addIfMissing("following_count", "following_count BIGINT");
      addIfMissing("note_count", "note_count BIGINT");
      addIfMissing("total_likes", "total_likes BIGINT");
      addIfMissing("last_stats_sync_at", "last_stats_sync_at BIGINT");
    })();
  },

  // v9 · 评审 §17 reference videos(账号下拉取 + AI 引用样式):
  // assets 加 source / source_meta 两列 ——
  // - source: 'user'(默认,向后兼容已有行)| 'reference'(账号拉取)
  // - source_meta: jsonb(reference 来源存平台 noteId / url / author / stats / styleHint)
  //
  // 函数式迁移 + PRAGMA 自检(同 v8 模式):SQLite ALTER TABLE 不支持 IF NOT EXISTS,
  // 必须先 PRAGMA table_info 查列,缺才 ALTER。
  // source 有 NOT NULL DEFAULT 'user'——老行自动填 'user',renderer 端不感知。
  (db) => {
    db.transaction(() => {
      const cols = db.prepare(`PRAGMA table_info(assets)`).all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === "source")) {
        db.exec(`ALTER TABLE assets ADD COLUMN source TEXT NOT NULL DEFAULT 'user'`);
      }
      if (!cols.some((c) => c.name === "source_meta")) {
        db.exec(`ALTER TABLE assets ADD COLUMN source_meta TEXT`);
      }
      db.exec(`CREATE INDEX IF NOT EXISTS idx_assets_source_profile ON assets(source, profile_id)`);
    })();
  },

  // 评论采集接线的前置:note_comments 补 platform_comment_id、author_id 放开 NOT NULL
  // (注:本文件的 "vN" 标签只是可读性注释,版本号以数组下标为准,不写数字避免对不上)
  //
  // 为什么(2026-09-21,见 docs/28-comments-insight.md):
  // - platform_comment_id:表里原本没有平台评论 id 的落脚点(id 是自生成的 cmt_*、
  //   author_id 是作者 id)。而自动读评论是「每次刷新读一遍」的可重复操作,没有判重键
  //   就会每读一次堆一批重复行。
  // - author_id 放开可空:适配器返回的 CommentItem 根本没有作者 id(小红书 DOM 未抓),
  //   手动录入同样没有;NOT NULL 会逼着写库方伪造一个值。
  //
  // SQLite 不支持 ALTER COLUMN,放开 NOT NULL 只能重建表。整段一个事务:
  // 建新表 → 拷数据 → 删旧表 → 改名 → 重建索引,任何一步失败整体回滚。
  // 索引会随 DROP TABLE 消失,所以必须显式重建。
  // 幂等靠 PRAGMA 自检:已是新形态(有 platform_comment_id 且 author_id 可空)直接跳过。
  (db) => {
    db.transaction(() => {
      const cols = db.prepare(`PRAGMA table_info(note_comments)`).all() as Array<{
        name: string;
        notnull: number;
      }>;
      const hasPlatformId = cols.some((c) => c.name === "platform_comment_id");
      const authorIdNotNull = cols.find((c) => c.name === "author_id")?.notnull === 1;
      if (hasPlatformId && !authorIdNotNull) return;

      db.exec(`
      CREATE TABLE note_comments_new (
        id TEXT PRIMARY KEY,
        record_id TEXT NOT NULL,
        platform_comment_id TEXT,
        author_id TEXT,
        author_name TEXT NOT NULL,
        author_followers BIGINT,
        content TEXT NOT NULL,
        published_at BIGINT NOT NULL,
        likes BIGINT NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'manual',
        is_high_intent INTEGER NOT NULL DEFAULT 0,
        ai_reply TEXT,
        clustered_at BIGINT,
        created_at BIGINT NOT NULL
      );
      INSERT INTO note_comments_new (
        id, record_id, author_id, author_name, author_followers, content,
        published_at, likes, source, is_high_intent, ai_reply, clustered_at, created_at
      )
      SELECT
        id, record_id, author_id, author_name, author_followers, content,
        published_at, likes, source, is_high_intent, ai_reply, clustered_at, created_at
      FROM note_comments;
      DROP TABLE note_comments;
      ALTER TABLE note_comments_new RENAME TO note_comments;

      CREATE INDEX IF NOT EXISTS idx_note_comments_record ON note_comments(record_id);
      CREATE INDEX IF NOT EXISTS idx_note_comments_high_intent ON note_comments(is_high_intent);

      -- 判重键:同一 record 下同一条平台评论只应有一行。部分索引把 NULL 排除在外,
      -- 手动录入(没有平台 id)因此不参与判重 —— 用户主动贴的,归用户管。
      CREATE UNIQUE INDEX IF NOT EXISTS uq_note_comments_platform
        ON note_comments(record_id, platform_comment_id)
        WHERE platform_comment_id IS NOT NULL;
      `);
    })();
  },

  // 最新 · 转化归因移除后的清理(2026-09-21)
  // 归因并入 AI 周报(见 docs/02 §3.7 的定位修订),客户端埋点链路整体删除。
  //
  // 为什么**必须新加一块**而不是改 v6:applyMigrations 从 user_version 续跑,老库的
  // user_version 早就等于当时的 MIGRATIONS.length —— 改写 v6 永远不会再执行,
  // 「收敛掉废弃表」就成了空话(实测:老库改完仍留着 funnel_events)。
  // 新块排在这里,老库下次启动就会跑到并真正删掉它;新库在 v6 建完、这里立刻删掉。
  `DROP TABLE IF EXISTS funnel_events;`,

  // 同一任务的删除后重发：保留旧作品历史及其指标，新作品关联被替代记录。
  (db) => {
    db.transaction(() => {
      const cols = db.prepare(`PRAGMA table_info(publish_records)`).all() as Array<{ name: string }>;
      if (!cols.some(c => c.name === "deleted_at")) db.exec(`ALTER TABLE publish_records ADD COLUMN deleted_at BIGINT`);
      if (!cols.some(c => c.name === "deletion_confirmed_by")) db.exec(`ALTER TABLE publish_records ADD COLUMN deletion_confirmed_by TEXT`);
      if (!cols.some(c => c.name === "replaces_record_id")) db.exec(`ALTER TABLE publish_records ADD COLUMN replaces_record_id TEXT`);
    })();
  },

  // · media_accounts 记「当时签的是哪一版告知书」(issue #340)
  //
  // 原先只存 consent_at 时间戳。文书会改(2026-09-22 刚把《自动发布风险告知》
  // 从 v1 重写成 v2),只存时间戳就没法回答「这个账号同意的是哪一版」——
  // 于是文书里那句「修订后重新征求您的同意」根本写不出口,落款显示的
  // 「签署版本」也只能显示**当前**版本而不是**当时签**的那一版。
  //
  // nullable 且**不回填**:老账号这列是 NULL,语义是「版本未知」而不是「过期」——
  // 判过期的 isConsentStale() 把 NULL 当未知,不会把已有账号拦下来重签。
  // 回填是不可能的:当时那份文书没记版本,我们无从知道他们签的是 v1 还是别的。
  //
  // 沿 v8 模式(函数式 + PRAGMA 自省):SQLite 的 ADD COLUMN 不支持 IF NOT EXISTS。
  (db) => {
    db.transaction(() => {
      const cols = db.prepare(`PRAGMA table_info(media_accounts)`).all() as Array<{ name: string }>;
      if (!cols.some(c => c.name === "consent_version")) {
        db.exec(`ALTER TABLE media_accounts ADD COLUMN consent_version TEXT`);
      }
    })();
  },

  // · publish_records 记「当初发的是哪一版文案」(issue:核对已发布作品链接)
  //
  // 「核对已发布作品链接」原先拿**屏幕上当前选中的那一版**去比对标题。一个任务一次
  // 生成 2~3 个方案,用户发的是第 2 版、回来时界面停在默认的第 1 版,核对就拿着别的
  // 版本的标题去比对已发布的作品 —— 服务端按 variantId 取标题取到的是**另一版**,
  // 于是 400「作品身份、标题或链接与当前任务不符」。
  //
  // nullable 且**不回填**:老记录这列是 NULL,语义是「版本未知」,现有代码对 NULL 的
  // 处理是退回屏幕上选中的那版,行为不变。回填要靠标题去猜是哪个 variant —— 猜错会把
  // 错的版本写进库里,比空着更难查。
  //
  // 沿 v8/v12 模式(函数式 + PRAGMA 自省):SQLite 的 ADD COLUMN 不支持 IF NOT EXISTS。
  (db) => {
    db.transaction(() => {
      const cols = db.prepare(`PRAGMA table_info(publish_records)`).all() as Array<{ name: string }>;
      if (!cols.some(c => c.name === "variant_id")) {
        db.exec(`ALTER TABLE publish_records ADD COLUMN variant_id TEXT`);
      }
    })();
  },

  // v14:对话消息带上「发这句话时用户在看什么」(docs/43 §2.2)
  //
  // 就地对话(右侧抽屉)发出的每一句都可能带着一个对象(「这篇稿子」「这条作品」)。
  // 不落库的话,关掉应用再打开,历史里那句「第二段太硬」就再也看不出改的是哪一篇 ——
  // 而事后查「AI 怎么把我另一篇改了」时,这是唯一的证据。
  //
  // 存 JSON 字符串而不是拆成几列:它**不参与查询**,拆列只会换来一次次迁移。
  // nullable 且不回填:老消息是 NULL,读端 `parseViewContext` 当没有,行为不变。
  //
  // 与服务端 `0023_chat_message_view_context.sql` 成对(三端 schema 必须一致)。
  // 沿 v8/v12/v13 模式(函数式 + PRAGMA 自省):SQLite 的 ADD COLUMN 不支持 IF NOT EXISTS。
  (db) => {
    db.transaction(() => {
      const cols = db.prepare(`PRAGMA table_info(chat_messages)`).all() as Array<{ name: string }>;
      if (!cols.some(c => c.name === "view_context")) {
        db.exec(`ALTER TABLE chat_messages ADD COLUMN view_context TEXT`);
      }
    })();
  },

  // v15:账号级数据的历史快照(docs/46 §6)
  //
  // `media_accounts` 上的 follower_count 等 5 列只存**当前**值,每次刷新被覆盖 ——
  // 于是「这周粉丝涨了多少」答不了。画不出账号趋势的原因不是没数据,是数据被自己覆盖掉了。
  // 这张表每次刷新追加一行,不覆盖。
  //
  // 只存四个累计数,不含 creator_overview:后者是平台算好的一段区间(近 30 日),
  // 不是时间点上的值,混进同一条曲线会变成两种口径叠在一起。
  //
  // 与服务端 `0024_account_stat_snapshots.sql` 成对(三端 schema 必须一致)。
  `
  CREATE TABLE IF NOT EXISTS account_stat_snapshots (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    captured_at INTEGER NOT NULL,
    follower_count INTEGER,
    following_count INTEGER,
    note_count INTEGER,
    total_likes INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_account_snapshots_account ON account_stat_snapshots(account_id);
  `,

  // 平台上已有作品归属到具体账号，保留与 Gravity 发布任务的来源差异。
  (db) => {
    db.transaction(() => {
      const cols = db.prepare(`PRAGMA table_info(publish_records)`).all() as Array<{ name: string }>;
      if (!cols.some(c => c.name === "account_id")) db.exec(`ALTER TABLE publish_records ADD COLUMN account_id TEXT`);
      if (!cols.some(c => c.name === "source")) db.exec(`ALTER TABLE publish_records ADD COLUMN source TEXT NOT NULL DEFAULT 'gravity'`);
      if (!cols.some(c => c.name === "title")) db.exec(`ALTER TABLE publish_records ADD COLUMN title TEXT`);
      if (!cols.some(c => c.name === "platform_note_id")) db.exec(`ALTER TABLE publish_records ADD COLUMN platform_note_id TEXT`);
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS uq_publish_account_note ON publish_records(account_id, platform_note_id) WHERE account_id IS NOT NULL AND platform_note_id IS NOT NULL AND deleted_at IS NULL`);
    })();
  },
  `
  CREATE TABLE IF NOT EXISTS chat_memory (
    session_id TEXT PRIMARY KEY REFERENCES chat_sessions(id) ON DELETE CASCADE,
    data TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS media_account_links (
    id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, account_id TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0, detached INTEGER NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_media_account_link ON media_account_links(profile_id, account_id);
  DROP INDEX IF EXISTS uq_publish_account_note;
  CREATE UNIQUE INDEX uq_publish_account_note ON publish_records(profile_id, account_id, platform_note_id)
  WHERE account_id IS NOT NULL AND platform_note_id IS NOT NULL AND deleted_at IS NULL;
  `,
  (db) => {
    const columns = db.prepare("PRAGMA table_info(plan_tasks)").all() as {name:string}[];
    if (!columns.some(column => column.name === "workflow_started_at")) {
      db.exec(`ALTER TABLE plan_tasks ADD COLUMN workflow_started_at INTEGER NOT NULL DEFAULT ${Date.now()}`);
    }
  },
  `
  CREATE TABLE IF NOT EXISTS workflow_canvases (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    task_id TEXT,
    name TEXT NOT NULL,
    is_template INTEGER NOT NULL DEFAULT 0,
    nodes_json TEXT NOT NULL,
    edges_json TEXT NOT NULL,
    viewport_json TEXT,
    run_state_json TEXT,
    final_asset_id TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_canvases_profile_updated ON workflow_canvases(profile_id, updated_at);
  CREATE INDEX IF NOT EXISTS idx_canvases_task ON workflow_canvases(task_id);
  `,
];

/**
 * 把 MIGRATIONS 从当前 user_version 起按序应用到 db。
 *
 * 设计要点(保守策略,与原 storage.ts 内联循环行为完全一致):
 * - **不**在外层包 db.transaction():SQLite DDL 不走事务,中间崩了可能留
 *   半成品表(原 storage.ts 的注释明确这一点)。失败回滚责任在调用方的
 *   try/catch(storage.ts 那里 close + 报错)。函数值型 migration(v2)
 *   自己内部会 db.transaction() 包裹,自带原子性。
 * - 返回应用后的 user_version(便于测试断言)。
 * - 故意不依赖 storage.ts / Electron,可被 vitest 直接 import 测试。
 */
export function applyMigrations(db: Database.Database): number {
  const current = db.pragma("user_version", { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    const m = MIGRATIONS[v];
    if (typeof m === "string") {
      db.exec(m);
    } else {
      m(db);
    }
  }
  db.pragma(`user_version = ${MIGRATIONS.length}`);
  return db.pragma("user_version", { simple: true }) as number;
}
