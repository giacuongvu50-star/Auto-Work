import { grantRuntimeAccess } from "./permissions";
import { promises as fs } from "node:fs";
import path from "node:path";
import { migrationsDir } from "./migrationsDir";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Client, PoolClient } from "pg";
import { tenantSchemaName } from "@/lib/auth/tenant";
import { getPool, getMigrationPool } from "./client";
import * as tenantSchema from "./tenantSchema";

/**
 * 租户数据访问(技术方案 §3.9 schema-per-tenant):
 * - 每次访问先对租户 schema 做懒迁移(tenant_migrations 跟踪,见 auth/tenant.ts);
 * - 专用连接上 SET search_path,查询天然落在租户 schema,连接归还前 RESET;
 *   RESET 失败说明连接处于不可信状态,直接销毁而不是归还(审查 #27);
 * - 迁移的 check-and-apply 在 pg_advisory_xact_lock(按 schema 名哈希)内执行,
 *   并发请求不会重复应用同一迁移(审查 #29)。
 *
 * --------------------------------------------------------------------------
 * 迁移文件命名与顺序规则(由 #156 数据库清单整理,2026-08-24 写入)
 * --------------------------------------------------------------------------
 * - 文件名编号是迁移应用的唯一顺序信号(ensureTenantMigrated 按字典序逐个 apply)。
 * - 已发布迁移(committed to main)禁止改名:文件名变 → tenant_migrations 里的
 *   已应用记录对不上 → 重跑 → 重复 INSERT/UPDATE 报错或数据漂移。
 * - 已发布迁移之间禁止插入新文件:会让后续文件名编号全部 +1,数据库层面的迁移
 *   历史不会重排,只是新文件被 apply 一次。
 * - 新表/新列必须**双向同步**:`apps/site/lib/db/tenantSchema.ts`(drizzle
 *   定义)+ 新迁移文件(SQL)。CI 跑 `pnpm check:schema-sync` 锁住对齐。
 * - 删除列/表时:drizzle schema 删 + 写一条新迁移 ALTER TABLE DROP COLUMN / DROP TABLE。
 *   永远不要回改已发布迁移。
 * - 当前已发布:0001 / 0002 / 0003。0004(PR #150 服务端 profiles 软删)
 *   与 0005(PR #151 删幽灵 default)即将合入,顺序敏感:
 *     · 0004 加 profiles.deleted_at 列(对 default 行也加,deleted_at = NULL)
 *     · 0005 删 default 行(条件:data='{}' AND 9 张业务表无关联 + 清 tenant_kv)
 *   两顺序都安全,但建议 0004 < 0005,以便 0005 的清理彻底。
 * --------------------------------------------------------------------------
 */

export type TenantDb = NodePgDatabase<typeof tenantSchema>;

const MIGRATIONS_DIR = migrationsDir("tenant");

/** 迁移文件清单只读一次磁盘;文件集变化只会发生在重新部署时,进程重启即失效 */
let migrationFiles: Promise<string[]> | null = null;
function listMigrations(): Promise<string[]> {
  migrationFiles ??= fs.readdir(MIGRATIONS_DIR).then((all) => all.filter((f) => f.endsWith(".sql")).sort());
  return migrationFiles;
}

/**
 * 租户 schema 上应当存在的所有表清单。
 *
 * 与 `tenantSchema.ts` 的 pgTable 声明一一对应(列名同步对齐走 CLAUDE.md 硬约束),
 * 加 `tenant_migrations` 元数据表(由 ensureTenantMigrated 创建,不在 drizzle schema 里)。
 *
 * 新增业务表时这里必须同步加(参考 #149-A:这是「relation ... does not exist」类失败的回归门禁)。
 * 清单由 tenantDb.test.ts 对着 tenantSchema.ts 的 pgTable 声明自动核对,漏加会红。
 */
export const EXPECTED_TENANT_TABLES = [
  "profiles",
  "diagnoses",
  "strategies",
  "plans",
  "plan_tasks",
  "contents",
  "assets",
  "publish_records",
  "metric_entries",
  "media_accounts",
  "media_account_links",
  "publish_jobs",
  "weekly_reviews",
  "chat_sessions",
  "chat_messages",
  "chat_memory",
  "note_comments",
  "comment_clusters",
  "comment_followups",
  // 0013_billing.sql:计费配额与用量镜像
  "tenant_quotas",
  "usage_records_mirror",
  // 0014_alert_events_and_subscriptions.sql:告警中心
  "tenant_alert_events",
  "tenant_alert_subscriptions",
  // 0016_channel_accounts.sql:渠道扩展(绑定 / 凭据 / token 刷新流水)
  "channel_accounts",
  "app_credentials",
  "channel_token_refresh_log",
  // 0024_account_stat_snapshots.sql:账号级数据的历史快照(docs/46 §7)
  "account_stat_snapshots",
  "tenant_kv",
  "workflow_canvases",
  "tenant_migrations",
] as const;

/**
 * 迁移后断言:租户 schema 上应当存在的所有表都存在。
 *
 * 这是 #149-A 「relation ... does not exist」类失败的回归门禁:
 * 之前这种失败只在路由层 SELECT 时才暴露,定位耗长;
 * 现在 ensureTenantMigrated 跑完后立刻验证,根因 A(migratedSchemas Set +
 * cleanDb DROP 不协作)的"schema 与 Set 不一致"被在迁移路径自动捕获
 * —— 测试场景下 `cleanDb()` 会调 `__resetTenantMigrationCacheForTests()`
 * 清掉 Set 让下次走完整迁移路径。
 *
 * 缺表时 throw 带具体表名,方便定位是哪个迁移失败。
 *
 * 类型说明:`Pick<Client, "query">` 与 `lib/auth/tenant.ts` 里
 * `createTenantSchema(exec: Pick<PoolClient, "query">, ...)` 写法一致;
 * PoolClient 与 Client 都满足这个最小结构契约。
 */
export async function assertTenantSchema(
  client: Pick<Client, "query">,
  schemaName: string,
): Promise<void> {
  const result = await client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = $1 AND table_type = 'BASE TABLE'`,
    [schemaName],
  );
  const actual = new Set(result.rows.map((r) => r.table_name));
  const missing = EXPECTED_TENANT_TABLES.filter((t) => !actual.has(t));
  if (missing.length > 0) {
    throw new Error(
      `[gravity] 租户 ${schemaName} 迁移后缺表:${missing.join(", ")}。` +
        `检查 #149-A:租户 schema 迁移链路是否完整(参考 docs/08-...Spec.md §6 候选根因)。`,
    );
  }
}

/**
 * 本进程内已确认迁移到位的租户 schema(issue #37)。
 * 此前每个请求都要跑一次 readdir + CREATE SCHEMA + CREATE TABLE + 每个迁移一次 SELECT,
 * 而一屏可能打十几个请求。迁移只增不减,首次确认后本进程内不必复查;
 * 部署新迁移会重启进程,缓存自然失效。
 *
 * **#149-A 修复(评审反馈方案)**:缓存命中路径**不**调 `assertTenantSchema`,
 * 保留 #123 / #37 的零 catalog 查询优化(生产热路径每请求一次
 * `information_schema.tables` 查询成本太高,会吃掉 #37 的收益)。
 *
 * 「Set 与 cleanDb DROP 不协作」问题的修复点落在测试层:
 * `apps/site/app/api/v1/__tests__/helpers.ts:cleanDb()` 在 DROP tenant schema 后
 * 调 `__resetTenantMigrationCacheForTests()` 清 Set,让下次 `withTenant` 走
 * 完整迁移路径重建 schema —— 零生产开销,职责清晰。
 */
const migratedSchemas = new Set<string>();

/**
 * 仅供测试:清空进程级 `migratedSchemas` 缓存。
 *
 * 使用场景:`apps/site/app/api/v1/__tests__/helpers.ts:cleanDb()` 在 DROP 所有
 * `tenant_*` schema 后调本函数,确保下一个 `withTenant()` 走完整迁移路径
 * 重建 schema(而不是基于脏 Set 命中"假成功")。
 *
 * 这是 docs/08-租户Schema迁移-修复Spec.md §6 拆出的 PR-8c(测试基座补 setUpHook)
 * 的实施:见 `__tests__/helpers.ts` 的 `cleanDb` 调用点。
 */
export function __resetTenantMigrationCacheForTests(): void {
  migratedSchemas.clear();
}

async function ensureTenantMigrated(client: PoolClient, schemaName: string): Promise<void> {
  // 缓存命中路径(性能优化,issue #37):直接 return,不再跑 assertTenantSchema
  // —— 见上方注释,生产热路径零 catalog 查询。
  if (migratedSchemas.has(schemaName)) return;
  // 兜底:注册中途失败的废账号(审查 #28)可能缺 schema,这里补建
  await client.query(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`);
  await client.query(`
    CREATE TABLE IF NOT EXISTS "${schemaName}".tenant_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const files = await listMigrations();

  for (const file of files) {
    const applied = await client.query<{ name: string }>(
      `SELECT name FROM "${schemaName}".tenant_migrations WHERE name = $1`,
      [file],
    );
    if (applied.rows.length > 0) continue;

    const sql = await fs.readFile(path.join(MIGRATIONS_DIR, file), "utf8");
    await client.query("BEGIN");
    try {
      // 串行化同租户的迁移:并发请求在此排队,锁内重查避免重复应用
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [schemaName]);
      const inside = await client.query<{ name: string }>(
        `SELECT name FROM "${schemaName}".tenant_migrations WHERE name = $1`,
        [file],
      );
      if (inside.rows.length > 0) {
        await client.query("COMMIT");
        continue;
      }
      await client.query(`SET LOCAL search_path TO "${schemaName}"`);
      await client.query(sql);
      await client.query(`INSERT INTO "${schemaName}".tenant_migrations (name) VALUES ($1)`, [file]);
      await client.query("COMMIT");
      console.log(`[gravity] 租户 ${schemaName} 已应用迁移:${file}`);
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    }
  }
  // 迁移后断言:任何缺表立刻抛(不再等到路由层才暴露)
  await assertTenantSchema(client, schemaName);
  await grantRuntimeAccess(client, schemaName);
  migratedSchemas.add(schemaName);
}

export async function withTenant<T>(
  userId: string,
  fn: (db: TenantDb) => Promise<T>,
): Promise<T> {
  const schemaName = tenantSchemaName(userId);
  if (!migratedSchemas.has(schemaName)) {
    const migration = await getMigrationPool().connect();
    try { await ensureTenantMigrated(migration, schemaName); }
    finally { migration.release(); }
  }
  const client = await getPool().connect();
  try {
    await client.query(`SET search_path TO "${schemaName}"`);
    return await fn(drizzle(client, { schema: tenantSchema }));
  } finally {
    try {
      await client.query("RESET search_path");
      client.release();
    } catch (err) {
      // RESET 失败 = 连接状态不可信(可能带着 tenant_A 的 search_path):销毁连接,
      // 宁可断连也不让下一个租户串表(审查 #27)
      console.error("[gravity] search_path RESET 失败,销毁连接:", err);
      client.release(new Error("search_path RESET 失败,连接已销毁"));
    }
  }
}
