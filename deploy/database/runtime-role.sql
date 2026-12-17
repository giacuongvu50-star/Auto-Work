-- 使用当前对象所有者连接，psql -X -v ON_ERROR_STOP=1 -v runtime_role=gravity_runtime -f ...
-- 先由 DBA 创建新的 LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS 角色。
-- 不在脚本或命令行写密码；使用 psql 的 \password 交互设置。
\set ON_ERROR_STOP on
BEGIN;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SELECT format('REVOKE CREATE ON DATABASE %I FROM PUBLIC', current_database()) \gexec
SELECT format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database()) \gexec
SELECT format('REVOKE ALL ON DATABASE %I FROM %I', current_database(), :'runtime_role') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), :'runtime_role') \gexec
SELECT format('REVOKE CREATE ON SCHEMA %I FROM %I', nspname, :'runtime_role')
FROM pg_namespace WHERE nspname='public' OR nspname LIKE 'tenant\_%' ESCAPE '\' \gexec
-- 业务表权限由启动迁移和租户迁移授予；角色不得加入对象所有者角色。
COMMIT;
