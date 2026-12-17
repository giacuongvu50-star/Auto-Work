-- 0002 的 default 档案兜底是给「单档案时代已有数据」用的,但 ensureTenantMigrated
-- 对全新租户 schema 也照跑一遍 —— 结果每个新注册账号一上来就有一个 data='{}' 的
-- 空产品档案,后果:
--   1. /workbench/state 的 profile 非空 → 客户端认为已建档;
--   2. B 线(从零起一个号)用户被钉死成 product 档案;
--   3. buildSystemContext 走 product 分支读 profile.problem.slice() → TypeError,
--      新用户发第一条聊天消息即崩。
--
-- 这里只删「确实是幽灵」的那一个:data 为空对象、且没有任何业务数据挂在它下面。
-- 真实使用过的 default 档案(有 data 或有关联数据)一律不动。
-- 幂等:重跑时条件不再成立,不做任何事。

-- 判定与客户端 hasRealProfile 对齐:客户端看 name 为空即视同未建档,这里看 data 为空对象。
-- ⚠️ 若日后给 default 种子塞占位字段(如 {"name":""}),此处条件需同步改成
--    data->>'name' IS NULL OR data->>'name' = '',否则服务端与客户端判定会再次分裂。
--
-- ⚠️ 下方 DELETE WHERE 子句里那 10 条 NOT EXISTS 是本迁移正确性的关键。
--    **新增业务表(且该表有 profile_id 列)时,必须在 profiles DELETE 之前
--    在这里补一条对应的 AND NOT EXISTS (SELECT 1 FROM <new_table> WHERE profile_id = 'default')**。
--    否则一旦有新表的某条数据挂在 default profile_id 上,本迁移会卡在 WHERE 条件不满足,
--    永远无法删除 default 档案,幽灵问题死灰复燃。
--    当前覆盖:plans / plan_tasks / contents / assets / publish_records /
--             metric_entries / weekly_reviews / chat_sessions / diagnoses / strategies。
DELETE FROM profiles
WHERE id = 'default'
  AND data = '{}'::jsonb
  AND NOT EXISTS (SELECT 1 FROM plans           WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM plan_tasks      WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM contents        WHERE profile_id = 'default')
  -- assets.profile_id 可空(共享素材挂 null),不会被误算进来
  AND NOT EXISTS (SELECT 1 FROM assets          WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM publish_records WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM metric_entries  WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM weekly_reviews  WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM chat_sessions   WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM diagnoses       WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM strategies      WHERE profile_id = 'default');

-- 活跃指针若还指着刚被删掉的幽灵档案,一并清掉(否则 /profiles 查不到会返回 null,
-- 但 kv 里留着脏值,切换档案时容易再踩)
DELETE FROM tenant_kv
WHERE key = 'active_profile_id'
  AND value = 'default'
  AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = 'default');
