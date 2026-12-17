import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { industryTemplates, templatesSeedLog } from "@/lib/db/schema";
import { genId } from "@gravity/core";
import { INDUSTRY_TEMPLATES } from "./registry";

/**
 * 行业模板 seed(25-B §6.3)
 *
 * 启动 hook 跑(NEXT_RUNTIME=nodejs + DATABASE_URL,见 instrumentation.ts):
 * 1. 读 INDUSTRY_TEMPLATES 5 模板
 * 2. 对每个:
 *    - 已有 row:版本号变更 → 更新 payload + 写 templates_seed_log 'migrated'
 *    - 已有 row:版本号一致 → 'skipped_disabled' 不写 DB(避免日志噪声)
 *    - 无 row → insert + 'inserted'
 * 3. 失败抛出(启动失败,避免空模板跑)
 *
 * 与 seedPlans(PR-A2)对齐:同一 upsert 模式,失败抛错,改动可热生效。
 */
export async function seedTemplates(triggeredBy: "boot" | "admin_replay" = "boot"): Promise<void> {
  const db = getDb();
  const now = new Date();

  for (const tpl of INDUSTRY_TEMPLATES) {
    const existing = await db
      .select({ id: industryTemplates.id, schemaVersion: industryTemplates.schemaVersion })
      .from(industryTemplates)
      .where(sql`${industryTemplates.slug} = ${tpl.slug}`)
      .limit(1);

    if (existing.length === 0) {
      // insert
      await db.insert(industryTemplates).values({
        id: genId("tpl"),
        slug: tpl.slug,
        displayName: tpl.displayName,
        description: tpl.description,
        line: tpl.line,
        schemaVersion: tpl.schemaVersion,
        payload: tpl,
        disabledAt: null,
      });
      await db.insert(templatesSeedLog).values({
        id: genId("seedlog"),
        triggeredBy,
        slug: tpl.slug,
        action: "inserted",
        fromVersion: null,
        toVersion: tpl.schemaVersion,
      });
    } else if (existing[0].schemaVersion !== tpl.schemaVersion) {
      // migrate(版本号变更)
      await db
        .update(industryTemplates)
        .set({
          displayName: tpl.displayName,
          description: tpl.description,
          line: tpl.line,
          schemaVersion: tpl.schemaVersion,
          payload: tpl,
          updatedAt: now,
        })
        .where(sql`${industryTemplates.slug} = ${tpl.slug}`);
      await db.insert(templatesSeedLog).values({
        id: genId("seedlog"),
        triggeredBy,
        slug: tpl.slug,
        action: "migrated",
        fromVersion: existing[0].schemaVersion,
        toVersion: tpl.schemaVersion,
      });
    }
    // 版本一致不写日志(避免每次启动 spam)
  }
}
