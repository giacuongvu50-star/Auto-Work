import { MATERIAL_SLOT_RE } from "../creative/materials/material-slots";

/** 兜住模型偶尔忽略渠道规则时输出的素材占位。图片说明属于配图建议，不属于笔记正文。 */
export function cleanXhsBody(body: string): string {
  return body
    .replace(/^\s*(?:正文\s*[+＋]\s*素材|素材清单|配图位置)\s*[:：]?\s*$/gm, "")
    .replace(MATERIAL_SLOT_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
