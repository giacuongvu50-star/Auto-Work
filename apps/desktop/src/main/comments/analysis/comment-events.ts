// 引力场 Gravity · 评论跟进事件协议(评审 §3 段 PR-C)
//
// 与 publish:event / chat:event 平级,只走 comment:followup 单通道 union 类型;
// 渲染层通过 window.gravity.comments.onFollowup(handler) 拿到 typed payload。
//
// 两条触发时机:
// - scan-complete:每次 scheduler tick 扫完都发(无论 llmConsent 是否开启),
//   让 banner 立刻看到「高意向未回复」计数。
// - draft-ready:scheduler 调 draftReply 写入 comment_followups 表成功后发,让 banner
//   可以实时提示「草稿已生成,点击查看」。

import { emitToRenderer } from "../../events";

/**
 * 单条 recordId 上的「高意向 + 未回复」聚合(供 banner 渲染顶部摘要用)。
 * - count:该 record 下有多少条满足条件
 * - sampleCommentIds:前 5 条评论 id(供 banner 「去看」跳转后定位)
 * - oldestAt:最早的 publishedAt,提示用户「这条已经 N 天了」
 */
export interface FollowupItem {
  recordId: string;
  count: number;
  sampleCommentIds: string[];
  oldestAt: number;
}

/**
 * 评论跟进事件 union:
 * - scan-complete    scheduler 完成一轮扫描(无论是否调 LLM 都发)
 * - draft-ready      scheduler 写入一条草稿(comment_followups 新行)后发
 */
export type CommentFollowupEvent =
  | {
      type: "scan-complete";
      items: FollowupItem[];
      totalPending: number;
    }
  | {
      type: "draft-ready";
      followupId: string;
      commentId: string;
      recordId: string;
      draft: string;
      disclaimer: string;
    };

/** 主进程 → 渲染层推送(单订阅者拿 typed payload) */
export function emitCommentFollowup(event: CommentFollowupEvent): void {
  emitToRenderer("comment:followup", event);
}