-- 参考视频素材元数据(决策 §17 reference videos 设计)
--
-- ALTER TABLE assets 加 2 列(source / source_meta):
-- - source: 'user' | 'reference'——区分用户手传 vs 账号拉取
-- - source_meta: jsonb——reference 类型存平台元数据(noteId / url / author / stats / styleHint)
--
-- user (default 'user') is backwards-compatible with existing rows.
-- reference 来源的视频有完整 source_meta(xhs 创作者后台从「我的收藏」拉取),
-- 供 LLM 生成内容时拼 prompt 用,贴近用户品味。

ALTER TABLE assets ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'user';
ALTER TABLE assets ADD COLUMN IF NOT EXISTS source_meta jsonb;

-- 索引:reference 来源按平台 + profile 拉取 / 过滤
CREATE INDEX IF NOT EXISTS idx_assets_source_profile ON assets(source, profile_id);
