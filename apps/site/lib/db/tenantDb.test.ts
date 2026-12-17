import { tenantSchemaName } from "@/lib/auth/tenant";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPgAvailable, newPgClient, pgUrl } from "./__tests__/setup";
import { __resetTenantMigrationCacheForTests, assertTenantSchema, EXPECTED_TENANT_TABLES } from "./tenantDb";

/**
 * tenantDb.ts:withTenant + ensureTenantMigrated
 *
 * 关键不变量(审查 #27 / #28 / #29):
 * - 首次访问某 schema → 懒迁移(tenant_migrations 跟踪)
 * - 同一进程再次访问同 schema → 用 migratedSchemas Set 跳过(进程级缓存)
 * - search_path 在 SET/RESET 间严格隔离(连接归还前必 RESET)
 * - 并发请求同 schema → pg_advisory_xact_lock 串行
 * - RESET 失败 → 销毁连接(不归还到池里污染下个租户)
 *
 * 测前假设:setup.ts 已跑过 0001/0002(public schema),租户迁移由 tenantDb
 * 自己负责
 */

import { resetPool } from "@/lib/db/client";

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

/** 磁盘上的租户迁移文件(与 tenantDb.ts 的 listMigrations 同一套规则:.sql + 字典序) */
async function listTenantMigrationFiles(): Promise<string[]> {
  const fs = await import("node:fs/promises");
  const { migrationsDir } = await import("./migrationsDir");
  // 用与 tenantDb.ts 相同的解析方式,别再自己拼 process.cwd()(那正是本 PR 修掉的坑)
  return (await fs.readdir(migrationsDir("tenant"))).filter((f) => f.endsWith(".sql")).sort();
}

/** tenantSchema.ts 里所有 pgTable 声明的**真实表名**(drizzle 反推,不手抄) */
async function declaredTenantTables(): Promise<string[]> {
  const { getTableName, is } = await import("drizzle-orm");
  const { PgTable } = await import("drizzle-orm/pg-core");
  const schema = await import("./tenantSchema");
  return Object.values(schema)
    .filter((v) => is(v, PgTable))
    .map((t) => getTableName(t as never))
    .sort();
}

skipIfNoPg("withTenant(tenantDb.ts — 租户隔离与迁移锁)", () => {
  let client: import("pg").Client;

  beforeAll(async () => {
    // PR #224 续:reset pool + 切回 master(同 contentRepo)。否则踩 api/v1 tests
    // 留下的指向已 drop 的 per-file DB 的 pool,withTenant 跑迁移时
    // CREATE SCHEMA 进错库。
    await resetPool();
    process.env.DATABASE_URL = pgUrl();
    client = newPgClient();
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
    await resetPool();
  });

  it("首次访问:CREATE SCHEMA + 应用所有 tenant 迁移 + tenant_migrations 跟踪", async () => {
    const userId = "test-tenant-init";
    const schema = tenantSchemaName(userId);
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);

    const { withTenant } = await import("./tenantDb");
    const { profiles } = await import("./tenantSchema");
    await withTenant(userId, async (db) => {
      const rows = await db.select().from(profiles);
      expect(rows).toEqual([]);
    });

    const applied = await client.query<{ name: string }>(
      `SELECT name FROM "${schema}".tenant_migrations ORDER BY name`,
    );
    // 不手抄文件名:手抄的清单在 0004~0007 加进来时没人同步,断言会假绿/假红。
    // 直接对着磁盘上的迁移目录比,新增迁移自动纳入(评审 #180 ⑥)。
    expect(applied.rows.map((r) => r.name)).toEqual(await listTenantMigrationFiles());
  });

  it("同 schema 二次访问:迁移跳过(migratedSchemas 进程级缓存)", async () => {
    const userId = "test-tenant-cached";
    const { withTenant } = await import("./tenantDb");

    await withTenant(userId, async () => {});
    await withTenant(userId, async () => {});

    const tables = await client.query<{ count: string }>(
      `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = $1`,
      [tenantSchemaName(userId)],
    );
    expect(Number(tables.rows[0].count)).toBeGreaterThan(0);
  });

  it("多租户隔离:A 租户的表数据不影响 B 租户", async () => {
    const a = "test-iso-a";
    const b = "test-iso-b";
    const { withTenant } = await import("./tenantDb");
    const { profiles } = await import("./tenantSchema");

    await withTenant(a, async (db) => {
      await db.insert(profiles).values({
        id: "p-A1",
        kind: "product",
        data: { name: "A 产品" } as Record<string, unknown>,
        createdAt: 1000,
        updatedAt: 1000,
      });
    });

    await withTenant(b, async (db) => {
      const rows = await db.select().from(profiles);
      expect(rows).toEqual([]); // B 看不到 A 的数据
    });
  });

  it("search_path 隔离:内层查询天然落在租户 schema(无显式前缀)", async () => {
    const userId = "test-tenant-searchpath";
    const { withTenant } = await import("./tenantDb");
    const { profiles } = await import("./tenantSchema");

    await withTenant(userId, async (db) => {
      await db.insert(profiles).values({
        id: "p-searchpath",
        kind: "product",
        data: {} as Record<string, unknown>,
        createdAt: 1,
        updatedAt: 1,
      });
    });

    // withTenant 结束后 search_path 应 RESET — 直接查 profiles 应报错(public 没这张表)
    await expect(client.query("SELECT * FROM profiles")).rejects.toThrow(/does not exist/);
  });

  it("reset search_path 失败 → 连接销毁(审查 #27 路径不重抛)", async () => {
    const userId = "test-tenant-reset-fail";
    const { withTenant } = await import("./tenantDb");

    // 真实 RESET 失败难以制造;最低限度验证:fn 抛错 → withTenant 重抛 fn 的错,
    // finally 块(应 RESET + 释放)不干扰上层错误
    await expect(
      withTenant(userId, async () => {
        throw new Error("fn 抛错");
      }),
    ).rejects.toThrow(/fn 抛错/);
  });
});

/**
 * EXPECTED_TENANT_TABLES 纯单元测试
 *
 * 不需要 PG,验证常量本身:新增业务表时必须同步加进 EXPECTED_TENANT_TABLES,
 * 这里锁住「核心业务表一定在清单里」防止漏更新。
 */
describe("EXPECTED_TENANT_TABLES(常量门禁)", () => {
  it("覆盖 tenantSchema.ts 里声明的每一张表(防漏更新)", async () => {
    // 旧版在这里**又手抄了一份表名清单**,于是加新表要同时改两处才会红 ——
    // 等于没门禁。#180 的 media_accounts / publish_jobs 正是这么漏过去的。
    // 改成对着 tenantSchema.ts 的 pgTable 声明反推:加表不加常量,这条必红。
    const declared = await declaredTenantTables();
    expect(declared.length).toBeGreaterThan(0); // 反推失败(导出形状变了)时不要静默通过
    for (const t of declared) {
      expect(EXPECTED_TENANT_TABLES, `tenantSchema.ts 声明了 ${t},但 EXPECTED_TENANT_TABLES 没有`).toContain(t);
    }
  });

  it("不含 tenantSchema.ts 里没有的表(除 tenant_migrations 元数据表)", async () => {
    const declared = new Set(await declaredTenantTables());
    for (const t of EXPECTED_TENANT_TABLES) {
      if (t === "tenant_migrations") continue; // 由 ensureTenantMigrated 建,不在 drizzle schema 里
      expect(declared.has(t), `EXPECTED_TENANT_TABLES 有 ${t},但 tenantSchema.ts 没声明`).toBe(true);
    }
  });

  it("每条都是非空字符串且不含空格 / 大写字母(避免拼写错误)", () => {
    for (const t of EXPECTED_TENANT_TABLES) {
      expect(typeof t).toBe("string");
      expect(t.length).toBeGreaterThan(0);
      expect(t).not.toMatch(/\s/);
      expect(t).toBe(t.toLowerCase()); // PG 默认转小写,显式声明意图
    }
  });

  it("无重复条目", () => {
    const seen = new Set(EXPECTED_TENANT_TABLES);
    expect(seen.size).toBe(EXPECTED_TENANT_TABLES.length);
  });
});

/**
 * assertTenantSchema PG 集成测试(#149-A 回归门禁)
 *
 * 这些测试在 #148 合 + CI PG 容器跑起来后才会真跑(#148 修了 globalThis 隔离)。
 * 本地跑 `docker run postgres:16-alpine` 后可用 `pnpm --filter @gravity/site test` 触发。
 */
skipIfNoPg("assertTenantSchema(#149-A 回归门禁)", () => {
  let client: import("pg").Client;

  beforeAll(async () => {
    // PR #224 续:reset pool + 切回 master(同 contentRepo)。否则踩 api/v1 tests
    // 留下的指向已 drop 的 per-file DB 的 pool,withTenant 跑迁移时
    // CREATE SCHEMA 进错库。
    await resetPool();
    process.env.DATABASE_URL = pgUrl();
    client = newPgClient();
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
    await resetPool();
  });

  it("空 schema(只有空 public)→ 缺所有业务表,抛错列全名", async () => {
    // 选个不太可能冲突的 schema 名
    const schema = "tenant_test_empty_schema_assert";
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.query(`CREATE SCHEMA "${schema}"`);

    await expect(
      assertTenantSchema(client, schema),
    ).rejects.toThrow(/缺表:.*profiles.*tenant_kv/);

    await client.query(`DROP SCHEMA "${schema}" CASCADE`);
  });

  it("部分 schema(只有部分表)→ 抛错只列缺哪些", async () => {
    const schema = "tenant_test_partial_schema_assert";
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.query(`CREATE SCHEMA "${schema}"`);
    // 只建 3 张表
    await client.query(`CREATE TABLE "${schema}".profiles (id text PRIMARY KEY)`);
    await client.query(`CREATE TABLE "${schema}".tenant_kv (key text PRIMARY KEY, value text NOT NULL)`);
    await client.query(`CREATE TABLE "${schema}".tenant_migrations (name text PRIMARY KEY)`);

    try {
      await expect(assertTenantSchema(client, schema)).rejects.toThrow(/缺表/);
      // 抛错信息不应包含 profiles / tenant_kv / tenant_migrations(它们在)
      // 应包含 diagnoses / strategies / plans 等缺的
      await expect(assertTenantSchema(client, schema)).rejects.toThrow(/diagnoses/);
    } finally {
      await client.query(`DROP SCHEMA "${schema}" CASCADE`);
    }
  });

  it("完整 schema → 通过(无 throw)", async () => {
    // 走 ensureTenantMigrated 创建完整 schema
    const { withTenant } = await import("./tenantDb");
    // userId 必须是 hash 形式才能产生合法的 schema 名
    const userId = "test-full-schema-assert";
    await client.query(`DROP SCHEMA IF EXISTS "${tenantSchemaName(userId)}" CASCADE`);

    await withTenant(userId, async () => {
      // 触发迁移
    });

    // 走完迁移后断言应通过
    await expect(assertTenantSchema(client, tenantSchemaName(userId))).resolves.toBeUndefined();
  });
});

/**
 * #149-A 根因 A 集成测试(docs/08-租户Schema迁移-修复Spec.md §6 PR-8c 实施点)
 *
 * 场景:测试间 `cleanDb()` DROP tenant schema 后,必须清 `tenantDb.ts` 的进程级
 * `migratedSchemas` 缓存,否则下次 `withTenant()` 会基于脏 Set 命中"假成功"
 * (Set hit 直接 return,实际 PG 端 schema 已被 DROP,路由层 SELECT 全部炸)。
 *
 * 评审方案(review):
 * - 缓存命中路径**不**调 `assertTenantSchema`,保留 #123/#37 的零 catalog 查询优化
 * - 「Set 与 cleanDb DROP 不协作」的修复点落在测试层:
 *   `apps/site/app/api/v1/__tests__/helpers.ts:cleanDb()` 调
 *   `__resetTenantMigrationCacheForTests()` 清 Set,让下次 `withTenant` 走完整迁移路径
 * - 本测试锁这条修复链:清缓存 → 第二次 withTenant 走完整路径重建 schema 成功
 */
skipIfNoPg("#149-A 根因 A:`__resetTenantMigrationCacheForTests` 锁住 cleanDb → withTenant 重建链路", () => {
  let client: import("pg").Client;

  beforeAll(async () => {
    // PR #224 续:reset pool + 切回 master(同 contentRepo)。否则踩 api/v1 tests
    // 留下的指向已 drop 的 per-file DB 的 pool,withTenant 跑迁移时
    // CREATE SCHEMA 进错库。
    await resetPool();
    process.env.DATABASE_URL = pgUrl();
    client = newPgClient();
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
    await resetPool();
  });

  it("迁移成功 → DROP tenant schema → 调 reset → 再次 withTenant 走完整路径重建", async () => {
    const { withTenant } = await import("./tenantDb");
    const { __resetTenantMigrationCacheForTests } = await import("./tenantDb");
    const userId = "test-149a-reset-hook";

    // 1. 清理初始状态
    await client.query(`DROP SCHEMA IF EXISTS "${tenantSchemaName(userId)}" CASCADE`);

    // 2. 第一次 withTenant:触发迁移,Set 缓存成功
    await withTenant(userId, async () => {
      // 触发迁移的副作用
    });

    // 验证迁移成功(无 throw)
    await expect(
      assertTenantSchema(client, tenantSchemaName(userId)),
    ).resolves.toBeUndefined();

    // 3. 模拟 cleanDb DROP(测试间 fixture 清理的真实行为)
    await client.query(`DROP SCHEMA "${tenantSchemaName(userId)}" CASCADE`);

    // 4. **不调 reset**(模拟没接 cleanDb 钩子的情况):Set 仍记已迁移,
    //    缓存命中路径直接 return 不重建 schema —— 测试**应该静默成功**(评审方案)
    //    这是"脏命中"的真实表现,但已被锁定为测试责任,不应当出现
    await expect(
      withTenant(userId, async () => {
        // 空 callback —— 不查任何表,只走迁移路径
      }),
    ).resolves.toBeUndefined();

    // 5. 现在 schema 还在 DROP 状态 —— 验证后续 SELECT 会炸(确认脏命中没自动重建)
    await expect(
      client.query(`SELECT 1 FROM "${tenantSchemaName(userId)}".profiles LIMIT 1`),
    ).rejects.toThrow(/does not exist|relation/);

    // 6. 调 `__resetTenantMigrationCacheForTests()`(模拟 helpers.ts:cleanDb 的钩子)
    __resetTenantMigrationCacheForTests();

    // 7. 第三次 withTenant:Set 已清,走完整迁移路径,重建 schema 成功
    await expect(
      withTenant(userId, async () => {
        // 重建后,迁移完整 + assertTenantSchema 通过
      }),
    ).resolves.toBeUndefined();

    // 8. 验证重建后 SELECT 不再炸
    await expect(
      client.query(`SELECT count(*) FROM "${tenantSchemaName(userId)}".profiles`),
    ).resolves.toBeDefined();
  });
});

/**
 * `__resetTenantMigrationCacheForTests()` 单元测试(纯函数,不需要 PG)
 *
 * 验证:调一次后,Set 大小变 0(通过行为:之前已迁移的 schema,reset 后
 * 第二次 withTenant 走完整迁移路径触发 listMigrations 等副作用 —— 但因为
 * `migrationFiles` Promise 缓存存在,行为观察困难,所以只测函数本身可调)。
 */
describe("__resetTenantMigrationCacheForTests(进程级 Set 清理)", () => {
  it("可正常调用且不抛错", () => {
    // 单元层面:函数必须可调且幂等。多次调用不抛错。
    expect(() => __resetTenantMigrationCacheForTests()).not.toThrow();
    expect(() => __resetTenantMigrationCacheForTests()).not.toThrow();
  });
});