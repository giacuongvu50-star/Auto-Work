-- 发布记录带上「当初发的是哪一版文案」(2026-09-23)
--
-- 与客户端 SQLite 的 publish_records 加列迁移同构(三端 schema 必须一致,见 CLAUDE.md):
-- - packages/core/src/db/schema.ts 的 publishRecords
-- - apps/desktop/src/main/migrations.ts 的 MIGRATIONS 末位块
-- - apps/site/lib/db/publishedNoteRepo.ts 等写入点
--
-- 起因:「核对已发布作品链接」原先拿**屏幕上当前选中的那一版**去比对标题。一个任务
-- 一次会生成 2~3 个方案,用户发的是第 2 版、回来时界面停在默认的第 1 版,核对就拿着
-- 别的版本的标题去比对已发布的作品 —— 服务端按 variantId 取标题,取到的是**另一版**,
-- 于是 400「作品身份、标题或链接与当前任务不符」。发布记录自己说不出当初发的是哪一版,
-- 只能靠 publish_jobs 反查;而手动补录登记的作品**根本没有 job**。
--
-- nullable 且**不回填**:老记录这列是 NULL,语义是「版本未知」。现有代码对 NULL 的
-- 处理是退回到屏幕上选中的那版,行为不变。回填要靠标题去猜是哪个 variant —— 猜错
-- 会把错的版本写进库里,比空着更难查。
--
-- 幂等:ADD COLUMN IF NOT EXISTS 对已是目标形态的列是空操作。

ALTER TABLE publish_records ADD COLUMN IF NOT EXISTS variant_id text;
