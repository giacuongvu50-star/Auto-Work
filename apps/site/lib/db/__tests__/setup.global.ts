import { setupPg, teardownPg, isPgAvailable } from "./setup";

/**
 * vitest globalSetup:测试入口起 PG,出口停 PG。
 *
 * 默认 Docker 不可用时允许跳过 PG 测试；显式配置测试库或已经启动数据库后
 * 初始化失败必须终止，避免在护栏拒绝或迁移不完整的数据库上继续执行。
 * worker 通过 GRAVITY_TEST_PG_URL 判断可用性，不依赖跨进程 globalThis。
 */
export async function setup(): Promise<void> {
  const explicitDatabase = Boolean(process.env.GRAVITY_TEST_PG_URL);
  try {
    await setupPg();
  } catch (err) {
    if (explicitDatabase || isPgAvailable()) throw err;
    console.warn(
      "[tier5-setup] PG 容器启动失败 → 所有 PG 集成测试将 skip。",
      "原因:",
      err instanceof Error ? err.message : String(err),
    );
  }
}

export async function teardown(): Promise<void> {
  await teardownPg();
}

/** 测试入口用:export 出来给 test 文件用 */
export { isPgAvailable };
