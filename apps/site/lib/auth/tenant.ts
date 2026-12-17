import type { PoolClient } from "pg";

/**
 * 多租户 schema-per-tenant(技术方案 §3.9):注册即建租户 schema。
 * 领域表在实施顺序 ④ 经 tenant_migrations 机制按需懒应用。
 */

/** 租户 schema 名:tenant_<uuid 去横线>,只含小写字母数字下划线,校验后才可拼 SQL */
export function tenantSchemaName(userId: string): string {
  const safe = userId.replace(/-/g, "");
  if (!/^[a-z0-9_]+$/.test(safe)) throw new Error("非法用户 id,无法生成租户 schema 名");
  return `tenant_${safe}`;
}

/**
 * 建租户 schema 与迁移跟踪表。exec 传注册事务的 client,保证与 users 行同生共死(审查 #28)。
 */
export async function createTenantSchema(exec: Pick<PoolClient, "query">, userId: string): Promise<void> {
  const name = tenantSchemaName(userId);
  await exec.query(`CREATE SCHEMA IF NOT EXISTS "${name}"`);
  await exec.query(`
    CREATE TABLE IF NOT EXISTS "${name}".tenant_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}
