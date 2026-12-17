import { existsSync } from "node:fs";
import path from "node:path";

/**
 * 解析迁移目录。
 *
 * 生产上服务以 `WorkingDirectory=/opt/gravity/apps/site` 启动,`process.cwd()/db/migrations`
 * 直接命中。但这个假设很脆:换个目录启动就静默读不到迁移(#38 那次踩过类似的坑),
 * 从仓库根跑 vitest 时也不成立 —— PG 集成测试全挂在 ENOENT 上就是这个原因。
 *
 * 故按顺序尝试:cwd → cwd/apps/site。都不存在时返回第一个,让调用方的 ENOENT
 * 带上一个有意义的路径。
 */
export function migrationsDir(...sub: string[]): string {
  const candidates = [
    path.join(process.cwd(), "db", "migrations", ...sub),
    path.join(process.cwd(), "apps", "site", "db", "migrations", ...sub),
  ];
  return candidates.find((p) => existsSync(p)) ?? candidates[0]!;
}
