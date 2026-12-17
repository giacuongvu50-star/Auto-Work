import { defineConfig } from "vitest/config";

/**
 * 轻量并行单元测试配置（无需 Docker / PostgreSQL）。
 *
 * 覆盖 apps/desktop、packages/core、apps/extension 下的全部纯单测，
 * 并行跑文件，适合日常 TDD 与快速回归。
 * 如需运行依赖真实 PG 容器的 apps/site 集成测试，请使用 `pnpm test`。
 */
export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    include: [
      "apps/desktop/**/*.test.ts",
      "apps/desktop/**/*.test.tsx",
      "apps/extension/**/*.test.ts",
      "apps/extension/**/*.test.tsx",
      "packages/**/*.test.ts",
      "packages/**/*.test.tsx",
    ],
    exclude: ["**/node_modules/**", "**/out/**", "**/.next/**", "**/dist/**"],
    environment: "node",
    // Node 25 exposes an incomplete global localStorage without a backing file.
    // Let jsdom supply its per-window implementation in renderer tests.
    execArgv: Number(process.versions.node.split(".")[0]) >= 25 ? ["--no-experimental-webstorage"] : [],
    testTimeout: 30_000,
    fileParallelism: true,
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: [
        "packages/core/src/**/*.ts",
        "apps/desktop/src/main/**/*.ts",
        "apps/desktop/src/renderer/src/lib/**/*.ts",
      ],
      exclude: ["**/*.test.ts", "**/*.test.tsx", "**/*.d.ts"],
    },
  },
});
