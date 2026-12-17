-- 评审 #177:防御性补删幽灵 default 档案。
--
-- 0005 已固化(列名与 NOT EXISTS 列表锁死,禁止回改);但 0005 不引用新建表 media_accounts /
-- publish_jobs,如果有 default profile_id 行残留在这两张表上,幽灵清理会漏。
--
-- 本迁移 0007 是 0005 的"超集 + 修补":
-- 1) 重新跑 DELETE FROM profiles WHERE id='default' AND data='{}'::jsonb,条件覆盖
--    0005 的 10 张表 + 新加的 media_accounts / publish_jobs,严格遵循"无任何业务
--    数据挂在 default profile_id 上"。
-- 2) 清 tenant_kv.active_profile_id 若指向已被删的 default。
--
-- 老租户(已跑过 0005):0005 已删 default,本迁移 0 行命中,幂等。
-- 新租户(从 0001 起跑):0005 先跑(老 10 表 NOT EXISTS,正常),0006 建新表,
-- 0007 跑(默认无 default 行,0 命中)。三步独立,顺序安全。

DELETE FROM profiles
WHERE id = 'default'
  AND data = '{}'::jsonb
  AND NOT EXISTS (SELECT 1 FROM plans              WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM plan_tasks         WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM contents           WHERE profile_id = 'default')
  -- assets.profile_id 可空(共享素材挂 null),不会被误算进来
  AND NOT EXISTS (SELECT 1 FROM assets             WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM publish_records    WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM metric_entries     WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM weekly_reviews     WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM chat_sessions      WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM diagnoses          WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM strategies         WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM media_accounts     WHERE profile_id = 'default')
  AND NOT EXISTS (SELECT 1 FROM publish_jobs       WHERE profile_id = 'default');

-- 活跃指针若还指着刚被删掉的幽灵档案,一并清掉
DELETE FROM tenant_kv
WHERE key = 'active_profile_id'
  AND value = 'default'
  AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = 'default');