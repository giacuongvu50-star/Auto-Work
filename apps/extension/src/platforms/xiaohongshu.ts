import { COLLECTION_KEYS, COLLECTION_VERSION, parseVisibleCount, xhsId, validateCollectionBatch, type CollectionBatch, type CollectionTask } from "../../../../packages/core/src/collection/accounts/collection";
import { visible } from "./dom";

/** 只读可见 DOM；作者身份与当前登录身份分别读取，不用作者冒充登录账号。 */
export function readXiaohongshu(doc: Document, location: string, task: CollectionTask): CollectionBatch {
  if (xhsId(location, "note") !== task.noteId) throw new Error("请打开目标小红书作品详情页");
  const roots = [...doc.querySelectorAll("#noteContainer, .note-container")].filter(visible);
  const root = roots[0];
  if (!root || roots.some((r) => r !== root && !root.contains(r))) throw new Error("作品页面结构无法确认，请刷新详情页");
  const userIds = [...doc.querySelectorAll<HTMLAnchorElement>('a[href*="/user/profile/"]')]
    .filter((a) => !root.contains(a) && visible(a) && /^(我|我的主页)$/.test(a.textContent?.trim() ?? ""))
    .map((a) => xhsId(a.href, "account")).filter((id): id is string => !!id);
  const loggedAccountId = [...new Set(userIds)].length === 1 ? userIds[0] : null;
  const authorIds = [...root.querySelectorAll<HTMLAnchorElement>('.author-container a[href*="/user/profile/"]')]
    .filter(visible).map((a) => xhsId(a.href, "account")).filter((id): id is string => !!id);
  const sourceAccountId = [...new Set(authorIds)].length === 1 ? authorIds[0] : null;
  if (!loggedAccountId) throw new Error("无法确认登录身份，请登录并确保侧栏“我”的主页入口可见");
  if (loggedAccountId !== task.expectedAccountId || sourceAccountId !== task.expectedAccountId) throw new Error("登录账号或作品作者与 Gravity 目标账号不一致");
  const selectors = {
    likes: ".interaction-container .like-wrapper .count, .interact-container .like-wrapper .count",
    favorites: ".interaction-container .collect-wrapper .count, .interact-container .collect-wrapper .count",
    comments: ".interaction-container .chat-wrapper .count, .interact-container .chat-wrapper .count, .interaction-container .comment-wrapper .count",
  };
  const metrics = Object.fromEntries(COLLECTION_KEYS.map((key) => {
    const matches = [...root.querySelectorAll(selectors[key])].filter(visible);
    const texts = [...new Set(matches.map((el) => el.textContent?.trim() ?? ""))];
    return [key, parseVisibleCount(texts.length === 1 ? texts[0] : null)];
  })) as CollectionBatch["metrics"];
  return validateCollectionBatch({ protocolVersion: COLLECTION_VERSION, taskId: task.taskId, batchId: "1", profileId: task.profileId, accountId: task.accountId, publishRecordId: task.publishRecordId, platform: "xiaohongshu", sourceAccountId, loggedAccountId, noteId: task.noteId, capturedAt: Date.now(), adapterVersion: "xhs-visible-2", scope: "lifetime", metrics });
}
