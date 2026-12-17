-- usage_records 增加 estimated 标记(public schema)
-- 配套:docs/24 §5.5「中途断连」+ issue #330
--
-- 客户端中途断连(取消 / 断网)时,流正常结束的 done 分支走不到、上游 usage 帧可能也没到,
-- 这时按已回传内容估算入账 —— 这一列就是用来区分「实际」与「估算」的,免得月底对账
-- 把估算当实测算。默认 false:既有行与正常完成路径都是实际值。
ALTER TABLE usage_records
  ADD COLUMN IF NOT EXISTS estimated boolean NOT NULL DEFAULT false;
