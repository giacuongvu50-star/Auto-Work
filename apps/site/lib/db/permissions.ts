import type { PoolClient } from "pg";
import { getPool, getMigrationPool } from "./client";

const identifier = (value: string) => `"${value.replace(/"/g, '""')}"`;

/** 在迁移连接上授予日常连接 DML；不授予 CREATE、TRUNCATE 或所有权。 */
export async function grantRuntimeAccess(client: Pick<PoolClient, "query">, schema: string): Promise<void> {
  if (getPool() === getMigrationPool()) return;
  const { rows: [runtime] } = await getPool().query<{ role: string; database: string; privileged: boolean }>(
    `SELECT current_user AS role, current_database() AS database,
      (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls) AS privileged
      FROM pg_roles WHERE rolname=current_user`,
  );
  const { rows: [migration] } = await client.query<{ role: string; database: string }>(
    "SELECT current_user AS role, current_database() AS database",
  );
  if (!runtime || runtime.role === migration.role || runtime.database !== migration.database || runtime.privileged) {
    throw new Error("数据库权限分离配置无效：业务与迁移角色必须不同、连接同一数据库，且业务角色不得拥有管理权限");
  }
  const { rows: [access] } = await getPool().query<{ unsafe: boolean }>(
    `SELECT has_database_privilege(current_database(), 'CREATE')
      OR has_database_privilege(current_database(), 'TEMP')
      OR has_schema_privilege($1, 'CREATE') OR pg_has_role(current_user, $2, 'MEMBER')
      OR EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname=$1 AND c.relkind IN ('r','p','v','m','S','f')
          AND (c.relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)
               OR (c.relkind IN ('r','p','f') AND has_table_privilege(c.oid, 'TRUNCATE,TRIGGER')))
      ) AS unsafe`,
    [schema, migration.role],
  );
  if (access.unsafe) throw new Error("业务角色仍拥有 DDL、对象所有权、TRUNCATE/TRIGGER 权限或迁移角色成员资格，请先收紧权限");
  const target = identifier(schema), role = identifier(runtime.role);
  await client.query(`GRANT USAGE ON SCHEMA ${target} TO ${role}`);
  await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${target} TO ${role}`);
  await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${target} TO ${role}`);
  if (schema === "public") await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON public.admin_audit_events FROM ${role}`);
  const tracker = schema === "public" ? "schema_migrations" : "tenant_migrations";
  await client.query(`REVOKE INSERT, UPDATE, DELETE ON ${target}.${identifier(tracker)} FROM ${role}`);
}
