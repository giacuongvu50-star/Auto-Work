import { defineConfig } from "vitest/config";

/**
 * 仓库级 vitest 配置
 *
 * 包含 apps + packages 下所有 *.test.ts / *.test.tsx
 * Node 环境(原生 tsconfig paths 解析 apps/site 的 @ 别名)
 *
 * globalSetup 起一个共享 PG 容器(Tier 5 集成测试用),所有 PG 测试
 * 通过 process.env.GRAVITY_TEST_PG_URL 拿连接。
 */
export default defineConfig({
  // Allow a local test-only configuration for VM-backed Docker sockets.
  envPrefix: ["VITE_", "DOCKER_HOST", "TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE"],
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    include: [
      "apps/**/*.test.ts",
      "apps/**/*.test.tsx",
      "packages/**/*.test.ts",
      "packages/**/*.test.tsx",
    ],
    exclude: ["**/node_modules/**", "**/out/**", "**/.next/**", "**/dist/**"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 120_000, // testcontainers 启动较慢
    globalSetup: ["./apps/site/lib/db/__tests__/setup.global.ts"],
    // 测试文件依次执行,不并行。
    //
    // 起因:PG 集成测试共用一个容器。lib/db/*.test.ts 直接用容器默认库,并行跑
    // 会互相 TRUNCATE / DROP schema;API route 测试虽已按文件分库(见
    // apps/site/app/api/v1/__tests__/helpers.ts),但 setupApiTests 靠改
    // process.env.DATABASE_URL 切库,多文件同进程交错跑会串。串行最省心,当前
    // 规模(约 300 个用例)可以接受。
    //
    // 注意:vitest 4 已经不认 poolOptions.forks.singleFork(静默忽略,不报错),
    // 之前写的那个配置实际上等于没写,文件一直在并行跑 —— 这就是 #222 里
    // 「非确定 5~64 个 fail」的来源。fileParallelism 才是 vitest 4 的开关。
    fileParallelism: false,
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: [
        "apps/site/lib/db/**/*.ts",
        "apps/site/lib/ai/**/*.ts",
        "packages/core/src/**/*.ts",
        "apps/desktop/src/main/**/*.ts",
        "apps/desktop/src/renderer/src/lib/**/*.ts",
      ],
      exclude: ["**/*.test.ts", "**/*.d.ts"],
    },
  },
});