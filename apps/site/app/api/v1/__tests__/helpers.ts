import { isPgAvailable, newPgClient, pgUrl, runPublicMigrations } from "@/lib/db/__tests__/setup";
import { resetPool } from "@/lib/db/client";
import { __resetTenantMigrationCacheForTests, withTenant } from "@/lib/db/tenantDb";
import { createHash, randomBytes } from "node:crypto";
import { Client } from "pg";
import { expect } from "vitest";

/**
 * API route 测试基础设施:
 * - 每个测试文件一个独立 database(docs/07 §2.1 跨文件干扰的彻底修法)
 * - 直接调 route handler(无需起 Next.js dev server),传 Request 对象
 * - 解析 Response.json 断言
 *
 * 为什么按文件分库:
 * 之前所有文件共用容器默认库,cleanDb() 的副作用是全局的(TRUNCATE users /
 * sessions + DROP 所有 tenant_* schema)。文件之间一旦有并行或残留连接,A 文件
 * 会削掉 B 文件刚建好的租户 schema。分库之后文件之间零共享状态,谁也削不到谁。
 *
 * 生命周期(beforeAll → afterAll):
 * 1. 连 master 库所在实例的 `postgres` 维护库,CREATE DATABASE gravity_test_<hash>
 *    (hash 取自测试文件路径,重跑同一文件名字稳定;残留的同名库先 DROP)
 * 2. 把 DATABASE_URL 切到新库,并 resetPool() —— getPool() 把池挂在 globalThis
 *    只建一次,不销毁的话生产代码仍连着上一个库
 * 3. 在新库跑 public 迁移(0001 site_content / 0002 auth …)
 * 4. teardown:关 client → resetPool → DROP 本文件库 → DATABASE_URL 切回 master,
 *    让后面不走 setupApiTests 的文件(lib/db/*.test.ts)拿到干净状态
 */

let pgClient: Client | undefined;
let currentDbName: string | null = null;

/** 把 connection URL 的库名换掉:…/gravity_test → …/<dbName> */
function pgUrlWithDb(url: string, dbName: string): string {
  const u = new URL(url);
  u.pathname = `/${dbName}`;
  return u.toString();
}

/**
 * 本文件专属库名:gravity_test_<md5(测试文件路径) 前 8 位>。
 * 用 expect.getState().testPath(vitest 在跑文件时设好)而不是 import.meta.url,
 * 后者拿到的是 helpers.ts 自己。拿不到时退回随机串,保证不撞。
 */
function fileDbName(): string {
  const seed = expect.getState().testPath ?? randomBytes(8).toString("hex");
  return `gravity_test_${createHash("md5").update(seed).digest("hex").slice(0, 8)}`;
}

/** 在维护库 postgres 上执行管理操作(CREATE / DROP DATABASE 不能在目标库自己上跑) */
async function withAdmin(fn: (admin: Client) => Promise<void>): Promise<void> {
  const admin = new Client({ connectionString: pgUrlWithDb(pgUrl(), "postgres") });
  await admin.connect();
  try {
    await fn(admin);
  } finally {
    await admin.end();
  }
}

/** 踢掉该库上的其它连接后 DROP —— 有 active session 时 DROP DATABASE 会失败 */
async function dropDatabase(admin: Client, dbName: string): Promise<void> {
  await admin.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [dbName],
  );
  await admin.query(`DROP DATABASE IF EXISTS "${dbName}"`);
}

export async function setupApiTests(): Promise<void> {
  if (!isPgAvailable()) throw new Error("PG 不可用,API 测试 skip");
  const dbName = fileDbName();
  await withAdmin(async (admin) => {
    await dropDatabase(admin, dbName);
    await admin.query(`CREATE DATABASE "${dbName}"`);
  });
  currentDbName = dbName;

  const fileUrl = pgUrlWithDb(pgUrl(), dbName);
  process.env.DATABASE_URL = fileUrl;
  await resetPool();
  await runPublicMigrations(fileUrl);

  pgClient = newPgClient();
  await pgClient.connect();
  // 新库里一个租户 schema 都没有,进程级迁移缓存必须跟着清空
  __resetTenantMigrationCacheForTests();
}

export async function teardownApiTests(): Promise<void> {
  if (pgClient) {
    await pgClient.end();
    pgClient = undefined;
  }
  // 先销毁池再 DROP,否则池里的连接会让 DROP DATABASE 卡住
  await resetPool();
  if (currentDbName) {
    const dbName = currentDbName;
    currentDbName = null;
    try {
      await withAdmin((admin) => dropDatabase(admin, dbName));
    } catch {
      // 清理失败不影响测试退出;下次同文件 setup 会先 DROP IF EXISTS
    }
  }
  // 切回 master,后续文件(lib/db/*.test.ts 直接用 master)不踩已 DROP 的库
  process.env.DATABASE_URL = pgUrl();
  __resetTenantMigrationCacheForTests();
}

/** 清掉所有表数据(public schema + 留 tenant 模式由 route 自己管理) */
export async function cleanDb(): Promise<void> {
  if (!pgClient) return;
  await pgClient.query("TRUNCATE users, sessions CASCADE");
  // tenant schemas 用 DROP + 重新建 简单点(各测试用户 ID 唯一,避免跨测串)
  await pgClient.query(
    `DO $$
     DECLARE r record;
     BEGIN
       FOR r IN SELECT schema_name FROM information_schema.schemata WHERE schema_name LIKE 'tenant_%' LOOP
         EXECUTE 'DROP SCHEMA ' || quote_ident(r.schema_name) || ' CASCADE';
       END LOOP;
     END $$`,
  );
  // #149-A 修复:DROP tenant schema 后必须清掉 `tenantDb.ts` 的进程级迁移缓存,
  // 否则下次 `withTenant()` 会基于脏 Set 命中"假成功",而实际 PG 端 schema 已被 DROP
  // (docs/08-租户Schema迁移-修复Spec.md §6 PR-8c 实施点)。
  __resetTenantMigrationCacheForTests();
}

/** 直接拿当前 pg client(用于测试中插种子数据) */
export function pg(): Client {
  if (!pgClient) throw new Error("pg client 未初始化");
  return pgClient;
}

/**
 * 创建测试用户 + 会话,返 token(直接 INSERT,跳过 hash 慢路径)。
 * 生产 register/login 走 hashPassword(scrypt),测试用固定 hash 避免 100ms+ 慢路径
 */
export async function seedUser(email = "test@example.com"): Promise<{ userId: string; token: string; email: string }> {
  const userId = `user_${randomBytes(8).toString("hex")}`;
  const token = `gt_${randomBytes(32).toString("base64url")}`;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  // 固定 hash(测试专用),scrypt 太慢
  const fixedHash = "test-hash-placeholder";
  const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000);

  await pg().query(
    `INSERT INTO users (id, email, password_hash, created_at) VALUES ($1, $2, $3, now())`,
    [userId, email, fixedHash],
  );
  await pg().query(
    `INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES ($1, $2, now(), $3)`,
    [tokenHash, userId, expires],
  );
  // 建租户 schema 并跑完所有租户迁移。
  //
  // 生产路径里这一步由注册路由做(register/route.ts → createTenantSchema),
  // 领域表再由首次 withTenant 懒迁移补上。seedUser 直接 INSERT users 绕开了注册,
  // 于是租户 schema 根本不存在 —— 而绝大多数测试紧接着就直接
  // `INSERT INTO "tenant_<id>".chat_sessions ...` 插种子数据,必然报
  // relation ... does not exist。
  //
  // 走 withTenant 空回调而不是直接调 createTenantSchema:后者只建 schema +
  // tenant_migrations,领域表还是没有;withTenant 会跑完 ensureTenantMigrated,
  // 拿到的是"真实用户发过第一个请求之后"的状态,和生产一致。
  await withTenant(userId, async () => {});

  return { userId, token, email };
}

/**
 * 给用户建一个档案并设为活跃(profiles 行 + tenant_kv.active_profile_id)。
 * 绝大多数按档案隔离的 route 测试都要先做这一步,抽出来免得每个文件抄一遍。
 */
export async function setActiveProfile(
  userId: string,
  profileId: string,
  kind: "product" | "personal" = "product",
): Promise<void> {
  const schema = `tenant_${userId}`;
  await pg().query(
    `INSERT INTO "${schema}".profiles (id, kind, data, created_at, updated_at)
     VALUES ($1, $2, $3::jsonb, $4, $4) ON CONFLICT (id) DO NOTHING`,
    [profileId, kind, "{}", Date.now()],
  );
  await pg().query(
    `INSERT INTO "${schema}".tenant_kv (key, value)
     VALUES ('active_profile_id', $1) ON CONFLICT (key) DO UPDATE SET value = $1`,
    [profileId],
  );
}

/** 包装一个带 Authorization 头的 Request */
export function authedRequest(url: string, init: RequestInit = {}, token: string): Request {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  return new Request(url, { ...init, headers });
}

/** 解析 NextResponse.json 响应体 */
export async function parseJson<T = unknown>(res: Response): Promise<{ status: number; body: T }> {
  return {
    status: res.status,
    body: (await res.json()) as T,
  };
}
