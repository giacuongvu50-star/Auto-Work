-- 插件定时核实已发布作品是否还在平台上。
-- 只记录核实结果和「疑似删除」提示；真正的删除仍由用户确认（docs/53）。
ALTER TABLE publish_records ADD COLUMN IF NOT EXISTS last_verified_at BIGINT;
ALTER TABLE publish_records ADD COLUMN IF NOT EXISTS missing_checks INTEGER NOT NULL DEFAULT 0;
ALTER TABLE publish_records ADD COLUMN IF NOT EXISTS deletion_suspected_at BIGINT;
ALTER TABLE publish_records ADD COLUMN IF NOT EXISTS verification_detail TEXT;
