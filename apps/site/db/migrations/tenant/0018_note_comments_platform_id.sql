-- 评论采集接线的前置(2026-09-21,见 docs/28-comments-insight.md)
--
-- 与客户端 SQLite 的 note_comments 重建迁移同构(三端 schema 必须一致,见 CLAUDE.md):
-- - platform_comment_id:平台评论 id,判重键。表里原本没有它的落脚点(id 是自生成的、
--   author_id 是作者 id),而自动读评论是「每次刷新读一遍」的可重复操作,
--   没有判重键每读一次就翻一倍。
-- - author_id 放开 NOT NULL:适配器返回的 CommentItem 没有作者 id(小红书 DOM 未抓),
--   手动录入同样没有;NOT NULL 会逼着写库方伪造一个值。
--
-- PG 支持直接改,不像 SQLite 需要重建表。
-- 全部幂等:ADD COLUMN IF NOT EXISTS / DROP NOT NULL 对已是目标形态的列是空操作。

ALTER TABLE note_comments ADD COLUMN IF NOT EXISTS platform_comment_id text;
ALTER TABLE note_comments ALTER COLUMN author_id DROP NOT NULL;

-- 判重键:同一 record 下同一条平台评论只应有一行。部分索引把 NULL 排除在外,
-- 手动录入(没有平台 id)因此不参与判重。
CREATE UNIQUE INDEX IF NOT EXISTS uq_note_comments_platform
  ON note_comments(record_id, platform_comment_id)
  WHERE platform_comment_id IS NOT NULL;
