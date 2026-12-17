import { PRODUCT_DIAGNOSIS_FRAMEWORK } from "../prompts/frameworks";
import type { LLMProvider } from "../providers/types";
import {
  REVIEW_ACTION_ROUTES,
  type DiagnosisIssue,
  type ProductProfile,
  type ReviewAction,
  type ReviewActionRoute,
} from "../types";
import { MOCK_PRODUCT_DIAGNOSIS } from "./mocks";
import { completeStructured, stripMeta } from "./structured";

export interface ProductDiagnosisResult {
  readiness: "ready" | "risky" | "not_ready";
  summary: string;
  issues: DiagnosisIssue[];
}

const REVIEW_ACTION_ROUTE_SET: ReadonlySet<ReviewActionRoute> = new Set(REVIEW_ACTION_ROUTES);

/** 校验单条 suggestionAction(无则返 null,坏则 silent drop)。
 *  - route 必须在白名单里(防 LLM 编造假路由)
 *  - label 必须非空字符串(15 字内截断) */
function normalizeSuggestionAction(raw: unknown): ReviewAction | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as { label?: unknown; route?: unknown };
  const label = String(obj.label ?? "").trim().slice(0, 15);
  const route = String(obj.route ?? "").trim();
  if (!label) return null;
  if (!REVIEW_ACTION_ROUTE_SET.has(route as ReviewActionRoute)) return null;
  return { label, route: route as ReviewActionRoute };
}

/** A 线 · 产品推广就绪度诊断(pro 档) */
export async function diagnoseProduct(
  provider: LLMProvider,
  profile: ProductProfile,
  pageText?: string,
  signal?: AbortSignal,
): Promise<ProductDiagnosisResult> {
  const system = `你是资深的产品增长顾问,为独立开发者做推广前诊断。诚实优先,发现硬伤必须直说。

${PRODUCT_DIAGNOSIS_FRAMEWORK}

输出 JSON 结构:
{"readiness":"ready|risky|not_ready","summary":"总体判断,80 字内","issues":[{"area":"positioning|pricing|landing|onboarding|content|other","severity":"high|medium|low","detail":"问题描述","suggestion":"可执行的整改建议","suggestionAction?":{"label":"按钮文案(15字内)","route":"白名单 page id,见下"}}]}
issues 按严重程度排序,最多 6 条;没有问题的维度不要硬凑。

suggestionAction(可选):
- 当这条建议用户能在 app 内直接做到(改档案 / 改策略 / 补素材 / 改计划等)就填
- 当这条建议需要外部动作(招人、签合同、花钱投放、找合作方)就不填,走纯文本
- route 必须是下列 8 个之一(其他值会被静默丢弃):
  assets=素材库 / calendar=发布日历 / strategy=定位与规划 / workshop=内容生产
  queue=发布队列 / comments=评论与互动 / settings=设置 / accounts=媒体账号中心
- 同一 issue 最多 1 个 suggestionAction`;

  const user =
    `产品档案:\n${JSON.stringify(stripMeta(profile), null, 2)}` +
    (pageText ? `\n\n落地页文本摘录:\n${pageText}` : "\n\n(用户未提供可抓取的落地页,基于档案信息诊断,并在 summary 中注明。)");

  const raw = await completeStructured<ProductDiagnosisResult>({
    provider,
    tier: "pro",
    system,
    user,
    mockFallback: MOCK_PRODUCT_DIAGNOSIS,
    signal,
  });

  const readiness = ["ready", "risky", "not_ready"].includes(raw.readiness) ? raw.readiness : "risky";
  return {
    readiness,
    summary: String(raw.summary ?? "").slice(0, 300),
    issues: Array.isArray(raw.issues)
      ? raw.issues.slice(0, 6).map((d) => {
          const issue: DiagnosisIssue = {
            area: d.area,
            severity: d.severity,
            detail: String(d.detail ?? "").slice(0, 500),
            suggestion: String(d.suggestion ?? "").slice(0, 300),
          };
          // 校验 action:坏值 silent drop,issue 仍保留
          const action = normalizeSuggestionAction((d as { suggestionAction?: unknown }).suggestionAction);
          if (action) issue.suggestionAction = action;
          return issue;
        })
      : [],
  };
}
