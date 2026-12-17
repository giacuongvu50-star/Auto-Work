-- 评审 §3 段账号级数据:media_accounts 加 5 列(粉丝/关注/笔记数/总获赞/上次同步时间)
-- 双端同构:本 SQL + apps/site/lib/db/tenantSchema.ts + packages/core/src/db/schema.ts +
-- apps/desktop/src/main/migrations.ts v8 列名/类型必须保持一致。
--
-- ALTER TABLE ADD COLUMN 不可幂等(IF NOT EXISTS 8.0 之前不支持),但每次启动迁移都
-- 跑 schema_migrations 检查,已应用的 skip,这里只用裸 ADD COLUMN 即可。
-- 4 个数 + 1 时间戳,nullable —— 老数据这 5 列是 NULL,UI 显示"—" + 引导刷新。

ALTER TABLE media_accounts ADD COLUMN IF NOT EXISTS follower_count bigint;
ALTER TABLE media_accounts ADD COLUMN IF NOT EXISTS following_count bigint;
ALTER TABLE media_accounts ADD COLUMN IF NOT EXISTS note_count bigint;
ALTER TABLE media_accounts ADD COLUMN IF NOT EXISTS total_likes bigint;
ALTER TABLE media_accounts ADD COLUMN IF NOT EXISTS last_stats_sync_at bigint;
