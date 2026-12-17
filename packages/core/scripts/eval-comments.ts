#!/usr/bin/env node
/**
 * 引力场 Gravity · 评论引擎 A/B 评估 CLI runner(评审 §3.L 上线)
 *
 * 用法:
 *   pnpm --filter @gravity/core eval:comments
 *
 * 行为:
 * - 检测 DEEPSEEK_API_KEY 环境变量 → 用真实 deepseek provider
 * - 否则用 mock provider(所有变体同 mockFallback,真实 A/B 结论需要 key)
 * - 跑 runCommentsEval(全部 prompt 变体 × 12 条启发式金标准语料)
 * - 打印格式化的 markdown 表到 stdout
 * - 同时把报告写到 docs/eval/comments-eval-results.md(便于 git 历史留痕)
 *
 * 退出码:始终 0。eval 是「advisory」不是「gate」,CI 不挂构建。
 * 想看真实 A/B 数字 → 配置 DEEPSEEK_API_KEY 然后跑。
 *
 * 注意:这个脚本能直接 import core 源码是因为 tsx + pnpm workspace 的
 * "main": "./src/index.ts" 配置;不需要先 build。
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CORPUS,
  formatEvalTable,
  runCommentsEval,
} from "../src/engine/eval/comments-eval";
import {
  createDeepSeekProvider,
  createMockProvider,
  type LLMProvider,
} from "../src/providers";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..", "..", "..");
const REPORT_PATH = join(ROOT, "docs", "eval", "comments-eval-results.md");

function pickProvider(): { provider: LLMProvider; label: string } {
  const key = process.env.DEEPSEEK_API_KEY;
  if (key) {
    return {
      provider: createDeepSeekProvider({
        getApiKey: async () => key,
        fetchImpl: globalThis.fetch.bind(globalThis),
      }),
      label: "deepseek",
    };
  }
  return { provider: createMockProvider(), label: "mock" };
}

async function main(): Promise<void> {
  const { provider, label } = pickProvider();
  const stamp = new Date().toISOString();
  console.log(
    `[eval:comments] provider=${label}  corpus=${CORPUS.length} 条  时间=${stamp}`,
  );

  const results = await runCommentsEval(provider);

  const table = formatEvalTable(results);
  console.log("\n" + table);

  // 写 markdown 报告(便于 git diff review,生产端也方便贴 issue)
  const top = results[0];
  const runnerUp = results[1];
  const md = [
    `# 评论引擎 A/B 评估报告`,
    ``,
    `- **时间**: ${stamp}`,
    `- **Provider**: ${label}${label === "mock" ? " (无 DEEPSEEK_API_KEY,所有变体同 mockFallback)" : ""}`,
    `- **语料**: ${CORPUS.length} 条启发式金标准`,
    `- **第一名**: \`${top.variant}\`(composite ${top.compositeScore.toFixed(3)})`,
    runnerUp
      ? `- **次名**: \`${runnerUp.variant}\`(composite ${runnerUp.compositeScore.toFixed(3)})`
      : ``,
    ``,
    table,
    ``,
    `> 评审 §3 段:eval 是 advisory,CI 不挂构建。配置 \`DEEPSEEK_API_KEY\` 后跑得`,
    `> 出真实 A/B 结论。详见 \`packages/core/src/engine/eval/comments-eval.ts\`。`,
    ``,
  ].join("\n");

  try {
    mkdirSync(dirname(REPORT_PATH), { recursive: true });
    writeFileSync(REPORT_PATH, md, "utf8");
    console.log(`\n[eval:comments] 报告已写入 ${REPORT_PATH}`);
  } catch (err) {
    console.warn(`[eval:comments] 写入报告失败:`, err);
  }
}

main().catch((err) => {
  console.error("[eval:comments] 失败:", err);
  process.exit(0); // advisory,不挂 CI
});
