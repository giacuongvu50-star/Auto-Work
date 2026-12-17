import { defineConfig } from "vitest/config";

// 本机通信测试独立运行，不依赖 Docker；数据库集成测试仍由仓库默认配置运行。
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    // 扩展侧各渠道的采集 reader 用 glob 收 —— 原先逐个点名(xiaohongshu / xiaohongshu-account),
    // 于是每接一个渠道都要回来加一行,漏了就是「新渠道的测试根本没跑」。各文件用
    // `@vitest-environment jsdom` 逐文件覆盖下面的 `environment: "node"`。
    include: ["apps/desktop/src/main/collection/*.test.ts", "apps/native-host/*.test.ts", "packages/core/src/collection/accounts/collection.test.ts", "apps/extension/src/platforms/*.test.ts", "apps/desktop/src/renderer/src/components/data/CollectionPanel.test.tsx", "apps/desktop/src/renderer/src/components/LocalServicePanel.test.tsx"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 15_000,
    hookTimeout: 30_000,
  },
});
