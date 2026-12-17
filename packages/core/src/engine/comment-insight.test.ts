import { describe, expect, it } from "vitest";
import { buildCommentInsight, formatCommentInsight, formatCommentQuotes } from "./comment-insight";

/**
 * 评论洞察汇总(docs/28 P2)。
 *
 * 测试重点在两处「克制」是否守住:
 * - 没有评论要返 null(调用方据此完全不注入,保证无评论的档案生成策略不回归)
 * - 跨记录合并不猜同义话题(猜错会把两个小话题合成一个看着很大的话题)
 */

const c = (content: string, likes = 0, isHighIntent = false) => ({ content, likes, isHighIntent });

describe("buildCommentInsight", () => {
  it("没有评论 → null(调用方据此完全不注入)", () => {
    expect(buildCommentInsight({ comments: [], clusters: [] })).toBeNull();
  });

  it("只有空白评论 → 同样 null(空白不算评论)", () => {
    expect(buildCommentInsight({ comments: [c("   "), c("\n")], clusters: [] })).toBeNull();
  });

  it("话题按评论数降序,高意向数一并带出", () => {
    const r = buildCommentInsight({
      comments: [c("a")],
      clusters: [
        { topic: "怎么用", count: 3, highIntentCount: 0 },
        { topic: "问价格", count: 12, highIntentCount: 5 },
      ],
    });
    expect(r?.topics.map((t) => t.topic)).toEqual(["问价格", "怎么用"]);
    expect(r?.topics[0]).toEqual({ topic: "问价格", comments: 12, highIntent: 5 });
  });

  it("跨记录**同名**话题合并(不同内容下的聚类都叫「问价格」才算同一个)", () => {
    const r = buildCommentInsight({
      comments: [c("a")],
      clusters: [
        { topic: "问价格", count: 7, highIntentCount: 2 },
        { topic: "问价格", count: 5, highIntentCount: 3 },
      ],
    });
    expect(r?.topics).toHaveLength(1);
    expect(r?.topics[0]).toEqual({ topic: "问价格", comments: 12, highIntent: 5 });
  });

  it("**不猜同义话题** ——「问价格」与「多少钱」保持两个(合并猜错会放大误导)", () => {
    const r = buildCommentInsight({
      comments: [c("a")],
      clusters: [
        { topic: "问价格", count: 7, highIntentCount: 2 },
        { topic: "多少钱", count: 6, highIntentCount: 1 },
      ],
    });
    expect(r?.topics.map((t) => t.topic)).toEqual(["问价格", "多少钱"]);
  });

  it("空话题名跳过", () => {
    const r = buildCommentInsight({
      comments: [c("a")],
      clusters: [{ topic: "  ", count: 9, highIntentCount: 0 }],
    });
    expect(r?.topics).toEqual([]);
  });

  it("原话:高意向优先,其次按点赞数", () => {
    const r = buildCommentInsight({
      comments: [c("高赞但普通", 100), c("高意向", 0, true), c("低赞", 1)],
      clusters: [],
    });
    expect(r?.quotes[0]).toBe("高意向");
    expect(r?.quotes[1]).toBe("高赞但普通");
    expect(r?.quotes[2]).toBe("低赞");
  });

  it("原话去重(复制粘贴会带来重复)", () => {
    const r = buildCommentInsight({ comments: [c("重复"), c("重复"), c("独一份")], clusters: [] });
    expect(r?.quotes).toEqual(["重复", "独一份"]);
  });

  it("原话截断到 120 字", () => {
    const r = buildCommentInsight({ comments: [c("啊".repeat(500))], clusters: [] });
    expect(r?.quotes[0].length).toBe(120);
  });

  it("话题与原话都有上限,不无限塞进提示词", () => {
    const clusters = Array.from({ length: 12 }, (_, i) => ({
      topic: `话题${i}`,
      count: 12 - i,
      highIntentCount: 0,
    }));
    const comments = Array.from({ length: 20 }, (_, i) => c(`评论${i}`));
    const r = buildCommentInsight({ comments, clusters });
    expect(r?.topics.length).toBe(5);
    expect(r?.quotes.length).toBe(6);
  });

  it("计数如实:commentCount 是全部,quotesOmitted 是没摘录的那部分", () => {
    const comments = Array.from({ length: 10 }, (_, i) => c(`评论${i}`));
    const r = buildCommentInsight({ comments, clusters: [] });
    expect(r?.commentCount).toBe(10);
    expect(r?.quotes.length).toBe(6);
    expect(r?.quotesOmitted).toBe(4);
  });
});

describe("formatCommentInsight", () => {
  it("渲染出条数、话题、原话,并说明原话是摘录", () => {
    const insight = buildCommentInsight({
      comments: [c("这个多少钱"), c("怎么用啊")],
      clusters: [{ topic: "问价格", count: 12, highIntentCount: 5 }],
    });
    const text = formatCommentInsight(insight!);
    expect(text).toContain("2 条评论");
    expect(text).toContain("问价格:12 条");
    expect(text).toContain("其中 5 条像是有明确意向");
    // 「不是全部」这句是关键:不让模型以为摘录就是评论区的全貌
    expect(text).toContain("不是全部");
  });

  it("没有话题时不留一个空标题", () => {
    const insight = buildCommentInsight({ comments: [c("随便说说")], clusters: [] });
    const text = formatCommentInsight(insight!);
    expect(text).not.toContain("读者反复提到的话题");
    expect(text).toContain("读者原话摘录");
  });

  it("有未摘录的评论时如实写出来", () => {
    const comments = Array.from({ length: 10 }, (_, i) => c(`评论${i}`));
    const text = formatCommentInsight(buildCommentInsight({ comments, clusters: [] })!);
    expect(text).toContain("另有 4 条未摘录");
  });
});

describe("formatCommentQuotes(内容生成的措辞出口,docs/37 P3a)", () => {
  it("渲染原话与来源,并说明这是摘录", () => {
    const insight = buildCommentInsight({
      comments: [c("一打开就懵,不知道点哪儿", 8, true), c("每次都要手动导入,好烦")],
      clusters: [{ topic: "上手难", count: 9, highIntentCount: 3 }],
    });
    const text = formatCommentQuotes(insight!);
    expect(text).toContain("2 条评论");
    expect(text).toContain('"一打开就懵,不知道点哪儿"');
    // 「不是全部」与 formatCommentInsight 同一套口径 —— 两个出口不能讲两套话
    expect(text).toContain("不是全部");
  });

  it("**不带话题频次** —— 内容生成的选题已由计划定死,喂话题会诱导写到别的题上", () => {
    const insight = buildCommentInsight({
      comments: [c("这个多少钱")],
      clusters: [{ topic: "问价格", count: 12, highIntentCount: 5 }],
    });
    const text = formatCommentQuotes(insight!);
    expect(text).not.toContain("问价格");
    expect(text).not.toContain("读者反复提到的话题");
  });

  it("没有原话 → 空串(调用方据此整段省略,不退化成「有指令没原话」)", () => {
    const noQuotes = { commentCount: 3, topics: [], quotes: [], quotesOmitted: 3 };
    expect(formatCommentQuotes(noQuotes)).toBe("");
  });

  it("原话全是空白 → 同样空串(入参是类型不是保证,渲染层自己兜住)", () => {
    const blank = { commentCount: 1, topics: [], quotes: ["  ", "\n"], quotesOmitted: 0 };
    expect(formatCommentQuotes(blank)).toBe("");
  });

  it("有未摘录的评论时如实写出来", () => {
    const comments = Array.from({ length: 10 }, (_, i) => c(`评论${i}`));
    const text = formatCommentQuotes(buildCommentInsight({ comments, clusters: [] })!);
    expect(text).toContain("另有 4 条未摘录");
  });
});
