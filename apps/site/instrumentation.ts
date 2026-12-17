/**
 * 服务启动钩子:自动应用数据库迁移 + 种子数据(dev 与 prod)。
 * 未配置 DATABASE_URL 时跳过(开发环境内容走 JSON 兜底,见 lib/content.ts)。
 * 迁移 / seed 失败直接抛错让服务启动失败,避免带旧 schema 或空 plans 跑。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.DATABASE_URL) {
    const { runMigrations } = await import("@/lib/db/migrate");
    await runMigrations();

    // M3 PR-A2:plans 档位元数据 seed(必须在注册流程被访问前完成,否则
    // `/api/v1/plans` 返回空 → 用户看不到订阅页)。Upsert 语义:已存在覆盖
    // (价格 / 配额调整后启动自动生效),不存在插入。
    const { seedPlans } = await import("@/lib/billing/seedPlans");
    await seedPlans();

    // M3 PR-B1:行业模板 seed(新建档案向导要在 5 行业里选;必须启动就绪)。
    // Upsert + 版本号变更触发 migrate,日志留 templates_seed_log(25-B §6.3)。
    const { seedTemplates } = await import("@/lib/templates/seedTemplates");
    await seedTemplates("boot");
  }
}
