/**
 * B 线 mock persona seed 脚本 —— 脱敏虚构人设写入本地 SQLite,
 * 用来跑 dogfooding 时省去手敲一轮 onboarding 提示词(roadmap 开放决策 3
 * 没真人设之前先用这个,跑通 B 线流程)。
 *
 * 用法:
 *   pnpm tsx scripts/seed-b-persona.ts            # 用 docs/fixtures/b-line-mock-persona.json
 *   pnpm tsx scripts/seed-b-persona.ts --reset     # 先清掉现有 personal 档案再 seed
 *
 * 数据落点:`<userData>/gravity.db` —— 通过 resolveUserDataDir() 拼出:
 *   - macOS : ~/Library/Application Support/@gravity/desktop
 *   - Linux : ~/.config/@gravity/desktop
 *   - Windows: %APPDATA%/@gravity/desktop
 *   - 覆写:env `GRAVITY_USER_DATA=/some/path`(CI / sandbox / 自定义安装都用)
 * 备份:<userData>/gravity.db.bak-seed-b-persona
 *
 * 副作用:
 * - profiles 表新增 1 行(kind=personal, id 见 persona.json 推断)
 * - settings 表写 active_profile_id 指向该档案
 *
 * 重置(--reset):只删 personal 档案,以及这些档案关联的 strategies/plans,
 * 不动 product 档案及其关联数据。
 *
 * ⚠️ fixture 字段说明:
 * - `profile.*`  ← 入库到 profiles.data(jsonb)
 * - `track` / `first30Days` / `promptsToType`  ← **不入库**
 * 这些是给 dogfooding tester 在 chat 里手敲的提示词,设计意图是「mock 只解决
 * 档案字段从哪来,不解决 AI 怎么引用档案」 —— 真人设就位前,AI 引用 mock 档案
 * 的文风可能跟真人设不同,这点 walkthrough 文档有注明。
 *
 * 安全:备份原 DB 后才改;restore 失败 throw 出去由用户决定。
 */

import { existsSync, copyFileSync, rmSync, readFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** 解析 userData 目录:env 覆写 → 按 platform 拼默认。 */
function resolveUserDataDir(): string {
  const fromEnv = process.env.GRAVITY_USER_DATA;
  if (fromEnv && fromEnv.trim().length > 0) return fromEnv;
  const os = platform();
  if (os === "darwin") return join(homedir(), "Library", "Application Support", "@gravity", "desktop");
  if (os === "win32") return join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "@gravity", "desktop");
  // Linux + 其他 unix
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "@gravity", "desktop");
}

/** 解析 fixture 路径:跟脚本同仓(不依赖 process.cwd() —— 跨 cwd 跑也找得到) */
function resolveFixturePath(): string {
  // tsx 跑 .ts 文件时 import.meta.url 是 file:// 形式,需要 fileURLToPath 解
  const here = fileURLToPath(import.meta.url);
  // here = .../gravity/scripts/seed-b-persona.ts
  // dirname(here) = .../gravity/scripts/  →  上一级是 .../gravity/  →  fixture 在 docs/fixtures/...
  return resolve(dirname(here), "..", "docs", "fixtures", "b-line-mock-persona.json");
}

const DB_PATH = join(resolveUserDataDir(), "gravity.db");
const BACKUP = DB_PATH + ".bak-seed-b-persona";
const FIXTURE = resolveFixturePath();

interface PersonaFile {
  profile: {
    name: string;
    background: string;
    strengths: string;
    interests: string;
    timeBudgetHoursPerWeek: number;
    resources: string;
    monetizationGoal: string;
    notes?: string;
  };
  /** 见文件头注释:不入库,只在 chat 里手敲 */
  track: { id: string; why: string; positioning: unknown };
  /** 见文件头注释:不入库,只在 chat 里手敲 */
  first30Days: unknown;
  /** 见文件头注释:不入库,按这个顺序在 chat 里逐条输入 */
  promptsToType: string[];
}

async function main(): Promise<void> {
  const reset = process.argv.includes("--reset");
  console.log(`[seed-b-persona] userData: ${resolveUserDataDir()}`);
  console.log(`[seed-b-persona] db:      ${DB_PATH}`);
  console.log(`[seed-b-persona] fixture: ${FIXTURE}`);
  if (!existsSync(DB_PATH)) {
    console.error(`[seed-b-persona] DB 不存在:${DB_PATH} —— 请先跑一次 pnpm dev 初始化`);
    process.exit(1);
  }
  if (!existsSync(FIXTURE)) {
    console.error(`[seed-b-persona] fixture 缺失:${FIXTURE}`);
    process.exit(1);
  }

  // 备份原 DB(覆盖前一份)
  if (existsSync(BACKUP)) rmSync(BACKUP, { force: true });
  copyFileSync(DB_PATH, BACKUP);
  console.log(`[seed-b-persona] 备份原 DB → ${BACKUP}`);

  const persona: PersonaFile = JSON.parse(readFileSync(FIXTURE, "utf-8"));
  const profileId = `persona_${persona.profile.name.replace(/\s+/g, "_")}_${Date.now().toString(36)}`;
  const now = Date.now();

  const Database = (await import("better-sqlite3")).default;
  const db = new Database(DB_PATH);

  try {
    if (reset) {
      // 删 personal 档案 + 关联 strategies/plans(级联由 FK 决定;旧 schema 没 FK,手动清)
      // 注意:plans.strategy_id 要跟 personalId 关联的 strategies 联级删,
      // 不能直接 SELECT id FROM strategies(会把 product 档案的 plans 也删了)
      db.transaction(() => {
        const personalIds = (db.prepare(`SELECT id FROM profiles WHERE kind = 'personal'`).all() as { id: string }[]).map((r) => r.id);
        if (personalIds.length === 0) return;
        const placeholders = personalIds.map(() => "?").join(",");
        // 1. 删 personal 档案关联的 strategies
        db.prepare(`DELETE FROM strategies WHERE profile_id IN (${placeholders})`).run(...personalIds);
        // 2. 删那些 strategies 关联的 plans(限定 IN (personal strategies 的 id),不误伤 product)
        const personalStrategyIds = (db.prepare(`SELECT id FROM strategies WHERE profile_id IN (${placeholders})`).all() as { id: string }[]).map((r) => r.id);
        if (personalStrategyIds.length > 0) {
          const ph2 = personalStrategyIds.map(() => "?").join(",");
          db.prepare(`DELETE FROM plans WHERE strategy_id IN (${ph2})`).run(...personalStrategyIds);
        }
        // 3. 删 personal 档案本身
        db.prepare(`DELETE FROM profiles WHERE id IN (${placeholders})`).run(...personalIds);
        console.log(`[seed-b-persona] --reset:清掉 ${personalIds.length} 个 personal 档案 + 关联 ${personalStrategyIds.length} 个 strategies / plans`);
      })();
    }

    db.transaction(() => {
      // 1. profiles(把 persona.profile 字段塞 data jsonb;track/first30Days/promptsToType 见文件头注释不入库)
      const data = {
        name: persona.profile.name,
        background: persona.profile.background,
        strengths: persona.profile.strengths,
        interests: persona.profile.interests,
        timeBudgetHoursPerWeek: persona.profile.timeBudgetHoursPerWeek,
        resources: persona.profile.resources,
        monetizationGoal: persona.profile.monetizationGoal,
        notes: persona.profile.notes ?? "",
      };
      db.prepare(
        `INSERT INTO profiles (id, kind, data, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(profileId, "personal", JSON.stringify(data), now, now);
      console.log(`[seed-b-persona] inserted profile: ${profileId} (kind=personal)`);

      // 2. settings.active_profile_id
      db.prepare(
        `INSERT OR REPLACE INTO settings (key, value) VALUES ('active_profile_id', ?)`,
      ).run(profileId);
      console.log(`[seed-b-persona] set active_profile_id = ${profileId}`);
    })();

    // 读出最终状态
    const profile = db.prepare(`SELECT id, kind, data FROM profiles WHERE id = ?`).get(profileId) as
      | { id: string; kind: string; data: string }
      | undefined;
    const active = (db.prepare(`SELECT value FROM settings WHERE key = 'active_profile_id'`).get() as
      | { value: string }
      | undefined)?.value;

    console.log("\n=== 完成 ===");
    console.log(`  profile_id: ${profile?.id}`);
    console.log(`  kind:      ${profile?.kind}`);
    console.log(`  active:    ${active}`);
    console.log(`  name:      ${JSON.parse(profile?.data ?? "{}").name}`);
    console.log("\n=== 下一步 ===");
    console.log("  1. 启动 app: pnpm dev");
    console.log("  2. 工作台档案区应直接显示该档案(跳过 onboarding)");
    console.log("  3. 跟 persona.json 的 promptsToType 顺序,在 chat 里挨条触发");
    console.log("  4. 跑完一遍,记录卡点 / 文案问题 / 死路");
    console.log("\n=== 还原 ===");
    console.log(`  ${DB_PATH} → backup at ${BACKUP}`);
    console.log(`  cp "${BACKUP}" "${DB_PATH}"`);
    console.log(`  Windows PowerShell: Copy-Item "${BACKUP}" "${DB_PATH}"`);
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error("[seed-b-persona] 失败:", err);
  process.exit(1);
});
