import { douyinId, parseVisibleCount } from "../../../../packages/core/src/collection/accounts/collection";
import type { ReferenceListItem } from "../../../../packages/core/src/media/reference/reference-list";
import { currentDouyinId } from "../content/douyin-identity";
import {
  detectPageAccess, pageText, safeImageUrl, visible, type ReferencePageSnapshot,
} from "./reference-list-common";

/**
 * 抖音「我的收藏」页读取。
 *
 * 2026-11-10 实机确认：
 * - 页面是 `https://www.douyin.com/user/self?showTab=favorite_collection`；
 * - 收藏为空时 `[data-e2e="user-favorite-tab"]` 内显示「暂无收藏的视频」；
 * - 非空卡片沿用「喜欢」列表的 `ul[data-e2e="scroll-list"] li a[href*="/video/"]`
 *   结构；图文作品是 `/note/<id>`。
 *
 * 只读当前页可见卡片；不在插件里调用抖音私有接口。
 */
export function readDouyinReferenceItems(document: Document): ReferencePageSnapshot {
  const access = detectPageAccess(document);
  const loggedAccountId = currentDouyinId();
  const body = pageText(document);
  const empty = /暂无收藏|还没有收藏|快去收藏/.test(body);
  const base = {
    loggedAccountId,
    empty,
    loginRequired: access.loginRequired,
    verificationRequired: access.verificationRequired,
    sourcePage: document.URL,
    adapterVersion: "douyin-reference-1",
  };
  if (access.loginRequired || access.verificationRequired) return { ...base, items: [] };

  const scope = document.querySelector<HTMLElement>('[data-e2e="user-favorite-tab"] [data-e2e="user-favorite-list"], [data-e2e="user-favorite-list"]');
  if (!scope) return { ...base, items: [] };

  const items: ReferenceListItem[] = [];
  const seen = new Set<string>();
  for (const anchor of [...scope.querySelectorAll<HTMLAnchorElement>('a[href*="/video/"], a[href*="/note/"]')].filter(visible)) {
    const noteId = douyinId(anchor.href, "video");
    if (!noteId || seen.has(noteId)) continue;
    const root = anchor.closest<HTMLElement>("li, article, [data-e2e*='item']") ?? anchor.parentElement ?? anchor;
    const image = root.querySelector<HTMLImageElement>("img");
    const lines = (root.innerText ?? root.textContent ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const countLine = lines.find(line => parseVisibleCount(line).value !== null);
    const title = lines.filter(line => line !== countLine).join(" ").trim().slice(0, 200)
      || image?.alt?.trim().slice(0, 200)
      || "未命名收藏";
    const likes = countLine ? parseVisibleCount(countLine).value ?? undefined : undefined;
    const kind = new URL(anchor.href).pathname.startsWith("/note/") ? "image" : "video";
    seen.add(noteId);
    const thumbnailUrl = safeImageUrl(image?.currentSrc || image?.src);
    items.push({
      platformNoteId: noteId,
      platformUrl: anchor.href,
      title,
      kind,
      ...(thumbnailUrl ? { thumbnailUrl } : {}),
      ...(likes !== undefined ? { likes } : {}),
      collectedAt: Date.now(),
    });
  }
  return { ...base, items };
}
