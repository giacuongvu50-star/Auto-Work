import { douyinId } from "../../../../packages/core/src/collection/accounts/collection";

/** 创作者后台卡片没有链接时，从同一账号的公开主页读取唯一匹配的作品链接。 */
export function douyinPublicWorkUrl(doc: Document, title: string, body: string): string | null {
  if (!title.trim() || !body.trim()) return null;
  const compact = (value: string) => value.replace(/[\s\u200b-\u200d\ufeff]+/g, "");
  const expected = compact(`${title}${body}`);
  const urls = new Set<string>();
  for (const anchor of doc.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const id = douyinId(anchor.href, "video");
    if (!id || !compact(anchor.textContent ?? "").includes(expected)) continue;
    const pathname = new URL(anchor.href).pathname;
    const kind = pathname.startsWith("/note/") ? "note" : "video";
    urls.add(`https://www.douyin.com/${kind}/${id}`);
  }
  return urls.size === 1 ? [...urls][0]! : null;
}
