/**
 * 评论洞察 —— 把「评论区里读到的东西」整理成能喂给策略生成的一份摘要。
 *
 * 为什么需要它(docs/28 §3):评论是**按已发布内容(record)**存的,而策略是
 * **按档案**的,中间缺一层聚合。这一层就是本文件 —— 它不做判断,只把已有信号
 * 汇总:话题频次(来自各条内容下的 LLM 聚类)+ 读者原话(来自评论本身)。
 *
 * 两条刻意的克制:
 *
 * 1. **跨记录合并只按话题名做精确匹配**。聚类话题是每条内容各自让 LLM 起的名,
 *    「问价格」和「多少钱」在库里是两个话题 —— 这里不猜它们是一回事(猜错了
 *    比不合并更糟:会把两个小话题合成一个看着很大的话题,直接误导选题)。
 * 2. **原话是有选择的,不是全部**。按「高意向优先、其次高赞」取前几条,并且在
 *    给模型的文本里说明这是摘录 —— 不让模型以为这就是评论区的全貌。
 */

export interface CommentInsightComment {
  content: string;
  likes: number;
  isHighIntent: boolean;
}

export interface CommentInsightCluster {
  topic: string;
  count: number;
  highIntentCount: number;
}

export interface CommentInsightInput {
  comments: CommentInsightComment[];
  clusters: CommentInsightCluster[];
}

export interface CommentInsightTopic {
  topic: string;
  /** 该话题下的评论条数(聚类时算好的) */
  comments: number;
  /** 其中被标为高意向的条数 */
  highIntent: number;
}

export interface CommentInsight {
  /** 参与统计的评论条数 */
  commentCount: number;
  /** 话题频次,按评论数降序 */
  topics: CommentInsightTopic[];
  /** 读者原话摘录 */
  quotes: string[];
  /** 摘录之外还剩多少条没展示(诚实起见写出来) */
  quotesOmitted: number;
}

/** 话题最多带几个进提示词 —— 多了会稀释,且挤占 prompt 预算 */
const MAX_TOPICS = 5;
/** 原话最多带几条 */
const MAX_QUOTES = 6;
/** 单条原话截断长度 */
const MAX_QUOTE_LEN = 120;

/**
 * 从评论 + 聚类汇总出一份洞察。**没有评论时返回 null** —— 调用方据此完全不注入,
 * 保证「没有评论」的档案生成策略时与从前一字不差(不引入回归)。
 */
export function buildCommentInsight(input: CommentInsightInput): CommentInsight | null {
  const comments = input.comments.filter((c) => c.content.trim());
  if (comments.length === 0) return null;

  // 话题:按名字合并(同名才算同一个),累计评论数与高意向数
  const byTopic = new Map<string, CommentInsightTopic>();
  for (const c of input.clusters) {
    const topic = c.topic?.trim();
    if (!topic) continue;
    const prev = byTopic.get(topic);
    if (prev) {
      prev.comments += c.count;
      prev.highIntent += c.highIntentCount;
    } else {
      byTopic.set(topic, { topic, comments: c.count, highIntent: c.highIntentCount });
    }
  }
  const topics = [...byTopic.values()]
    .sort((a, b) => b.comments - a.comments || b.highIntent - a.highIntent)
    .slice(0, MAX_TOPICS);

  // 原话:高意向优先,其次按点赞数。同一句话只留一条(复制粘贴会重复)
  const ranked = [...comments].sort(
    (a, b) => Number(b.isHighIntent) - Number(a.isHighIntent) || b.likes - a.likes,
  );
  const seen = new Set<string>();
  const quotes: string[] = [];
  for (const c of ranked) {
    const text = c.content.trim().slice(0, MAX_QUOTE_LEN);
    if (seen.has(text)) continue;
    seen.add(text);
    quotes.push(text);
    if (quotes.length >= MAX_QUOTES) break;
  }

  return {
    commentCount: comments.length,
    topics,
    quotes,
    quotesOmitted: Math.max(0, comments.length - quotes.length),
  };
}

/**
 * 把洞察渲染成提示词里的一段文本。**只陈述数据,不下判断** —— 「该优先回应哪个」
 * 这类指令属于方法论,放在 prompts/frameworks.ts 里,不混进数据渲染。
 */
export function formatCommentInsight(insight: CommentInsight): string {
  const lines: string[] = [`读者评论摘要(该档案已发布内容下的 ${insight.commentCount} 条评论):`];

  if (insight.topics.length > 0) {
    lines.push("读者反复提到的话题(按评论数降序,话题名由各条内容下的聚类分别命名,同名才合并):");
    for (const t of insight.topics) {
      const hi = t.highIntent > 0 ? `,其中 ${t.highIntent} 条像是有明确意向` : "";
      lines.push(`- ${t.topic}:${t.comments} 条${hi}`);
    }
  }

  if (insight.quotes.length > 0) {
    lines.push(`读者原话摘录(按意向与点赞挑选的前 ${insight.quotes.length} 条,不是全部):`);
    for (const q of insight.quotes) lines.push(`- "${q}"`);
    if (insight.quotesOmitted > 0) {
      lines.push(`(另有 ${insight.quotesOmitted} 条未摘录)`);
    }
  }

  return lines.join("\n");
}

/**
 * 只渲染「读者原话」那一段 —— 内容生成的措辞出口(docs/37 P3a)专用。
 *
 * 为什么不复用 formatCommentInsight:那条是给**选题**用的(要话题频次);而内容生成的
 * 选题已经由计划定死,把话题频次一起喂进去会诱导模型写到别的题上 —— 这里只要措辞。
 * 与 formatCommentInsight 一样**只陈述数据,不下判断**(「该怎么用」在
 * prompts/frameworks.ts 的 CONTENT_QUOTES_WORDING_FRAMEWORK 里)。
 *
 * 没有可用原话时返回空串,调用方据此整段省略:这样「有洞察但没原话」的退化态与
 * 「没有评论」完全一致,不会拼出「让模型用原话」却没有原话的提示词。
 *
 * 留给日后想做「按选题筛原话」的人:quotes 与 topics 是**两个互不关联的列表**,
 * 原话没有归属话题 —— 要筛选得先改洞察的数据形状,不是加一条规则的事,另开设计。
 */
export function formatCommentQuotes(insight: CommentInsight): string {
  const quotes = insight.quotes.map((q) => q.trim()).filter(Boolean);
  if (quotes.length === 0) return "";

  const lines: string[] = [
    `读者原话摘录(来自该档案已发布内容下的 ${insight.commentCount} 条评论,按意向与点赞挑选的前 ${quotes.length} 条,不是全部):`,
  ];
  for (const q of quotes) lines.push(`- "${q}"`);
  if (insight.quotesOmitted > 0) {
    lines.push(`(另有 ${insight.quotesOmitted} 条未摘录)`);
  }

  return lines.join("\n");
}
