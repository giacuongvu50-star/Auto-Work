import { xhsId } from "../../../../packages/core/src/collection/accounts/collection";
import type { ReferenceListItem, ReferenceListTask } from "../../../../packages/core/src/media/reference/reference-list";
import {
  countFromText, detectPageAccess, elementText, pageText, safeImageUrl, visible, xhsLoginAccountId,
  type ReferencePageSnapshot,
} from "./reference-list-common";

/**
 * 小红书「我的收藏」页读取。
 *
 * 2026-11-10 实机确认：
 * - 页面是 `https://www.xiaohongshu.com/user/profile/<id>?tab=fav&subTab=note`；
 * - 收藏为空时页面显示「你还没有收藏任何内容哦」；
 * - 侧栏「我」链接指向本人主页，可作为登录账号核对；
 * - 收藏卡片沿用主页/搜索页的 `.note-item` 与 `/explore/<24hex>` 链接。
 *
 * 只读可见 DOM；不调用平台私有接口，不绕过登录或验证码。
 */
export function readXiaohongshuReferenceItems(document: Document, task: ReferenceListTask): ReferencePageSnapshot {
  const access = detectPageAccess(document);
  const loggedAccountId = xhsLoginAccountId(document);
  const body = pageText(document);
  const empty = /你还没有收藏任何内容哦|暂无收藏|还没有收藏/.test(body);
  const base = {
    loggedAccountId,
    empty,
    loginRequired: access.loginRequired,
    verificationRequired: access.verificationRequired,
    sourcePage: document.URL,
    adapterVersion: "xhs-reference-1",
  };
  if (access.loginRequired || access.verificationRequired) return { ...base, items: [] };

  const main = document.querySelector<HTMLElement>(".feeds-container, #userPageContainer, main") ?? document.body;
  const roots = [...main.querySelectorAll<HTMLElement>(".note-item, section.note-item, li.note-item")].filter(visible);
  const anchors: HTMLAnchorElement[] = [];
  if (roots.length) {
    for (const root of roots) {
      anchors.push(...[...root.querySelectorAll<HTMLAnchorElement>('a[href*="/explore/"], a[href*="/discovery/item/"]')].filter(visible));
    }
  } else {
    anchors.push(...[...main.querySelectorAll<HTMLAnchorElement>('a[href*="/explore/"], a[href*="/discovery/item/"]')].filter(visible));
  }

  const items: ReferenceListItem[] = [];
  const seen = new Set<string>();
  for (const anchor of anchors) {
    const noteId = xhsId(anchor.href, "note");
    if (!noteId || seen.has(noteId)) continue;
    const root = anchor.closest<HTMLElement>(".note-item, section.note-item, li.note-item, article, li") ?? anchor.parentElement ?? anchor;
    const image = root.querySelector<HTMLImageElement>("img");
    const lines = (root.innerText ?? root.textContent ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      .filter(line => !/^\d+(?:\.\d+)?[万wW]?$/.test(line) && !/^(置顶|视频|图文|广告|赞助)$/.test(line));
    const title = (image?.alt || elementText(root.querySelector(".title, .note-title")) || lines[0] || "").trim().slice(0, 200);
    if (!title) continue;
    const authorLink = [...root.querySelectorAll<HTMLAnchorElement>('a[href*="/user/profile/"]')]
      .find(link => !/^(我|我的主页)$/.test(link.textContent?.trim() ?? ""));
    const authorId = authorLink ? xhsId(authorLink.href, "account") ?? undefined : undefined;
    const authorName = authorLink ? elementText(authorLink).slice(0, 100) || undefined : undefined;
    const likes = countFromText(root.innerText ?? root.textContent ?? "");
    const kind = root.querySelector("video, [class*='play'], svg[class*='play']") ? "video" : "image";
    seen.add(noteId);
    items.push({
      platformNoteId: noteId,
      platformUrl: anchor.href,
      title,
      kind,
      ...(authorId ? { authorId } : {}),
      ...(authorName ? { authorName } : {}),
      ...(safeImageUrl(image?.currentSrc || image?.src) ? { thumbnailUrl: safeImageUrl(image?.currentSrc || image?.src) } : {}),
      ...(likes !== undefined ? { likes } : {}),
      collectedAt: Date.now(),
    });
  }
  return { ...base, items };
}
