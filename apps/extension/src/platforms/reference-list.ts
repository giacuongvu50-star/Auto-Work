import {
  validateReferenceListTask,
  type ReferenceListItem,
  type ReferenceListTask,
} from "../../../../packages/core/src/media/reference/reference-list";
import { readDouyinReferenceItems } from "./douyin-reference";
import { readXiaohongshuReferenceItems } from "./xiaohongshu-reference";
import { ReferencePageError, scrollPage, type ReferencePageSnapshot } from "./reference-list-common";

export interface ReferencePageResult {
  items: ReferenceListItem[];
  loggedAccountId: string | null;
  sourcePage: string;
  adapterVersion: string;
  capturedAt: number;
  loginState: "logged-in" | "unknown";
  empty: boolean;
}

function readSnapshot(document: Document, task: ReferenceListTask): ReferencePageSnapshot {
  return task.platform === "xiaohongshu"
    ? readXiaohongshuReferenceItems(document, task)
    : readDouyinReferenceItems(document);
}

function checkAccess(snapshot: ReferencePageSnapshot, task: ReferenceListTask): void {
  if (snapshot.loginRequired) throw new ReferencePageError("需要登录平台账号，请在打开的收藏页完成登录后重试", true);
  if (snapshot.verificationRequired) throw new ReferencePageError("平台需要安全验证，请在打开的收藏页完成后重试", true);
  if (snapshot.loggedAccountId && snapshot.loggedAccountId !== task.expectedAccountId) {
    throw new ReferencePageError("插件浏览器登录的账号与 Gravity 所选账号不一致", true);
  }
  // 小红书必须从页面确认登录身份；抖音允许背景层再用本人主页接口补一次。
  if (task.platform === "xiaohongshu" && !snapshot.loggedAccountId) {
    throw new ReferencePageError("无法确认小红书登录身份，请确认已登录账号且侧栏“我”可见", true);
  }
}

/**
 * 读取当前收藏页，必要时滚动加载。
 *
 * 只把页面真实出现的卡片带回去；空收藏是合法结果，页面结构读不到则报错，
 * 不返回空列表冒充成功。
 */
export async function readReferencePage(document: Document, input: ReferenceListTask): Promise<ReferencePageResult> {
  const task = validateReferenceListTask(input);
  const limit = task.limit ?? 20;
  const items = new Map<string, ReferenceListItem>();
  let snapshot = readSnapshot(document, task);
  let stable = 0;

  for (let round = 0; round < 8; round++) {
    checkAccess(snapshot, task);
    for (const item of snapshot.items) if (!items.has(item.platformNoteId)) items.set(item.platformNoteId, item);
    if (items.size >= limit || snapshot.empty) break;
    const before = items.size;
    scrollPage(document, task.platform);
    await new Promise(resolve => setTimeout(resolve, 650));
    snapshot = readSnapshot(document, task);
    checkAccess(snapshot, task);
    for (const item of snapshot.items) if (!items.has(item.platformNoteId)) items.set(item.platformNoteId, item);
    if (items.size >= limit) break;
    if (items.size === before) {
      stable++;
      if (stable >= 2) break;
    } else {
      stable = 0;
    }
  }

  const resultItems = [...items.values()].slice(0, limit);
  if (!resultItems.length && !snapshot.empty) {
    throw new ReferencePageError("收藏页没有读到可核验的作品，可能页面结构已变化，请刷新后重试");
  }
  return {
    items: resultItems,
    loggedAccountId: snapshot.loggedAccountId,
    sourcePage: snapshot.sourcePage,
    adapterVersion: snapshot.adapterVersion,
    capturedAt: Date.now(),
    loginState: snapshot.loggedAccountId ? "logged-in" : "unknown",
    empty: !resultItems.length && snapshot.empty,
  };
}
