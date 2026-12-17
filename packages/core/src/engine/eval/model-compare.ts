import type { LLMProvider, LLMTier } from "../../providers/types";
import type { PersonalProfile, ProductProfile } from "../../types";
import { diagnoseProduct } from "../diagnose";
import { draftPositioning } from "../positioning";
import { draftProductStrategy } from "../strategy";
import { recommendTracks } from "../tracks-match";

/**
 * pro ↔ flash 对比 harness(2026-09-18)。
 *
 * 用途:给「某个引擎该不该用 pro」这件事提供**证据**,而不是靠直觉拍板。
 * 2026-09-18 已按可逆性把计划 / 复盘 / 评论降到 flash(见 docs/24 §6.3);剩下
 * 诊断 / 赛道推荐 / 定位 / 策略 仍在 pro 上,这份 harness 就是用来决定它们的。
 *
 * ## 怎么比
 *
 * 同一份输入,同一个引擎,**只换模型**:`atTier()` 包一层 provider 壳覆写 `req.tier`。
 * 不给引擎加 tier 参数是有意的 —— 档位是引擎自己的产品决策,不该为了评测开个后门;
 * 包壳能保证跑的就是生产那份 prompt,差异只来自模型。
 *
 * ## 怎么读结果
 *
 * **没有自动质量分**,这点和评论 eval(`comments-eval.ts`)不同:评论有启发式金标准
 * (高意向 P/R / 覆盖率),而策略、定位这类开放产出没有标准答案,自动打分只会自欺。
 * 所以报告给的是:两段并排的原文(人工评阅)+ 两个**辅助**指标(耗时 / 输出长度)
 * 和成败(true/false —— 结构化输出失败意味着 `completeStructured` 三次重试都没拿到
 * 合法 JSON,那是硬伤,不是风格差异)。
 *
 * ⚠️ 用 mock provider 跑时两个档位输出完全相同(引擎都走 `mockFallback`),
 * 只能验 harness 不退化,真结论必须配 `DEEPSEEK_API_KEY`。
 *
 * 人工评阅时建议重点看:
 * - 该细的地方有没有偷懒(策略的 personas / sellingPoints 是不是具体到能直接抄,而不是「年轻用户」这种废话);
 * - 该守的约束有没有破(渠道必须在白名单里、目标必须可量化、定位必须跟前人设一致);
 * - 有没有「看起来对但抄不动」的车轱辘话 —— flash 最常见的退化形态。
 */

/** A 线用例的固定输入 —— 虚构产品,不指向任何真实项目 */
export const PRODUCT_FIXTURE: ProductProfile = {
  kind: "product",
  id: "eval_product",
  name: "截图说(虚构)",
  url: "https://example.com",
  problem: "独立开发者写完一个功能,发到社交平台却没人点,不知道文案该写什么、发哪。",
  targetUsers: "1~3 人的独立开发 / 小团队,产品已上线但推广靠随手发帖。",
  scenarios: "上线新版本要写推广文案;想找同类产品在哪些渠道被讨论过;发完之后不知道效果算好还是差。",
  differentiation: "不做通用 AI 写作,只做「产品 → 分渠道文案」这一步;内置各渠道的合规与风格约束(小红书不能有外链等)。",
  pricing: "免费 3 次 / 月;Pro ¥39 / 月不限次;不按 seat 收。",
  notes: "目标用户是开发者,付费意愿中等偏上,但极讨厌营销腔。",
  createdAt: 0,
  updatedAt: 0,
};

/** 策略用例固定用同一份诊断结论 —— 只让「策略那一步」的模型变,别把诊断的差异混进来 */
export const DIAGNOSIS_FIXTURE = {
  readiness: "risky",
  summary: "产品定位清楚,但推广侧几乎没有沉淀:没有渠道优先级依据,也没有可量化的目标。",
  issues: [
    {
      area: "content" as const,
      severity: "high" as const,
      detail: "没有 30 天可量化目标,无法判断推广是否有效。",
      suggestion: "先定两个可量化目标(如两周内 3 个渠道各发 5 条、累计 50 次访问)。",
    },
    {
      area: "positioning" as const,
      severity: "medium" as const,
      detail: "「随手发帖」意味着没有主渠道,精力被摊平。",
      suggestion: "按目标用户聚集地选 2 个主渠道,其余先放弃。",
    },
  ],
};

const PAGE_TEXT_FIXTURE = "截图说 —— 把产品变成能发出去的文案。免费试用 3 次。";

/** harness 的输入:两个档案都从外部传进来(CLI 读 fixture,测试用内置) */
export interface ModelCompareInputs {
  personalProfile: PersonalProfile;
  /** 已选定的赛道(定位用例要用) */
  trackName: string;
  trackId?: string;
  productProfile?: ProductProfile;
  pageText?: string;
}

export interface CompareCase {
  id: string;
  label: string;
  /** 为什么这个用例值得比 —— 写进报告,免得几个月后有人不知道为什么跑它 */
  why: string;
  run: (provider: LLMProvider) => Promise<unknown>;
}

export interface CompareRun {
  tier: LLMTier;
  ok: boolean;
  error?: string;
  ms: number;
  chars: number;
  /** 产出原文(格式化 JSON),给人工评阅 */
  output: string;
}

export interface CompareCaseResult {
  caseId: string;
  label: string;
  why: string;
  runs: CompareRun[];
}

const TIERS: LLMTier[] = ["pro", "flash"];

/**
 * 覆写 `req.tier` 的 provider 壳 —— 其余原样透传。
 * 引擎照常拿到生产的那份 prompt,只有模型档位不同。
 *
 * ⚠️ `name` **必须原样保留**,不能拼成 `mock@pro` 之类:`completeStructured` 靠
 * `provider.name === "mock"` 判断「直接返 mockFallback,不调 LLM」(structured.ts:45),
 * 改了名字就会把这个短路绕过去,拿 mock 的通用文案去解析 JSON,四个用例全报
 * 「无法从模型输出中解析 JSON」。档位本来也不该体现在 name 上 —— 换个模型不等于换个 provider。
 */
export function atTier(provider: LLMProvider, tier: LLMTier): LLMProvider {
  return {
    name: provider.name,
    complete: (req) => provider.complete({ ...req, tier }),
  };
}

export function buildCompareCases(inputs: ModelCompareInputs): CompareCase[] {
  const product = inputs.productProfile ?? PRODUCT_FIXTURE;
  return [
    {
      id: "diagnose",
      label: "产品诊断(A 线)",
      why: "诊断是全链路的输入 —— 它把 readiness 判错,后面的策略 / 计划 / 内容全跟着歪",
      run: (p) => diagnoseProduct(p, product, inputs.pageText ?? PAGE_TEXT_FIXTURE),
    },
    {
      id: "strategy",
      label: "产品策略(A 线)",
      why: "策略一确认就管 30 天,且是计划 / 内容生成 / 复盘的输入",
      run: (p) => draftProductStrategy(p, product, DIAGNOSIS_FIXTURE),
    },
    {
      id: "tracks",
      label: "赛道推荐(B 线)",
      why: "选错赛道的代价是重开一个号,不是改一条内容",
      run: (p) => recommendTracks(p, inputs.personalProfile),
    },
    {
      id: "positioning",
      label: "账号定位(B 线)",
      why: "定位方案同样是 30 天纲领,且是 30 天计划的输入",
      run: (p) => draftPositioning(p, inputs.personalProfile, inputs.trackName, inputs.trackId),
    },
  ];
}

/** 跑全部用例 × 两个档位。任一用例失败不影响其余(失败会如实记进报告,不当成功) */
export async function runModelCompare(
  provider: LLMProvider,
  inputs: ModelCompareInputs,
): Promise<CompareCaseResult[]> {
  const results: CompareCaseResult[] = [];
  for (const c of buildCompareCases(inputs)) {
    const runs: CompareRun[] = [];
    for (const tier of TIERS) {
      const t0 = Date.now();
      try {
        const out = await c.run(atTier(provider, tier));
        const output = JSON.stringify(out, null, 2);
        runs.push({ tier, ok: true, ms: Date.now() - t0, chars: output.length, output });
      } catch (err) {
        runs.push({
          tier,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          ms: Date.now() - t0,
          chars: 0,
          output: "",
        });
      }
    }
    results.push({ caseId: c.id, label: c.label, why: c.why, runs });
  }
  return results;
}

/** 报告正文(markdown)。meta 由调用方给(时间 / provider),core 不碰时钟与环境 */
export function formatCompareReport(
  results: CompareCaseResult[],
  meta: { providerLabel: string; personalProfileName: string },
): string {
  const lines: string[] = [];

  lines.push(`# pro ↔ flash 对比报告`);
  lines.push("");
  lines.push(`- **Provider**: ${meta.providerLabel}${meta.providerLabel === "mock" ? "（无 DEEPSEEK_API_KEY：两个档位走同一 mockFallback，输出必然相同，只能验 harness 不退化）" : ""}`);
  lines.push(`- **B 线档案**: ${meta.personalProfileName}`);
  lines.push(`- **怎么读**: 没有自动质量分 —— 策略 / 定位这类开放产出没有标准答案，请人工评阅下面的原文。`);
  lines.push(`  \`ok=false\` 是硬伤（\`completeStructured\` 三次重试都没拿到合法 JSON），不是风格差异；耗时 / 字符数只是辅助。`);
  lines.push("");

  // 摘要表
  lines.push(`## 摘要`);
  lines.push("");
  lines.push(`| 用例 | pro | flash | pro 耗时 | flash 耗时 | pro 字符 | flash 字符 |`);
  lines.push(`| --- | --- | --- | --- | --- | --- | --- |`);
  for (const r of results) {
    const cell = (tier: LLMTier, pick: (run: CompareRun) => string) => {
      const run = r.runs.find((x) => x.tier === tier);
      return run ? pick(run) : "—";
    };
    lines.push(
      `| ${r.label} | ${cell("pro", (x) => (x.ok ? "ok" : "**失败**"))} | ${cell("flash", (x) => (x.ok ? "ok" : "**失败**"))} ` +
        `| ${cell("pro", (x) => `${x.ms}ms`)} | ${cell("flash", (x) => `${x.ms}ms`)} ` +
        `| ${cell("pro", (x) => String(x.chars))} | ${cell("flash", (x) => String(x.chars))} |`,
    );
  }
  lines.push("");

  // 每个用例的原文并排
  for (const r of results) {
    lines.push(`## ${r.label}`);
    lines.push("");
    lines.push(`> ${r.why}`);
    lines.push("");
    for (const run of r.runs) {
      lines.push(`### ${run.tier}${run.ok ? "" : "（失败）"}`);
      lines.push("");
      if (!run.ok) {
        lines.push(`失败：${run.error}`);
      } else {
        lines.push("```json");
        lines.push(run.output);
        lines.push("```");
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}
