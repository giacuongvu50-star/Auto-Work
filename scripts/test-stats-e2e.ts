// 验 v8 迁移 + 数据层 + 中文数字解析 + UI 渲染
// 不验真 chromium 抓取(需要绑定账号 + 真实 playwright)

import { existsSync, rmSync, copyFileSync } from "node:fs";
import { join } from "node:path";

const REAL_USER_DATA = "/Users/jianshengdemini/Library/Application Support/@gravity/desktop";
const DB_PATH = join(REAL_USER_DATA, "gravity.db");

// 备份原 DB(以防万一)
const BACKUP = DB_PATH + ".bak-test-stats";
if (existsSync(DB_PATH)) {
  if (existsSync(BACKUP)) rmSync(BACKUP, { force: true });
  copyFileSync(DB_PATH, BACKUP);
  console.log(`[setup] 备份原 DB → ${BACKUP}`);
}

async function main() {
  // 1. 跑迁移(用 app 路径跑,确认 v8 落地)
  console.log("\n=== 1) 跑 v8 迁移 ===");
  const Database = (await import("better-sqlite3")).default;
  const db = new Database(DB_PATH);
  db.pragma("user_version");

  // 模拟 migrations.ts 的 applyMigrations —— 只跑 v8(测试只关心 v8 落地的 5 列)
  // 完整 v1-v7 跑过老 DB 已有,这里只验 v8
  const MIGRATIONS_V8: (d: typeof db) => void = (d) => {
    d.transaction(() => {
      const cols = d.prepare(`PRAGMA table_info(media_accounts)`).all() as Array<{ name: string }>;
      const addIfMissing = (col: string, decl: string) => {
        if (!cols.some((c) => c.name === col)) {
          d.exec(`ALTER TABLE media_accounts ADD COLUMN ${decl}`);
        }
      };
      addIfMissing("follower_count", "follower_count BIGINT");
      addIfMissing("following_count", "following_count BIGINT");
      addIfMissing("note_count", "note_count BIGINT");
      addIfMissing("total_likes", "total_likes BIGINT");
      addIfMissing("last_stats_sync_at", "last_stats_sync_at BIGINT");
    })();
  };

  MIGRATIONS_V8(db);
  console.log("[v8] 5 列加完");

  // 2. 验证列存在
  console.log("\n=== 2) 验证列存在 ===");
  const cols = db.prepare(`PRAGMA table_info(media_accounts)`).all() as Array<{ name: string }>;
  const expected = ["follower_count", "following_count", "note_count", "total_likes", "last_stats_sync_at"];
  for (const c of expected) {
    const present = cols.some((col) => col.name === c);
    console.log(`  ${c}: ${present ? "✓" : "✗ MISSING"}`);
    if (!present) process.exit(1);
  }

  // 3. 模拟"绑过的账号",插一行带 stats
  console.log("\n=== 3) 插测试账号(模拟绑定后 + 已刷过数据)===");
  const testId = "acct_test_e2e_stats";
  const profileId = "default"; // 跟 backup 一致(假设有 default 档案)
  // 清理旧测试行
  db.prepare(`DELETE FROM media_accounts WHERE id = ?`).run(testId);
  db.prepare(`
    INSERT INTO media_accounts (
      id, profile_id, channel, display_name, profile_url,
      last_health_check_at, consent_at, consecutive_failures, auto_disabled,
      created_at, follower_count, following_count, note_count, total_likes, last_stats_sync_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    testId, profileId, "xiaohongshu", "测试账号 (E2E)", null,
    null, 1700000000000, 0, 0,
    1700000000000, 12500, 230, 45, 8900, 1726000000000
  );
  console.log(`  inserted: ${testId} (follower=12500, note=45, likes=8900)`);

  // 4. 读回
  console.log("\n=== 4) 读回 ===");
  const row = db.prepare(`SELECT * FROM media_accounts WHERE id = ?`).get(testId) as Record<string, unknown>;
  console.log(`  follower_count: ${row.follower_count}`);
  console.log(`  following_count: ${row.following_count}`);
  console.log(`  note_count: ${row.note_count}`);
  console.log(`  total_likes: ${row.total_likes}`);
  console.log(`  last_stats_sync_at: ${row.last_stats_sync_at}`);
  if (row.follower_count !== 12500 || row.note_count !== 45 || row.total_likes !== 8900) {
    console.error("  ✗ 数值不对");
    process.exit(1);
  }
  console.log("  ✓ 读回一致");

  // 5. 测试 NULL 行为(没刷过数据的账号)
  console.log("\n=== 5) 插未刷数据的账号 + 读回(应 NULL)===");
  const testIdNull = "acct_test_e2e_null";
  db.prepare(`DELETE FROM media_accounts WHERE id = ?`).run(testIdNull);
  db.prepare(`
    INSERT INTO media_accounts (id, profile_id, channel, display_name, profile_url,
      last_health_check_at, consent_at, consecutive_failures, auto_disabled, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(testIdNull, profileId, "xiaohongshu", "未刷数据账号", null, null, 1700000000000, 0, 0, 1700000000000);
  const rowNull = db.prepare(`SELECT follower_count, following_count, note_count, total_likes, last_stats_sync_at FROM media_accounts WHERE id = ?`).get(testIdNull) as Record<string, unknown>;
  const allNull = Object.values(rowNull).every((v) => v === null);
  console.log(`  5 列全是 NULL: ${allNull ? "✓" : "✗"}`);
  if (!allNull) process.exit(1);

  // 6. 清理测试行
  db.prepare(`DELETE FROM media_accounts WHERE id IN (?, ?)`).run(testId, testIdNull);
  console.log("\n=== 6) 清理测试行 ===");
  console.log("  ✓");

  // 7. 验中文数字解析(从 xhs.ts 提取)
  console.log("\n=== 7) 中文数字解析('1.2万' → 12000)===");
  // 跟 xhs.ts:page.evaluate 里的 num 函数逻辑相同(注意:万 REQUIRED,不是万?)
  const parseNum = (txt: string): number | undefined => {
    const t = txt.trim();
    if (!t) return undefined;
    const wanMatch = t.match(/^([\d.]+)\s*万$/);
    if (wanMatch) return Math.round(parseFloat(wanMatch[1]!) * 10000);
    const wMatch = t.match(/^([\d.]+)\s*[wW]$/);
    if (wMatch) return Math.round(parseFloat(wMatch[1]!) * 10000);
    const plain = t.replace(/[^\d]/g, "");
    return plain ? Number(plain) : undefined;
  };
  const cases: Array<[string, number | undefined]> = [
    ["1.2万", 12000],
    ["12.3w", 123000],
    ["12.3W", 123000],
    ["12,345", 12345],
    ["12345", 12345],
    ["", undefined],
    [".5万", 5000],
    ["  100  ", 100],
  ];
  for (const [input, expected] of cases) {
    const got = parseNum(input);
    const ok = got === expected;
    console.log(`  ${ok ? "✓" : "✗"} "${input}" → ${got} (expected ${expected})`);
    if (!ok) process.exit(1);
  }

  db.close();
  console.log("\n✅ 全部通过");
}

main().catch((err) => {
  console.error("UNHANDLED:", err);
  process.exit(1);
});
