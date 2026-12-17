-- profiles 软删(M2 多档案回收站):与客户端 migrations.ts v3 对齐。
-- null = 活跃;非空 = 已归档,15 天后可永久清除。
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS deleted_at bigint;
-- 部分索引:只索引「已归档」行,体积小、查询快(PR #150 review 中等 M5)。
-- 索引名保持与 lib/db/tenantSchema.ts 声明同步(CLAUDE.md 硬约束)。
CREATE INDEX IF NOT EXISTS idx_profiles_deleted
  ON profiles(deleted_at)
  WHERE deleted_at IS NOT NULL;
