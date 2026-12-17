import { promises as fs } from "node:fs";
import { migrationsDir } from "./migrationsDir";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { isPgAvailable } from "./__tests__/setup";
import { setupApiTests, teardownApiTests, pg } from "@/app/api/v1/__tests__/helpers";


/**
 * migrate.ts:服务端 public schema 迁移执行器(技术方案 §3.9)
 *
 * 关键不变量:
 * - 文件名按字典序应用(0001 先于 0002 先于 0003)
 * - 已应用的迁移跳过(schema_migrations 表跟踪)
 * - 单条迁移失败 → ROLLBACK(其他迁移不受影响)
 *
 * PR-A1 新增 0003_billing.sql 后,所有 toEqual(严格相等)改成 arrayContaining
 * 避免新迁移落库后 case 失败(后续再加 0004 同样适用)。
 *
 * 若 Docker daemon 不可用(Docker Desktop 未启 / CI 无 Docker),全部 skip
 * — 跳过属于已知预期,Docker 起来后下次跑会正常执行
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("runMigrations(migrate.ts)", () => {
  let client: import("pg").Client;

  beforeAll(async () => {
    // 独立测试库：不能为测迁移而拆掉其他测试共用库的 public 表。
    await setupApiTests();
    client = pg();
    await client.query("DROP SCHEMA public CASCADE");
    await client.query("CREATE SCHEMA public");
  });

  afterAll(async () => { await teardownApiTests(); });

  it("首次跑:创建 schema_migrations + 应用所有迁移文件(含 0003 billing)", async () => {
    const { runMigrations } = await import("./migrate");
    await runMigrations();

    const tables = await client.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    const names = tables.rows.map((r) => r.tablename);
    expect(names).toEqual(
      expect.arrayContaining([
        "schema_migrations",
        "site_content",
        "users",
        "sessions",
        // 0003_billing.sql 新增 5 张表:
        "plans",
        "subscriptions",
        "payment_intents",
        "invoices",
        "usage_records",
        // 0004_alert_outbox.sql 新增 1 张表:
        "alert_outbox",
        // 0005_industry_templates.sql 新增 2 张表:
        "industry_templates",
        "templates_seed_log",
      ]),
    );

    const applied = await client.query<{ name: string }>(
      "SELECT name FROM schema_migrations ORDER BY name",
    );
    expect(applied.rows.map((r) => r.name)).toEqual(
      expect.arrayContaining([
        "0001_site_content.sql",
        "0002_auth.sql",
        "0003_billing.sql",
        "0004_alert_outbox.sql",
        "0005_industry_templates.sql",
      ]),
    );
  });

  it("并发启动按锁串行，不重复应用迁移", async () => {
    const { runMigrations } = await import("./migrate");
    await Promise.all([runMigrations(), runMigrations()]);
    const { rows } = await client.query("SELECT name FROM schema_migrations GROUP BY name HAVING count(*) > 1");
    expect(rows).toEqual([]);
  });

  // §2.4 修复:之前用 it.fails 标记是因为 marker 行不存在导致 TypeError;
  // 本测试自己先 INSERT marker(id=1,announcement 默认空串),UPDATE 改成
  // 'marker' 才有目标行。不用 beforeEach 是因为 test 1 时 site_content 表
  // 还没建(0001 是 test 1 跑时 create 的),beforeEach 会在 test 1 报
  // relation does not exist。
  it("二次跑:全部迁移已记录 → 不重新执行任何 SQL(幂等)", async () => {
    const { runMigrations } = await import("./migrate");

    // §2.4 marker 行兜底:0001/0002/0003 迁移不插数据,显式种一行
    await client.query(
      `INSERT INTO site_content (id, announcement)
       VALUES (1, '')
       ON CONFLICT (id) DO UPDATE SET announcement = site_content.announcement`,
    );
    await client.query("UPDATE site_content SET announcement = 'marker' WHERE id = 1");
    await runMigrations();

    const announcement = await client.query<{ announcement: string }>(
      "SELECT announcement FROM site_content WHERE id = 1",
    );
    expect(announcement.rows[0].announcement).toBe("marker");
  });
  it("失败迁移回滚 DDL 和数据，且不写迁移记录", async () => {
    const { runMigrations } = await import("./migrate");
    const before = (await client.query("SELECT name FROM schema_migrations ORDER BY name")).rows;
    const files = (await fs.readdir(migrationsDir())).filter(file => file.endsWith(".sql"));
    const originalRead = fs.readFile.bind(fs);
    const fake = "9999_transaction_failure.sql";
    const listing = vi.spyOn(fs, "readdir").mockResolvedValue([...files, fake] as never);
    const reading = vi.spyOn(fs, "readFile").mockImplementation(async (file, options) => {
      if (String(file).endsWith(fake)) return "CREATE TABLE rollback_probe(id int); INSERT INTO rollback_probe VALUES (1); SELECT * FROM missing_rollback_table;";
      return originalRead(file, options);
    });
    try {
      await expect(runMigrations()).rejects.toMatchObject({ code: "42P01" });
      expect((await client.query("SELECT to_regclass('public.rollback_probe') AS probe")).rows[0].probe).toBeNull();
      expect((await client.query("SELECT name FROM schema_migrations ORDER BY name")).rows).toEqual(before);
    } finally { listing.mockRestore(); reading.mockRestore(); }
  });

  it("0003 + 0004 + 0005 应用后:billing 5 + alert_outbox + industry_templates 2 + 索引齐全", async () => {
    const { runMigrations } = await import("./migrate");
    await runMigrations();

    // billing 5 + alert_outbox 1 + industry_templates 2 = 8 张表都已创建
    const newTables = await client.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('plans','subscriptions','payment_intents','invoices','usage_records','alert_outbox','industry_templates','templates_seed_log') ORDER BY tablename",
    );
    expect(newTables.rows.map((r) => r.tablename)).toEqual([
      "alert_outbox",
      "industry_templates",
      "invoices",
      "payment_intents",
      "plans",
      "subscriptions",
      "templates_seed_log",
      "usage_records",
    ]);

    // users 表新增 5 列(24-A §5.2 扩列)
    const userCols = await client.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name IN ('plan','plan_renews_at','billing_email','subscription_status','stripe_customer_id') ORDER BY column_name",
    );
    expect(userCols.rows.map((r) => r.column_name)).toEqual([
      "billing_email",
      "plan",
      "plan_renews_at",
      "stripe_customer_id",
      "subscription_status",
    ]);

    // 关键索引存在
    const indexes = await client.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('subscriptions','usage_records','payment_intents','invoices','alert_outbox','industry_templates','templates_seed_log') ORDER BY indexname",
    );
    expect(indexes.rows.map((r) => r.indexname)).toEqual(
      expect.arrayContaining([
        // 索引名以迁移 SQL 实际创建的为准。0003 / 0005 用 `<表>_<列>_idx` 后缀式,
        // 0004 用 `idx_<表>_<列>` 前缀式 —— 两套风格并存是既成事实(统一命名需要
        // 单独的 rename 迁移,且 0003 可能已应用到生产库,不在本次修复范围)。
        // 已逐条核对列覆盖与 SQL 一致,仅名称不同。
        "subscriptions_user_idx", // (user_id, status)
        "subscriptions_period_end_idx", // (current_period_end) WHERE status IN (...)
        "payment_intents_user_status_idx", // (user_id, status, created_at DESC)
        "invoices_user_period_idx", // (user_id, period_start DESC)
        "invoices_status_idx", // (status, period_end)
        "usage_records_user_occurred_idx", // (user_id, occurred_at DESC)
        "usage_records_tenant_occurred_idx", // (tenant_id, occurred_at DESC)
        "payment_intents_provider_idx", // UNIQUE (provider, provider_intent_id)
        "usage_records_dedupe_idx", // UNIQUE (request_dedupe_key)
        "idx_alert_outbox_pending",
        "idx_alert_outbox_tenant",
        "idx_alert_outbox_dedupe",
        "industry_templates_line_idx", // (line) WHERE disabled_at IS NULL
        "idx_templates_seed_log_created",
      ]),
    );
  });
});
