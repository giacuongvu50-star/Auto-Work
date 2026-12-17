#!/usr/bin/env bash
# 只允许恢复到明确命名的、尚不存在的测试库；不会覆盖生产库。
set -euo pipefail
umask 077
: "${PGSERVICE:?配置恢复演练服务器连接 PGSERVICE}"
: "${BACKUP_AGE_IDENTITY:?配置离线 age 私钥路径}"
: "${RESTORE_DB:?指定新的 gravity_restore_check_* 测试库}"
[[ "$RESTORE_DB" =~ ^gravity_restore_check_[a-z0-9_]+$ ]] || { echo "拒绝恢复到非演练库" >&2; exit 1; }
[[ $# == 1 && -f "$1" ]] || { echo "用法: verify-restore.sh backup.dump.age" >&2; exit 1; }
for binary in age createdb pg_restore psql; do command -v "$binary" >/dev/null; done
# createdb 在目标已存在时失败；失败时绝不自动删除用户已有数据库。
createdb --no-password "$RESTORE_DB"
age -d -i "$BACKUP_AGE_IDENTITY" "$1" | pg_restore --no-password --exit-on-error --single-transaction --no-owner --no-privileges --dbname="$RESTORE_DB"
psql --no-password -X -v ON_ERROR_STOP=1 --dbname="$RESTORE_DB" <<'SQL'
SELECT count(*) AS users FROM public.users;
SELECT count(*) AS sessions FROM public.sessions;
SELECT count(*) AS migrations FROM public.schema_migrations;
SELECT count(*) AS tenant_schemas FROM information_schema.schemata WHERE schema_name LIKE 'tenant\_%' ESCAPE '\';
SQL
printf '恢复成功: %s。请核对用户/租户/计费样本，再手动删除演练库。\n' "$RESTORE_DB"
