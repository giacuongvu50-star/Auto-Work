-- 待支付订单可由用户主动取消(docs/24 §6.7,2026-09-22 定)
--
-- payment_intents.status 增加 canceled。原约束只有 pending / succeeded / failed /
-- refunded —— 没有「用户主动撤销」的落脚点,弃单只能永远挂在 pending,订阅页那条
-- 「有一笔待支付订单」也就永远消不掉。
--
-- 为什么不复用 failed:那会让「用户主动取消」和「扣款失败」在数据里混成一种,
-- 事后看弃单率 / 排查支付故障都会读错。
--
-- PG 改 CHECK 约束只能 DROP + ADD。迁移本身由 schema_migrations 表保证只跑一次,
-- 这里的 IF EXISTS 是给手工重跑兜底。

ALTER TABLE payment_intents DROP CONSTRAINT IF EXISTS payment_intents_status_chk;
ALTER TABLE payment_intents ADD CONSTRAINT payment_intents_status_chk
  CHECK (status IN ('pending','succeeded','failed','refunded','canceled'));
