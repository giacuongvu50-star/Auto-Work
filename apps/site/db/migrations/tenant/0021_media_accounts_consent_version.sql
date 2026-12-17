-- 同意记录带上「当时签的是哪一版告知书」(2026-09-22,issue #340)
--
-- 与客户端 SQLite 的 media_accounts 加列迁移同构(三端 schema 必须一致,见 CLAUDE.md):
-- - packages/core/src/db/schema.ts 的 mediaAccounts
-- - apps/desktop/src/main/migrations.ts 的 MIGRATIONS 末位块
-- - apps/site/lib/db/tenantSchema.ts 的 mediaAccounts
--
-- 原先只存 consent_at 时间戳。文书会改(2026-09-22 把《自动发布风险告知》从 v1
-- 重写成 v2),只存时间戳就没法回答「这个账号同意的是哪一版」—— 于是文书里那句
-- 「修订后重新征求您的同意」根本写不出口,落款显示的「签署版本」也只能显示
-- **当前**版本,而不是**当时签**的那一版。
--
-- nullable 且**不回填**:老账号这列是 NULL,语义是「版本未知」而不是「过期」——
-- 判过期的 core 的 isConsentStale() 把 NULL 当未知,不会把已有账号拦下来重签。
-- 回填也不可能:当时那份文书没记版本,无从知道他们签的是 v1 还是别的,
-- 猜一个填进去等于伪造凭据。
--
-- 幂等:ADD COLUMN IF NOT EXISTS 对已是目标形态的列是空操作。

ALTER TABLE media_accounts ADD COLUMN IF NOT EXISTS consent_version text;
