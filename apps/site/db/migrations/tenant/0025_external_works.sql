-- 绑定账号下的平台旧作品：来源、标题与作品 ID 独立于 Gravity 内容任务。
ALTER TABLE publish_records ADD COLUMN IF NOT EXISTS account_id text;
ALTER TABLE publish_records ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'gravity';
ALTER TABLE publish_records ADD COLUMN IF NOT EXISTS title text;
ALTER TABLE publish_records ADD COLUMN IF NOT EXISTS platform_note_id text;
CREATE UNIQUE INDEX IF NOT EXISTS uq_publish_account_note
  ON publish_records(account_id, platform_note_id)
  WHERE account_id IS NOT NULL AND platform_note_id IS NOT NULL AND deleted_at IS NULL;
