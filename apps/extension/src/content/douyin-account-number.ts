/** 两个抖音官方页面显示的公开抖音号，用于核对主站本人主页与创作者首页属于同一账号。 */
export function visibleDouyinAccountNumber(doc: Document): string | null {
  const matches = [...(doc.body?.innerText ?? doc.body?.textContent ?? "").matchAll(/抖音号\s*[：:]\s*([A-Za-z0-9_.-]{5,30})/g)].map(match => match[1]!);
  const unique = [...new Set(matches)];
  return unique.length === 1 ? unique[0]! : null;
}
