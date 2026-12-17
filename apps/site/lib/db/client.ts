import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { auditPool } from "./auditContext";
import * as schema from "./schema";

/**
 * PostgreSQL 连接(与官网同机,见技术方案 §3.9)。
 * 按需懒加载:DATABASE_URL 未配置时不建池(开发环境回退 JSON,见 lib/content.ts)。
 * 池挂在 globalThis,避免 dev 热重载时重复建池。
 */

const globalForDb = globalThis as unknown as { __gravityPgPool?: Pool; __gravityMigrationPool?: Pool };

export function getPool(): Pool {
  if (!process.env.DATABASE_URL) {
    throw new Error("未配置 DATABASE_URL:官网内容存储需要 PostgreSQL(技术方案 §3.9)");
  }
  globalForDb.__gravityPgPool ??= new Pool({ connectionString: process.env.DATABASE_URL,
    max: 10, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000,
    statement_timeout: 30_000, idle_in_transaction_session_timeout: 30_000,
    application_name: "gravity-runtime",
  });
  return auditPool(globalForDb.__gravityPgPool);
}

/** 生产必须分离迁移角色；仅开发与测试允许共享角色。 */
export function getMigrationPool(): Pool {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) {
    if (process.env.NODE_ENV === "production" || process.env.DB_REQUIRE_SEPARATE_MIGRATIONS === "true") throw new Error("必须配置独立的 MIGRATION_DATABASE_URL");
    return getPool();
  }
  const runtime = new URL(process.env.DATABASE_URL ?? "");
  const migration = new URL(url);
  if (runtime.hostname !== migration.hostname || (runtime.port || "5432") !== (migration.port || "5432") ||
      runtime.pathname !== migration.pathname || runtime.username === migration.username) {
    throw new Error("迁移与业务连接必须使用同一数据库地址、不同角色");
  }
  globalForDb.__gravityMigrationPool ??= new Pool({ connectionString: url,
    max: 2, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000,
    statement_timeout: 300_000, idle_in_transaction_session_timeout: 60_000,
    application_name: "gravity-migrations",
  });
  return globalForDb.__gravityMigrationPool;
}

/**
 * 销毁全局连接池(测试专用)。
 *
 * API route 测试给每个测试文件一个独立 database,靠改 `DATABASE_URL` 切库;
 * 但 `getPool()` 把池挂在 globalThis 上只建一次,不 reset 的话后续 `getDb()`
 * 仍连着上一个(可能已被 DROP 的)库。生产代码不调用。
 */
export async function resetPool(): Promise<void> {
  const pool = globalForDb.__gravityPgPool;
  globalForDb.__gravityPgPool = undefined;
  if (pool) await pool.end();
  const migrationPool = globalForDb.__gravityMigrationPool;
  globalForDb.__gravityMigrationPool = undefined;
  if (migrationPool) await migrationPool.end();
}

export function getDb() {
  return drizzle(getPool(), { schema });
}

/** PostgreSQL 唯一约束冲突(23505) */
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "23505";
}
