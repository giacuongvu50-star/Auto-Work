// 引力场 Gravity · 评论引擎 prompt 变体(评审 §3 A/B 调优)
//
// 位置说明:原在 engine/eval/ 下,但 CLAUDE.md 硬性约束是「模型与提示词逻辑只允许
// 出现在 core/providers 与 core/prompts」—— 这整个文件都是 prompt 工厂,搬到
// prompts/ 下。eval harness 仍在 engine/eval/,它只消费不定义(评审 #184)。
//
// 评审 §3 段:comments.ts 的 prompt 在演进,需要一个 A/B 框架比较不同 prompt 的实际产出质量。
// 这里定义 4 个变体的 prompt 工厂,eval harness 在同一份语料上跑所有变体并打分(评分指标见
// ./comments-eval.ts)。生产环境始终用 default(等同 v2 = channelHint + 中文模式),其他变体
// 只在 eval 跑 + 评出最优候选时存在。

import type { ClusterCommentsInput, DraftReplyInput } from "../engine/comments";

export interface PromptVariant {
  readonly name: string;
  readonly description: string;
  /** 拼 system + user。eval harness 用同份 LLM provider 跑这两段 */
  buildClusterPrompt(input: ClusterCommentsInput): { system: string; user: string };
  buildDraftPrompt(input: DraftReplyInput): { system: string; user: string };
}

// ---- v1:baseline —— §3 调优前(原始最小 prompt,作为对照)----
export const v1Baseline: PromptVariant = {
  name: "v1_baseline",
  description: "§3 调优前的最小 prompt,无 channelHint、无拒答场景",
  buildClusterPrompt: (input) => ({
    system: `你是社交媒体评论分析助手。把 ${input.channel} 平台一批评论按话题聚类 2~5 组,统计情绪分布,列出高意向评论 id(咨询购买/询问功能)。严格 JSON,无 markdown 包裹。`,
    user: JSON.stringify(input.comments.map((c) => ({
      id: c.id,
      text: c.content.slice(0, 500),
      likes: c.likes,
    }))),
  }),
  buildDraftPrompt: (input) => ({
    system: "你是客服,给读者评论生成 60~120 字友好回复,不要极限词。输出 JSON。",
    user: `评论:${input.comment.content}`,
  }),
};

// ---- v2:channelHint + 中文高意向模式(当前生产)----
const CHANNEL_HINT: Record<ClusterCommentsInput["channel"], string> = {
  xiaohongshu: "小红书特有「求带/求链接/求购买」",
  zhihu: "知乎特有「理性咨询 / 选哪个」",
  bilibili: "B站特有「教程求 / 开源地址」",
  douyin: "抖音特有「商品橱窗 / 团购」",
};

export const v2ChannelHint: PromptVariant = {
  name: "v2_channel_hint",
  description: "当前生产 prompt:加 channelHint + 中文高意向模式 + 容错 + 拒答场景",
  buildClusterPrompt: (input) => ({
    system: `你是 ${input.channel} 平台评论分析专家。

任务:
1. 按话题聚类(2~5 组,主题简短)
2. 给每组统计情绪(positive/neutral/negative 计数)
3. 识别高意向评论:${CHANNEL_HINT[input.channel] || "咨询购买/功能/合作"}
4. 拒答场景(谩骂/涉政/涉黄/涉暴)→ sentiment=negative 但**不**算高意向

容错:全 emoji/全空白 → 1 个"无明确话题"cluster + 空 highIntentIds。

严格 JSON,无 markdown。`,
    user: JSON.stringify(input.comments.map((c) => ({
      id: c.id,
      text: c.content.slice(0, 500),
      likes: c.likes,
    }))),
  }),
  buildDraftPrompt: (input) => ({
    system: `你是 ${input.channel} 平台客服。
风格:友好、不卑不亢、不堆极限词、不诱导加微信。
高意向:给具体行动(邮箱/私信/链接),不只说"感谢关注"。
拒答场景(谩骂/涉政):仍输出中性草稿,disclaimer 加"建议人工复核"。
短评论(<10 字)或全 emoji:仍输出 1 句中性回复。
严格 JSON。`,
    user: `评论:${input.comment.content.slice(0, 500)}`,
  }),
};

// ---- v3:strict JSON + 显式 ID 校验 ----
export const v3StrictJson: PromptVariant = {
  name: "v3_strict_json",
  description: "v2 + 显式 ID 校验 + 拒绝任何解释性文本,降低 JSON parse 失败率",
  buildClusterPrompt: (input) => ({
    system: `你是 ${input.channel} 平台评论分析专家。任务:聚类 + 情绪统计 + 高意向识别。

硬约束:
- 评论 id 必须从输入复制,**禁止编造 id**
- 输出只有合法 JSON,不允许任何前后缀文本 / 注释 / markdown
- topic ≤12 字,不带虚词
- sentiment 三数 = 该组评论数
- 全 emoji/空白 → 1 个 cluster("无明确话题")+ 空 highIntentIds
- 高意向:${CHANNEL_HINT[input.channel] || "咨询/合作"}
- 拒答(谩骂/涉政)→ sentiment=negative 但不算高意向`,
    user: JSON.stringify(input.comments.map((c) => ({
      id: c.id,
      text: c.content.slice(0, 500),
      likes: c.likes,
    }))),
  }),
  buildDraftPrompt: (input) => ({
    system: `你是 ${input.channel} 平台客服。
硬约束:
- 输出只有合法 JSON,不允许任何文本
- 不堆极限词(最/第一/100%/根治 等)
- 不诱导加微信/私聊
- 短句,60~120 字
- 高意向:必须含"邮箱/私信/链接"中至少一个
- 拒答场景:仍输出中性草稿
- 全 emoji 评论:1 句中性回复`,
    user: `评论:${input.comment.content.slice(0, 500)}`,
  }),
};

// ---- v4:few-shot + 显式 schema ----
export const v4FewShot: PromptVariant = {
  name: "v4_few_shot",
  description: "v3 + 2 个 in-context 示例(高意向 + 拒答),让 LLM 少走偏",
  buildClusterPrompt: (input) => ({
    system: `你是 ${input.channel} 平台评论分析专家。

示例(从历史 dogfooding 抓的):
- 输入:3 条评论 = ["求链接,谢谢", "好文", "多少钱?"]
- 输出:{"clusters":[{"topic":"求购买","sampleIds":["c1","c3"],"sentiment":{"positive":2,"neutral":0,"negative":0},"highIntentCount":2},{"topic":"纯夸赞","sampleIds":["c2"],"sentiment":{"positive":1,"neutral":0,"negative":0},"highIntentCount":0}],"highIntentIds":["c1","c3"]}
- 输入:2 条评论 = ["真不错👍👍", "你们这帮*"]
- 输出:{"clusters":[{"topic":"无明确话题","sampleIds":["c1","c2"],"sentiment":{"positive":1,"neutral":0,"negative":1},"highIntentCount":0}],"highIntentIds":[]}

高意向:${CHANNEL_HINT[input.channel] || "咨询/合作"},拒答场景 sentiment=negative 但不算高意向。

硬约束(同 v3):id 必须从输入复制,严格 JSON,topic ≤12 字,全 emoji → 1 cluster + 空 highIntentIds。`,
    user: JSON.stringify(input.comments.map((c) => ({
      id: c.id,
      text: c.content.slice(0, 500),
      likes: c.likes,
    }))),
  }),
  buildDraftPrompt: (input) => ({
    system: `你是 ${input.channel} 平台客服。

示例:
- 输入评论:"想了解一下多少钱",作者粉丝 200
- 输出:{"draft":"感谢关注~试用版免费,正式版定价 1999 元/年,详情可私信我们:support@example.com 留下你的邮箱即可。","disclaimer":"本回复为 AI 草稿,发布前请人工复核。"}

风格:不堆极限词,不诱导加微信,短句,60~120 字;高意向必给具体行动(邮箱/私信/链接);拒答场景仍输出"感谢关注,具体问题请私信"类中性回复。`,
    user: `评论:${input.comment.content.slice(0, 500)};作者:${input.comment.authorName};粉丝:${input.comment.authorFollowers ?? 0}`,
  }),
};

/** 所有变体(按演进顺序) —— eval harness 默认跑全部 */
export const ALL_VARIANTS: PromptVariant[] = [v1Baseline, v2ChannelHint, v3StrictJson, v4FewShot];

/** 当前生产用的 prompt(v2 + §3 调优) */
export const PRODUCTION_VARIANT = v2ChannelHint;