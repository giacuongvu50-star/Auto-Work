import { grantRuntimeAccess } from "./permissions";
import { promises as fs } from "node:fs";
import path from "node:path";
import { migrationsDir } from "./migrationsDir";
import { getMigrationPool } from "./client";

/**
 * 迁移执行器:按文件名顺序执行 db/migrations/*.sql,已在 schema_migrations 记录过的跳过。
 * 每个迁移文件在一个事务内执行;服务启动时经 instrumentation.ts 自动运行(见技术方案 §3.9 部署形态)。
 */
export async function runMigrations(): Promise<void> {
  const pool = getMigrationPool();
  const locked = await pool.connect();
  try {
    await locked.query("SELECT pg_advisory_lock(hashtext('gravity-public-migrations'))");
    await locked.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const dir = migrationsDir();
    const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
    const { rows } = await locked.query<{ name: string }>("SELECT name FROM schema_migrations");
    const applied = new Set(rows.map((r) => r.name));

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await fs.readFile(path.join(dir, file), "utf8");
      const client = locked;
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
        console.log(`[gravity] 已应用迁移:${file}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }
    await grantRuntimeAccess(locked, "public");
  } finally {
    try { await locked.query("SELECT pg_advisory_unlock(hashtext('gravity-public-migrations'))"); locked.release(); }
    catch { locked.release(new Error("迁移锁释放失败")); }
  }
}
