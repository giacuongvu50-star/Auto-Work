import type { ProductDiagnosisResult } from "./diagnose";
import type { TrackMatchResult } from "./tracks-match";
import type { PositioningDraft } from "./positioning";
import type { ProductStrategyDraft } from "./strategy";

/**
 * Mock 模式下各结构化环节的占位数据(标注「Mock 示例」,提醒用户切换真实模型)。
 */

export const MOCK_PRODUCT_DIAGNOSIS: ProductDiagnosisResult = {
  readiness: "risky",
  summary:
    "(Mock 示例)产品方向清晰,但价值表达和转化链路存在隐患,建议边推广边整改以下问题。",
  issues: [
    {
      area: "positioning",
      severity: "high",
      detail: "落地页第一屏没有回答『这是什么、对我有什么用』,访客 10 秒内抓不到重点。",
      suggestion: "首屏改为一句话价值主张 + 一张产品结果截图,功能列表下移。",
      suggestionAction: { label: "去改定位", route: "strategy" },
    },
    {
      area: "onboarding",
      severity: "medium",
      detail: "注册后缺少新手引导,首次使用不知道从哪开始。",
      suggestion: "增加 3 步引导或示例数据,让用户 1 分钟内体验到核心价值。",
      suggestionAction: { label: "去设置", route: "settings" },
    },
    {
      area: "pricing",
      severity: "low",
      detail: "定价页只有价格没有对比锚点,价值感不足。",
      suggestion: "增加免费版/付费版对照表,突出付费解锁的关键能力。",
    },
  ],
};

export const MOCK_TRACK_MATCH: TrackMatchResult = {
  summary: "(Mock 示例)根据你的背景,以下赛道匹配度较高,建议优先考虑第一个。",
  recommendations: [
    {
      trackId: "ai-tools",
      trackName: "AI 工具测评",
      reason: "与你的技术背景强相关,内容素材来源稳定(日常工作即素材),且当前平台流量倾斜明显。",
      fitScore: 86,
      risks: "热点驱动、更新压力大;需绑定具体人群(如打工人提效)做出差异化。",
    },
    {
      trackId: "productivity",
      trackName: "效率与自我管理",
      reason: "受众广、内容可复用你的工作流沉淀,与 AI 工具赛道可以交叉引流。",
      fitScore: 74,
      risks: "同质化内容多,需要用真实记录和数据做信任感。",
    },
  ],
};

export const MOCK_POSITIONING: PositioningDraft = {
  persona: "(Mock 示例)一个白天上班的程序员,下班用 AI 工具把生活和副业打理得明明白白",
  differentiation: "所有测评基于真实工作场景实测,给出可复制的完整工作流,而不是功能罗列。",
  benchmarks: ["实测型工具测评账号(重过程)", "工作流分享型效率博主(重模板)"],
  contentPillars: ["工具实测(40%)", "工作流教程(30%)", "踩坑与对比(20%)", "问答互动(10%)"],
  channelPriority: ["xiaohongshu", "bilibili", "zhihu"],
  goals30d: [
    { metric: "发布条数", target: "18 条(小红书 12 / B站 2 / 知乎 4)" },
    { metric: "小红书单条最高曝光", target: "5000+" },
  ],
  cadence: [
    { channel: "xiaohongshu", perWeek: 3 },
    { channel: "zhihu", perWeek: 1 },
    { channel: "bilibili", perWeek: 1 },
  ],
};

export const MOCK_PRODUCT_STRATEGY: ProductStrategyDraft = {
  positioning: "(Mock 示例)给不想手动整理的人:把杂乱信息一键变成可用的结构化结果。",
  personas: ["25~35 岁效率工具重度用户:日常被重复整理工作消耗,愿意为省时间付费"],
  sellingPoints: ["30 秒出结果,不用学习成本", "结果可直接导出到常用工具", "本地处理,数据不上传"],
  channelPriority: ["xiaohongshu", "zhihu", "bilibili"],
  goals30d: [
    { metric: "内容发布", target: "20 条" },
    { metric: "官网自然访问", target: "500+" },
    { metric: "注册转化", target: "80+" },
  ],
  topicDirections: [
    "场景痛点:手动整理 XX 的 3 小时,它 30 秒搞定(拉曝光)",
    "搜索问题:『有什么工具可以自动 XX』类问答(吃长尾)",
    "开发故事:为什么我要做这个工具/踩过的坑(建信任)",
    "教程:从 0 到 1 的完整工作流(促转化)",
  ],
  cadence: [
    { channel: "xiaohongshu", perWeek: 3 },
    { channel: "zhihu", perWeek: 1 },
    { channel: "bilibili", perWeek: 1 },
  ],
};
