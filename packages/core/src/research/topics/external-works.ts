import { bilibiliId, douyinId, xhsId, zhihuId } from "../../collection/accounts/collection";
import type { Channel } from "../../types";

export interface NormalizedExternalWork {
  /** 同账号内去重键；知乎加内容类型，防止回答、文章、想法的数字 ID 碰撞。 */
  noteId: string;
  url: string;
  authorId: string | null;
}

export function normalizeExternalWork(channel: Channel, input: string): NormalizedExternalWork | null {
  if (channel === "xiaohongshu") {
    const id = xhsId(input, "note");
    if (!id) return null;
    const link = new URL(input);
    // 个人主页卡片可能带 xsec_token；保留原链接参数，后续打开详情页时仍可使用。
    return { noteId: id, url: `https://www.xiaohongshu.com${link.pathname}${link.search}`, authorId: null };
  }
  if (channel === "bilibili") {
    const id = bilibiliId(input, "video");
    return id ? { noteId: id, url: `https://www.bilibili.com/video/${id}`, authorId: null } : null;
  }
  if (channel === "douyin") {
    const id = douyinId(input, "video");
    return id ? { noteId: id, url: `https://www.douyin.com/video/${id}`, authorId: douyinId(input, "account") } : null;
  }
  const answer = zhihuId(input, "answer");
  if (answer) {
    const question = new URL(input).pathname.match(/^\/question\/(\d{1,20})\/answer\//)?.[1];
    return question ? { noteId: `answer:${answer}`, url: `https://www.zhihu.com/question/${question}/answer/${answer}`, authorId: null } : null;
  }
  const article = zhihuId(input, "article");
  if (article) return { noteId: `article:${article}`, url: `https://zhuanlan.zhihu.com/p/${article}`, authorId: null };
  const pin = zhihuId(input, "pin");
  return pin ? { noteId: `pin:${pin}`, url: `https://www.zhihu.com/pin/${pin}`, authorId: null } : null;
}
