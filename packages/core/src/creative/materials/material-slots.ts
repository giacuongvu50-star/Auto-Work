/** 正文中待替换为图片的素材位置。旧文案的全角冒号与无说明写法也可识别。 */
export const MATERIAL_SLOT_RE = /\[素材(?:[:：]([^\]\r\n]*))?\]/g;

export function materialSlots(body: string): { label: string; start: number; end: number }[] {
  return [...body.matchAll(MATERIAL_SLOT_RE)].map(match => ({
    label: match[1]?.trim() || "图片",
    start: match.index,
    end: match.index + match[0].length,
  }));
}

export function textWithoutMaterialSlots(body: string): string {
  return body.replace(MATERIAL_SLOT_RE, "");
}

/**
 * 去掉素材标记并收拾残留空白 —— 用于把「带素材位置的旧稿」改成纯文字长文。
 *
 * 只删标记会留下「中间 」这种行尾空格和连续空行；稿件看起来像被抠过，
 * 发布预览也会把这些空洞原样带出去。
 */
export function bodyWithoutMaterialSlots(body: string): string {
  return textWithoutMaterialSlots(body)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
