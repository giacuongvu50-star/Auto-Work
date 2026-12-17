#!/usr/bin/env node
/**
 * 引力场 Gravity · pro ↔ flash 对比 CLI runner(2026-09-18)
 *
 * 用法:
 *   pnpm --filter @gravity/core eval:models
 *
 * 行为:
 * - 检测 DEEPSEEK_API_KEY → 用真实 deepseek provider(两个档位各跑一遍)
 * - 否则用 mock provider(**两个档位输出必然相同**,只能验 harness 不退化)
 * - 跑 runModelCompare(诊断 / 策略 / 赛道 / 定位 四个用例 × pro|flash)
 * - 打印摘要表到 stdout,完整报告写 docs/eval/model-compare-results.md(便于 git diff 与人工评阅)
 *
 * 退出码:始终 0。eval 是 advisory,不是 CI gate。
 *
 * B 线档案复用 dogfooding 那份 fixture(`docs/fixtures/b-line-mock-persona.json`),
 * 保证评的是「平时真正喂给引擎的那份真实输入」,不是另造一份漂亮的样例。
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatCompareReport, runModelCompare, PRODUCT_FIXTURE } from "../src/engine/eval/model-compare";
import { createDeepSeekProvider, createMockProvider, type LLMProvider } from "../src/providers";
import { findTrack } from "../src/tracks";
import type { PersonalProfile } from "../src/types";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..", "..", "..");
const FIXTURE = join(ROOT, "docs", "fixtures", "b-line-mock-persona.json");
const REPORT_PATH = join(ROOT, "docs", "eval", "model-compare-results.md");

interface PersonaFile {
  profile: Omit<PersonalProfile, "kind" | "id" | "createdAt" | "updatedAt">;
  track: { id: string };
}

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
  const persona = JSON.parse(readFileSync(FIXTURE, "utf-8")) as PersonaFile;
  const personalProfile: PersonalProfile = {
    kind: "personal",
    id: "eval_personal",
    ...persona.profile,
    // 时间戳不进 prompt(stripMeta 会剥掉),固定值即可,免得每次跑报告都白白 diff
    createdAt: 0,
    updatedAt: 0,
  };
  const trackId = persona.track.id;
  const trackName = findTrack(trackId)?.name ?? trackId;

  const { provider, label } = pickProvider();
  const stamp = new Date().toISOString();
  console.log(`[eval:models] provider=${label}  档位=pro|flash  时间=${stamp}`);
  console.log(`[eval:models] B 线档案=${personalProfile.name}(赛道:${trackName})  A 线用例=${PRODUCT_FIXTURE.name}`);
  if (label === "mock") {
    console.log(`[eval:models] ⚠️ 没有 DEEPSEEK_API_KEY:两个档位走同一 mockFallback,输出必然相同,只能验 harness 不退化`);
  }

  const results = await runModelCompare(provider, { personalProfile, trackName, trackId });

  const report = [
    formatCompareReport(results, { providerLabel: label, personalProfileName: personalProfile.name }),
    ``,
    `> 时间:${stamp}`,
    `> 生成命令:\`pnpm --filter @gravity/core eval:models\`;harness 源码 \`packages/core/src/engine/eval/model-compare.ts\`。`,
    ``,
  ].join("\n");

  console.log("\n" + report.split("## 摘要")[1]?.split("## ")[0]?.trim().slice(0, 2000));

  try {
    mkdirSync(dirname(REPORT_PATH), { recursive: true });
    writeFileSync(REPORT_PATH, report, "utf8");
    console.log(`\n[eval:models] 完整报告已写入 ${REPORT_PATH}(请人工评阅)`);
  } catch (err) {
    console.warn(`[eval:models] 写入报告失败:`, err);
  }
}

main().catch((err) => {
  console.error("[eval:models] 失败:", err);
  process.exit(0); // advisory,不挂 CI
});
