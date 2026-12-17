import { migrationsDir } from "../migrationsDir";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { readdirSync, readFileSync } from "node:fs";
import { Client, type ClientConfig } from "pg";

/**
 * Tier 5 PG 集成测试基础设施
 *
 * 两种模式:
 *
 * 1. testcontainers(默认,CI 走这条):在测试入口(globalSetup)起一个共享 PG
 *    容器,通过 process.env.GRAVITY_TEST_PG_URL 传 connection URL 给所有 worker。
 *    容器启动约 8-12 秒,复用一次而非每文件起一次。
 *    Docker 不可用时 setupPg 直接 throw —— 测试文件全部 skip(不会让 CI 红掉)。
 *
 * 2. 外置 PG(开发者本机没 Docker 时用):跑测试前自己把 GRAVITY_TEST_PG_URL
 *    指到一个**专用测试库**,setupPg 跳过起容器,直接在那个库上重建 public
 *    schema。护栏:库名必须以 gravity_test / test / tmp_ 开头,否则拒绝 ——
 *    这里会 DROP SCHEMA public CASCADE,指错库就是把开发数据清干净。
 *    故意不用 DATABASE_URL 当开关:那是生产 / 本地起站点用的变量,很容易已经
 *    挂在 shell 里,不该被测试顺手拿来当靶子。
 *
 * 准备数据库结构:跑 apps/site/db/migrations/*.sql 让 public schema 有
 * site_content / users / sessions 三张表。tenant schema 由各测试自己
 * 用 ensureTenantMigrated 触发。
 *
 * 两个 URL 的分工:
 * - GRAVITY_TEST_PG_URL:master 库(容器默认库 gravity_test,或外置测试库)。
 *   pgUrl() 永远返回它。lib/db/*.test.ts 直接用这个库。
 * - DATABASE_URL:生产代码 getPool() 读的变量。API route 测试的 setupApiTests
 *   会把它切到每个测试文件独立的 gravity_test_<hash> 库,teardown 时切回 master。
 *   newPgClient() 跟着 DATABASE_URL 走,所以在 route 测试里拿到的 client 连的
 *   是本文件的库。
 *
 * 历史(评审 #148 顺手清):
 * 旧版靠 `globalThis.__PG__` 跨进程传容器引用,实测 worker 永远拿不到
 * (globalSetup 跑在主进程,worker 跑在子进程,两者 globalThis 不共享)。
 * 改读 process.env 后 94 个 PG 集成测试不再 skip。
 */

let pgInstance: { container: StartedPostgreSqlContainer | null; url: string } | undefined;

/**
 * PG 是否就绪(供 test 文件 skip 判断)。
 *
 * 关键约束:**只能靠 process.env** —— globalSetup 跑在 vitest 主进程,
 * 测试文件跑在 worker 里,两者的 globalThis 不是同一个,主进程设的值 worker
 * 永远读不到。process.env 由主进程派生 worker,自动透传。
 */
export function isPgAvailable(): boolean {
  return typeof process.env.GRAVITY_TEST_PG_URL === "string" && process.env.GRAVITY_TEST_PG_URL.length > 0;
}

/** 外置 PG 模式的护栏:只允许在名字像测试库的 DB 上重建 public schema */
const TEST_DB_NAME_RE = /^(gravity_test|test|tmp_)/;

export function assertTestDbName(url: string): string {
  const dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  if (!TEST_DB_NAME_RE.test(dbName)) {
    throw new Error(
      `拒绝在非测试库 '${dbName}' 上重建 public schema(会 DROP CASCADE)。` +
        `GRAVITY_TEST_PG_URL 请指向专用测试库,库名以 gravity_test / test / tmp_ 开头。`,
    );
  }
  return dbName;
}

export async function setupPg(): Promise<void> {
  const externalUrl = process.env.GRAVITY_TEST_PG_URL;
  if (externalUrl) {
    // 外置 PG 模式:不起容器;库里可能有上一轮残留,先 DROP public 重来
    assertTestDbName(externalUrl);
    pgInstance = { container: null, url: externalUrl };
    await runPublicMigrations(externalUrl, { resetPublicSchema: true });
    return;
  }

  const container = await new PostgreSqlContainer("postgres:16-alpine")
    .withDatabase("gravity_test")
    .withUsername("test")
    .withPassword("test")
    .start();
  const url = container.getConnectionUri();
  pgInstance = { container, url };
  // worker 只认 env,不认主进程的 globalThis
  process.env.GRAVITY_TEST_PG_URL = url;

  // 新容器,public schema 是空的,直接跑迁移
  await runPublicMigrations(url);
}

export async function teardownPg(): Promise<void> {
  if (!pgInstance) return;
  if (pgInstance.container) {
    await pgInstance.container.stop();
    // 外置模式下 GRAVITY_TEST_PG_URL 是用户自己设的,不动
    delete process.env.GRAVITY_TEST_PG_URL;
  }
  pgInstance = undefined;
}

/**
 * 给测试用的 pg Client 工厂:每次返回的 client 需自己 end()。
 *
 * 跟 DATABASE_URL 走(route 测试里是本文件独立库),没设时回落 master。
 */
export function newPgClient(): Client {
  const url = process.env.DATABASE_URL ?? process.env.GRAVITY_TEST_PG_URL;
  if (!url) throw new Error("PG 未启动;测试必须在 setupPg() 之后跑");
  return new Client({ connectionString: url } as ClientConfig);
}

/** master 库的 connection URL(容器默认库 / 外置测试库),不受 setupApiTests 切库影响 */
export function pgUrl(): string {
  const url = process.env.GRAVITY_TEST_PG_URL;
  if (!url) throw new Error("PG 未启动");
  return url;
}

/**
 * 跑 apps/site/db/migrations/*.sql 让 public schema 就绪。
 *
 * 文件列表从目录读(.sql + 字典序),和 lib/db/migrate.ts 同一套规则 ——
 * 新增迁移文件不用回来改这里。
 *
 * `resetPublicSchema`:先 DROP SCHEMA public CASCADE 再重建,并清掉上一轮留下的
 * 所有 tenant_* schema。迁移是裸 CREATE TABLE(没有 IF NOT EXISTS),库里有残留表时
 * 必须先清;tenantDb.test 等用固定租户名(tenant_testisoa …),不清的话外部库模式
 * 第二次跑就撞主键。新容器 / 新建的 per-file 库不需要。DROP 与否由调用方显式决定。
 */
export async function runPublicMigrations(
  url: string,
  opts: { resetPublicSchema?: boolean } = {},
): Promise<void> {
  const dir = migrationsDir();
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const client = new Client({ connectionString: url } as ClientConfig);
  await client.connect();
  try {
    if (opts.resetPublicSchema) {
      await client.query(
        `DO $$
         DECLARE r record;
         BEGIN
           FOR r IN SELECT schema_name FROM information_schema.schemata WHERE schema_name LIKE 'tenant\\_%' LOOP
             EXECUTE 'DROP SCHEMA ' || quote_ident(r.schema_name) || ' CASCADE';
           END LOOP;
         END $$`,
      );
      await client.query(`DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;`);
      console.log(`[tier5-setup] dropped tenant_* schemas + recreated public schema`);
    }
    await client.query("CREATE TABLE public.schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    for (const f of files) {
      // 用共享的 migrationsDir():不再假定 cwd 是仓库根,和生产代码同一套解析
      const sql = readFileSync(migrationsDir(f), "utf8");
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO public.schema_migrations (name) VALUES ($1)", [f]);
      await client.query("COMMIT");
      console.log(`[tier5-setup] applied ${f}`);
    }
  } finally {
    await client.end();
  }
}
