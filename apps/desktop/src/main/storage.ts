import { app } from "electron";
import { join } from "node:path";
import { chmodSync } from "node:fs";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "@gravity/core/db";
import { MIGRATIONS, applyMigrations } from "./migrations";

let sqlite: Database.Database | null = null;
let db: ReturnType<typeof createDrizzle> | null = null;

function createDrizzle(conn: Database.Database) {
  return drizzle(conn, { schema });
}

export function initStorage(): void {
  const file = join(app.getPath("userData"), "gravity.db");
  sqlite = new Database(file);
  chmodSync(file, 0o600);
  sqlite.pragma("journal_mode = WAL");

  // 原子迁移:全部成功才升 user_version,失败抛错让下次启动可重试
  // (SQLite 没有 DDL 事务,但 better-sqlite3 的 db.transaction() 包裹 JS 端操作 + 显式 catch)
  const targetVersion = MIGRATIONS.length;
  try {
    applyMigrations(sqlite);
  } catch (err) {
    const current = sqlite.pragma("user_version", { simple: true }) as number;
    sqlite.close();
    sqlite = null;
    throw new Error(
      `[gravity] 迁移失败:目标 v${targetVersion}。` +
        `${(err as Error).message}。已回滚未提交部分,user_version 仍为 ${current},下次启动可重试。`,
    );
  }

  db = createDrizzle(sqlite);
  console.log(`[gravity] storage ready: ${file} (schema v${targetVersion})`);
}

export function getDb() {
  if (!db) throw new Error("storage 未初始化");
  return db;
}

// ---- settings KV(密钥等轻量配置) ----

export function getSetting(key: string): string | null {
  if (!sqlite) throw new Error("storage 未初始化");
  const row = sqlite.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string): void {
  if (!sqlite) throw new Error("storage 未初始化");
  sqlite
    .prepare("INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(key, value);
}

export function deleteSetting(key: string): void {
  if (!sqlite) throw new Error("storage 未初始化");
  sqlite.prepare("DELETE FROM settings WHERE key = ?").run(key);
}
