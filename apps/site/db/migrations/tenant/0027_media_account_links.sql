-- 登录连接仍由 media_accounts.id 标识；旧 profile_id 仅保留来源和兼容归属。
CREATE TABLE IF NOT EXISTS media_account_links (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  detached BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_media_account_link ON media_account_links(profile_id, account_id);

-- 同一连接可被多个档案使用；作品记录仍按档案独立管理。
DROP INDEX IF EXISTS uq_publish_account_note;
CREATE UNIQUE INDEX uq_publish_account_note ON publish_records(profile_id, account_id, platform_note_id)
WHERE account_id IS NOT NULL AND platform_note_id IS NOT NULL AND deleted_at IS NULL;
