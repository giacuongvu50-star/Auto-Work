import { validateImageCard } from "../../prompts/imageCard";

/** 返回可以直接展示的页面校验原因；卡片文案与纯绘图描述分别校验。 */
export function imageInputIssue(input: { card?: unknown; prompt?: unknown }): string | null {
  if (input.card !== undefined) {
    try { validateImageCard(input.card); return null; }
    catch (error) { return error instanceof Error ? error.message : "请填写图片标题、核心观点和要点"; }
  }
  return typeof input.prompt === "string" && input.prompt.trim() ? null : "请填写画面描述";
}
