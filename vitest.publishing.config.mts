import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: { tsconfigPaths: true },
  // `creatorTab.test.ts` 原先漏在名单外 —— 它是发布链路的**入口表**(各渠道打开哪个
  // 创作页),加渠道时最先踩的就是它。按文件名逐个点名必然漏,这里补上。
  // `publishLink.contract.test.ts` 同理:它钉的是「能力位为 true ⟹ 那条链路真的接得上」,
  // 而链路三件事(入口表 / manifest 覆盖 / MAIN world 身份脚本)恰好是加渠道时最容易漏的。
  test: { include: ["packages/core/src/publishing/schedule/extension-publish.test.ts", "packages/core/src/platforms/registry.test.ts", "apps/extension/src/**/publishing.test.ts", "apps/extension/src/background/creatorTab.test.ts", "apps/extension/src/background/publishLink.contract.test.ts", "apps/extension/src/platforms/xiaohongshu-publish.test.ts", "apps/extension/src/platforms/zhihu-publish.test.ts", "apps/desktop/src/main/collection/publishing.test.ts"], environment: "node", fileParallelism: false },
});
