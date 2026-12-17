// 引力场 Gravity · 评论洞察 → 策略生成的输入(docs/28 §3 的「出口」)
//
// 这一层只做「把库里的评论与聚类取出来,交给 core 汇总」,不做判断 ——
// 汇总规则(怎么排序、怎么截断、同名话题才合并)全在 core 的
// engine/comment-insight.ts 里,那是纯函数、有单测。

import { buildCommentInsight, type CommentInsight } from "@gravity/core";
import { listCommentsForActiveProfile, listCommentClustersForActiveProfile } from "../../repo";

/**
 * 汇总当前档案的评论区洞察。
 *
 * **没有评论时返回 null** —— 调用方据此完全不注入,保证「没读过评论的档案」
 * 生成策略时与从前一字不差。
 */
export async function buildActiveProfileCommentInsight(): Promise<CommentInsight | null> {
  const [comments, clusters] = await Promise.all([
    listCommentsForActiveProfile(),
    listCommentClustersForActiveProfile(),
  ]);
  return buildCommentInsight({
    comments: comments.map((c) => ({
      content: c.content,
      likes: c.likes,
      isHighIntent: c.isHighIntent,
    })),
    clusters: clusters.map((c) => ({
      topic: c.topic,
      count: c.count,
      highIntentCount: c.highIntentCount,
    })),
  });
}
