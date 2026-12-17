-- 档位权益 + 管理员可调 + 覆写审计(2026-09-21,见 docs/30-plan-entitlements.md)
--
-- 本迁移做三件事:
--   1. plans.entitlements —— 档位权益的**基线值**,由代码 PLANS_SEED upsert 维护
--   2. plan_overrides     —— 管理员改的**覆写值**,追加式写入
--   3. users.role / users.can_write —— 管理员角色(只读 vs 可写)
--
-- 为什么权益与 token 配额并存:token 配额是**成本护栏**(防滥用),权益是**产品边界**
-- (档案数 / 绑定账号数 / 每月发布条数)。两者不互相替代,用户侧只展示权益。

-- ── 1) 档位权益基线 ──────────────────────────────────────────────
-- 与 monthly_quota 同级:jsonb,形如
--   { "maxProfiles": 3, "maxAccounts": 5, "monthlyPublishLimit": 60 }
-- 默认空对象而非 NULL —— 读取层可以直接展开,不必到处判空。
ALTER TABLE plans ADD COLUMN IF NOT EXISTS entitlements jsonb NOT NULL DEFAULT '{}'::jsonb;

-- ── 2) 覆写表(追加式,不 UPDATE) ─────────────────────────────────
-- 为什么追加式:审计历史天然就有(按 created_at 倒序即完整变更史),不用另建历史表;
-- 「恢复默认」也留痕(value = null 表示回到代码 seed 值),不会出现「谁在什么时候把它
-- 改回去的,没人知道」。每个 (plan_id, field) 取最新一条即生效值。
--
-- 不给 updated_by 设外键:追加式记录要能在用户注销后独立存活(与 usage_records 同风格),
-- 所以冗余存邮箱 —— 追人靠邮箱,不靠一行可能已经不存在的 users 记录。
CREATE TABLE IF NOT EXISTS plan_overrides (
  id               text PRIMARY KEY,
  plan_id          text NOT NULL,
  field            text NOT NULL,
  value            jsonb,
  reason           text,
  updated_by_email text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_plan_overrides_lookup
  ON plan_overrides(plan_id, field, created_at DESC);

-- ── 3) 管理员角色 ────────────────────────────────────────────────
-- 现在 requireAdmin 只认 GRAVITY_ADMIN_EMAILS(部署时配的环境变量),区分不出「能看」
-- 和「能改」。加两个字段:
--   role      —— 能不能进后台
--   can_write —— 能不能改(默认 false,即**只读**)
-- Owner 由 GRAVITY_OWNER_EMAILS 引导(env,解决「第一个能授权的人从哪来」),
-- 运行时授权走本表。
--
-- ⚠️ 这是行为变更:引入 can_write 后,未经授权的 admin 会从「能写」变成「只读」。
ALTER TABLE users ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'user';
ALTER TABLE users ADD COLUMN IF NOT EXISTS can_write boolean NOT NULL DEFAULT false;

-- 用 CHECK 而不是 PG enum:角色增减时改约束比改 enum 简单
-- (本仓库既有风格,见 tenant/0013_billing.sql 的 quota_kind CHECK)。
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('user', 'admin', 'owner'));
