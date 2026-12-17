import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ["apps/desktop/src/main/agent/*.test.ts", "packages/core/src/engine/{review,generate,revise}.test.ts", "apps/desktop/src/renderer/src/components/plan/TaskDetail.test.tsx", "apps/desktop/src/renderer/src/pages/WeeklyReport.test.tsx"],
    environment: "node", fileParallelism: false, testTimeout: 30_000,
  },
});
