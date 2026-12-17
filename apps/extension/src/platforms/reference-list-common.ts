import { parseVisibleCount, xhsId } from "../../../../packages/core/src/collection/accounts/collection";
import type { ReferenceListItem, ReferenceListPlatform } from "../../../../packages/core/src/media/reference/reference-list";

/** 页面读取的一次快照；滚动后由 reference-list.ts 合并。 */
export interface ReferencePageSnapshot {
  items: ReferenceListItem[];
  loggedAccountId: string | null;
  empty: boolean;
  loginRequired: boolean;
  verificationRequired: boolean;
  sourcePage: string;
  adapterVersion: string;
}

/** 读不到、登录/验证、账号不一致都要保留页面让用户处理；页面结构问题不保留。 */
export class ReferencePageError extends Error {
  constructor(message: string, public readonly keepOpen = false) {
    super(message);
  }
}

export function pageText(document: Document): string {
  return document.body?.innerText ?? document.body?.textContent ?? "";
}

export function elementText(element: Element | null): string {
  return (element?.textContent ?? "").replace(/\s+/g, " ").trim();
}

export function visible(element: Element): boolean {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (node.hasAttribute("hidden") || node.getAttribute("aria-hidden") === "true") return false;
    const style = node.ownerDocument.defaultView?.getComputedStyle(node);
    if (style && (style.display === "none" || style.visibility === "hidden")) return false;
  }
  return true;
}

export function safeImageUrl(raw: string | null | undefined): string | undefined {
  if (!raw || raw.startsWith("data:") || raw.startsWith("blob:")) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** 从卡片里取出第一个可识别的数字（点赞/收藏），页面没展示就不填。 */
export function countFromText(text: string): number | undefined {
  for (const line of text.split(/\r?\n|·/)) {
    const value = parseVisibleCount(line.trim()).value;
    if (value !== null) return value;
  }
  return undefined;
}

export function xhsLoginAccountId(document: Document): string | null {
  const ids = [...new Set([...document.querySelectorAll<HTMLAnchorElement>('a[href*="/user/profile/"]')]
    .filter(anchor => visible(anchor) && /^(我|我的主页)$/.test(anchor.textContent?.trim() ?? ""))
    .map(anchor => xhsId(anchor.href, "account"))
    .filter((id): id is string => Boolean(id)))];
  return ids.length === 1 ? ids[0] : null;
}

export function detectPageAccess(document: Document): Pick<ReferencePageSnapshot, "loginRequired" | "verificationRequired"> {
  const text = pageText(document);
  let pathname = "";
  try { pathname = new URL(document.URL).pathname; } catch {}
  return {
    verificationRequired: /安全验证|拖动滑块|验证码|访问异常|请求过于频繁/.test(text),
    loginRequired: /\/(?:login|signin)(?:\/|$)/.test(pathname) || /扫码登录|请先登录|登录后查看|登录后体验/.test(text),
  };
}

export function scrollPage(document: Document, platform: ReferenceListPlatform): void {
  const selectors = platform === "douyin"
    ? ['[data-e2e="user-favorite-list"] [data-e2e="scroll-list"]', '[data-e2e="user-favorite-list"]']
    : [".feeds-container", "#userPageContainer"];
  for (const selector of selectors) {
    let node: Element | null = document.querySelector(selector);
    while (node) {
      if (node.scrollHeight > node.clientHeight + 40) {
        node.scrollTop = node.scrollHeight;
        break;
      }
      node = node.parentElement;
    }
  }
  const documentScroller = document.scrollingElement;
  if (documentScroller) documentScroller.scrollTop = documentScroller.scrollHeight;
}
