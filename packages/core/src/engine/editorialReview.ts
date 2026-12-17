import type { LLMProvider } from "../providers/types";
import type { ContentVariant } from "../types";
import { editorialReviewPrompt } from "../prompts/editorialReview";
import { cleanXhsBody } from "../prompts/xhs-body";
import { completeStructured } from "./structured";

interface Review {
  id: string;
  title: string;
  body: string;
  changes: string[];
  remainingIssues: string[];
}

function stringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 10
    && value.every(item => typeof item === "string" && !!item.trim() && item.length <= 500);
}

/** 独立审校失败时不返回未经审校的候选稿；调用方保留已保存版本。 */
export async function reviewXhsVariants(
  provider: LLMProvider,
  variants: ContentVariant[],
  source: string,
  signal?: AbortSignal,
): Promise<ContentVariant[]> {
  if (signal?.aborted) throw new Error("文案审校已取消");
  if (provider.name === "mock") return variants.map(v => ({
    ...v, notes: [v.notes, "(Mock)未实际执行文案审校"].filter(Boolean).join("\n"),
  }));
  let result: { reviews: Review[] };
  try {
    result = await completeStructured<{ reviews: Review[] }>({
      provider, tier: "flash", reasoningEffort: "low", system: editorialReviewPrompt,
      user: JSON.stringify({ source, drafts: variants.map(({ id, title, body, mediaKind }) => ({ id, title, body, mediaKind })) }),
      signal, maxTokens: 8192, mockFallback: { reviews: [] },
      validate: value => !!value && Array.isArray(value.reviews) && value.reviews.length === variants.length
        && value.reviews.every((r, i) => !!r && r.id === variants[i]!.id
          && typeof r.title === "string" && !!r.title.trim() && [...r.title].length <= 20
          && typeof r.body === "string" && !!cleanXhsBody(r.body).trim() && [...r.body].length <= 1000
          && stringList(r.changes) && stringList(r.remainingIssues)),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(`文案审校未完成，请重试：${error instanceof Error ? error.message : String(error)}`);
  }
  if (signal?.aborted) throw new Error("文案审校已取消");
  const issues = result.reviews.flatMap(r => r.remainingIssues);
  if (issues.length) throw new Error(`文案仍需补充资料或调整修改范围：${issues.join("；")}`);
  return variants.map((variant, i) => {
    const review = result.reviews[i]!;
    return {
      ...variant, title: review.title.trim(), body: cleanXhsBody(review.body),
      notes: [variant.notes, `文案审校：${review.changes.length ? review.changes.join("；") : "未发现需要修改的表达"}`].filter(Boolean).join("\n"),
    };
  });
}
