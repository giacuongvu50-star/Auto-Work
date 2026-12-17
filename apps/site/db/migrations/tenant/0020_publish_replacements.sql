-- 同一日历任务可关联多次发布。旧作品删除后保留历史与指标，新作品指向被替代记录。
ALTER TABLE publish_records ADD COLUMN IF NOT EXISTS deleted_at bigint;
ALTER TABLE publish_records ADD COLUMN IF NOT EXISTS deletion_confirmed_by text;
ALTER TABLE publish_records ADD COLUMN IF NOT EXISTS replaces_record_id text;
