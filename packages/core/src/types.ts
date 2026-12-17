// 引力场 Gravity · 领域类型(双轨共享)
// 硬约束:引擎相关类型轨道无关;A/B 线差异只体现在 Profile 判别联合与提示词层。

import type { ChatViewContext } from "./chat/context/chat-context";

/** 双轨:A 线推广产品 / B 线个人起号 */
export type Line = "product" | "personal";

// ---------- 渠道 ----------

/** 第一阶段图文四渠道 + 第二阶段 douyin。
 *
 * 2026-09-18 收敛:gongzhonghao(公众号)/ shipinhao(视频号)/ weibo(微博)三条移出范围 ——
 * 对「起号」与「推广产品」两条轨道的获客目标都不合适(公众号封闭生态无公域推荐流;
 * 微博平台边缘化;视频号反爬严 + 依赖公众号绑定 + 大概率需企业资质)。
 * 决策见 `docs/03-Roadmap.md` 决策 16 与 `docs/27-channel-expansion.md`。
 * 渠道框架(channel_accounts / token / publisher 抽象)保留,恢复路线时直接复用。 */
export type Channel = "xiaohongshu" | "zhihu" | "bilibili" | "douyin";

export const CHANNELS: Channel[] = ["xiaohongshu", "zhihu", "bilibili", "douyin"];

export const CHANNEL_LABELS: Record<Channel, string> = {
  xiaohongshu: "小红书",
  zhihu: "知乎",
  bilibili: "B站",
  douyin: "抖音",
};

/** 提示词里的可用渠道清单(xiaohongshu(小红书)、zhihu(知乎)、…)。
 *
 * 提示词一律从这里取渠道清单,不要手写渠道名 —— 渠道增减时枚举一改,所有生成
 * 链路(策略 / 定位 / 30 天计划)自动跟上;手写清单会漏改,让模型产出已移除的
 * 渠道(2026-09-18 收敛时就漏了三处,见 docs/27)。 */
export function channelListForPrompt(): string {
  return CHANNELS.map((c) => `${c}(${CHANNEL_LABELS[c]})`).join("、");
}

/** 内容形态:笔记 / 回答 / 视频脚本 / 长文 */
export type ContentFormat = "note" | "answer" | "video_script" | "article";

export const FORMAT_LABELS: Record<ContentFormat, string> = {
  note: "图文笔记",
  answer: "问答回答",
  video_script: "视频脚本",
  article: "长文",
};

/**
 * 各渠道的**默认**内容形态(计划生成与提示词都用它)。
 *
 * ⚠️ 知乎是 `article`(长文)而不是 `answer`,这是 2026-09-22 的定位修正,不是随手定的:
 *
 * - **回答是「依附」的姿态** —— 它必须挂在别人的问题下,选题不属于你、流量来自那个问题,
 *   连自己的产品都得「放在合理位置、不硬导流」(原提示词原话)。而 Gravity 的产品定位是
 *   「AI 推广运营合伙人」,替用户**发布他自己的内容** —— 那是**发布者**,不是回答者。
 * - **它还是个走不通的姿态**:回答必须指定目标问题,而 `PublishJobPayload` 里没有这个字段。
 *   只要默认是 answer,知乎的默认发布链路就是断的(见 docs/27 §知乎的边界)。
 *   改成 article 之后这条链路立刻通 —— 问题的根源本来就是「选错了形态」。
 *
 * 回答**降级成用户可主动选的形态**(见 `ContentWorkshop` 的形态选择器),不再是默认。
 */
export const CHANNEL_DEFAULT_FORMAT: Record<Channel, ContentFormat> = {
  xiaohongshu: "note",
  zhihu: "article",
  bilibili: "video_script",
  douyin: "note",
};

/**
 * 发布前,用户还能把形态**主动改成**哪些(顺序即展示顺序,第一个为界面默认)。
 *
 * 与 `CHANNEL_DEFAULT_FORMAT` 的区别:那里是「计划生成时用哪个」,这里是「发布前还能选什么」。
 * 两者可以不同 —— 知乎默认长文,但用户仍可主动改选回答。
 *
 * ⚠️ 知乎的「回答」目前**选中也发不出去**:回答必须落在某个具体问题下,而
 * `PublishJobPayload` 里没有「目标问题」这个字段(见 docs/27 §知乎的边界)。
 * `prefillNote` 会明确报错,而不是静默降级到别的形态 —— 那样用户会以为自己答了题。
 * 留它在选项里是为了不把路堵死:等「问题从哪来」定了就能直接接上。
 */
export const CHANNEL_SELECTABLE_FORMATS: Record<Channel, ContentFormat[]> = {
  xiaohongshu: ["note", "video_script"],
  zhihu: ["article", "answer"],
  bilibili: ["video_script", "note"],
  douyin: ["note", "video_script"],
};

/** 同时提供图文与视频创作的渠道，界面与生成入口复用。 */
export function supportsMediaFormatChoice(channel: Channel | 'all'): boolean {
  return channel !== 'all' && CHANNEL_SELECTABLE_FORMATS[channel].includes('note') && CHANNEL_SELECTABLE_FORMATS[channel].includes('video_script');
}

/** 各渠道的创作 / 发布入口(发布助手直达用) */
export const CHANNEL_PUBLISH_URLS: Record<Channel, string> = {
  xiaohongshu: "https://creator.xiaohongshu.com/publish/publish",
  zhihu: "https://www.zhihu.com/",
  bilibili: "https://member.bilibili.com/platform/upload/video/frame",
  douyin: "https://creator.douyin.com/creator-micro/home",
};

/**
 * 各渠道的**社区规约**入口 —— 知情同意里让用户点得开。
 *
 * 为什么要有:同意条款原先写着「我已阅读并知悉《社区规约》」,但**那四个字是纯文本**,
 * 点不开。让用户为一份看不到的文档勾同意,这个同意本身是空的。
 *
 * ⚠️ **这几个 URL 没有逐个核实过**,平台改版会换路径。刻意选了「规则中心 / 帮助中心」
 * 这类**稳定入口**而不是某条规约的深链(深链最容易失效)。上线前应人工点一遍。
 */
export const CHANNEL_COMMUNITY_URLS: Record<Channel, string> = {
  xiaohongshu: "https://www.xiaohongshu.com/crown/community/agreement",
  zhihu: "https://www.zhihu.com/term/community",
  bilibili: "https://www.bilibili.com/blackboard/help.html",
  douyin: "https://www.douyin.com/rule",
};

/**
 * 各渠道社区规约里**与自动化发布相关的要点**(在 Gravity 内就地展示,用户不必跳走)。
 *
 * 为什么给「要点」而不是原文:
 * 1. 原文是平台方的版权文本,照抄进自家产品不合适;
 * 2. **更要紧的是时效** —— 平台规约会改版,抄进来的那份迟早过期。而用户读到它、
 *    勾了同意,会以为那就是**现行版本**。这比读不到更糟:读不到他会去官网看,
 *    读到一份旧的他会以为已经知悉了。
 *
 * 所以这里明确标注「归纳,非原文」,原文永远走外链(`CHANNEL_COMMUNITY_URLS`)——
 * 「以平台现行版本为准」这句话才站得住。
 *
 * 这几条是**通用的合规常识**(不批量刷重复内容 / 不绕风控 / 内容合规),
 * 各平台规约里都有对应条目,不是逐字摘录。
 */
export const CHANNEL_AUTOMATION_RULES: Record<Channel, string[]> = {
  xiaohongshu: [
    "不得用自动化工具批量发布重复或高度相似的内容;",
    "不得绕过平台的风控与限流机制;",
    "内容须符合社区规范 —— 违规可能导致内容下架、功能受限或账号处罚。",
  ],
  zhihu: [
    "不得以自动化手段批量发布重复、无实质信息的内容;",
    "不得绕过平台的发布频率限制;",
    "内容须符合社区规范 —— 违规可能导致内容被折叠、删除或账号处罚。",
  ],
  bilibili: [
    "不得以自动化手段批量投稿重复内容;",
    "不得绕过平台的审核与频率限制;",
    "内容须符合社区规范 —— 违规可能导致稿件下架或账号处罚。",
  ],
  douyin: [
    "不得用自动化工具批量发布重复或低质内容;",
    "不得绕过平台的风控与限流机制;",
    "内容须符合社区规范 —— 违规可能导致内容下架、限流或账号处罚。",
  ],
};

// ---------- 档案(轨道差异所在) ----------

export interface ProductProfile {
  /** 工作空间已保存，基础信息尚在聊天中完善。 */
  setupStatus?: "pending";
  kind: "product";
  id: string;
  /** 产品名 */
  name: string;
  url?: string;
  /** 解决什么问题 */
  problem: string;
  targetUsers: string;
  /** 核心使用场景 */
  scenarios: string;
  /** 与竞品的差异 */
  differentiation: string;
  /** 定价与商业模式 */
  pricing: string;
  notes?: string;
  marketing?: import("./workspace/profile/marketing-profile").MarketingProfile;
  createdAt: number;
  updatedAt: number;
}

export interface PersonalProfile {
  /** 占位字段不代表用户回答；完成基础信息后移除此标记。 */
  setupStatus?: "pending";
  kind: "personal";
  id: string;
  /** 称呼 / 昵称 */
  name: string;
  /** 职业与背景 */
  background: string;
  /** 擅长与优势 */
  strengths: string;
  /** 兴趣方向 */
  interests: string;
  /** 每周可投入小时数 */
  timeBudgetHoursPerWeek: number;
  /** 可用资源(设备、场地、人脉、已有账号等) */
  resources: string;
  /** 变现目标(接单 / 卖课 / 引流到主业 / 先涨粉再说等) */
  monetizationGoal: string;
  notes?: string;
  marketing?: import("./workspace/profile/marketing-profile").MarketingProfile;
  createdAt: number;
  updatedAt: number;
}

export type Profile = ProductProfile | PersonalProfile;

// ---------- 赛道(B 线) ----------

export type Competition = "low" | "medium" | "high";

export const COMPETITION_LABELS: Record<Competition, string> = {
  low: "竞争较小",
  medium: "竞争中等",
  high: "竞争激烈",
};

export interface Track {
  id: string;
  name: string;
  /** 目标受众 */
  audience: string;
  /** 常见内容形态 */
  contentForms: string;
  competition: Competition;
  /** 变现路径 */
  monetization: string;
  /** 冷启动难度 1(易)~ 5(难) */
  coldStartDifficulty: 1 | 2 | 3 | 4 | 5;
  notes?: string;
}

// ---------- 诊断 ----------

export type IssueArea = "positioning" | "pricing" | "landing" | "onboarding" | "content" | "other";

export const ISSUE_AREA_LABELS: Record<IssueArea, string> = {
  positioning: "定位",
  pricing: "定价",
  landing: "落地页",
  onboarding: "新手引导",
  content: "内容基础",
  other: "其他",
};

export interface DiagnosisIssue {
  area: IssueArea;
  severity: "high" | "medium" | "low";
  detail: string;
  suggestion: string;
  /**
   * 评审 §3 段"诊断建议 → 一键跳转"(Y 路线):LLM 输出时同时给可执行 action,
   * UI 渲染跳转按钮。optional — LLM 觉得这条建议用户在 app 内没法直接执行的就不填
   * (如"招聘一个全职运营"等需要外部资源的建议),走纯文本路径。
   * 校验:route 必须在 REVIEW_ACTION_ROUTES 白名单里(否则 normalize 时 drop)。 */
  suggestionAction?: ReviewAction;
}

/** B 线赛道推荐 */
export interface TrackRecommendation {
  /** 命中内置赛道库时的 id;AI 也可给出库外赛道 */
  trackId?: string;
  trackName: string;
  reason: string;
  /** 匹配度 0-100 */
  fitScore: number;
  risks?: string;
}

export interface Diagnosis {
  id: string;
  profileId: string;
  line: Line;
  /** ready 可推广 / risky 有隐患可边推边改 / not_ready 先整改再推 */
  readiness: "ready" | "risky" | "not_ready";
  summary: string;
  issues: DiagnosisIssue[];
  /** 仅 B 线:推荐 2~3 个赛道 */
  trackRecommendations?: TrackRecommendation[];
  createdAt: number;
}

// ---------- 策略 ----------

export interface Goal30d {
  metric: string;
  target: string;
}

export interface CadenceItem {
  channel: Channel;
  perWeek: number;
}

export interface ProductStrategy {
  kind: "product";
  id: string;
  profileId: string;
  /** 一句话定位 */
  positioning: string;
  personas: string[];
  sellingPoints: string[];
  channelPriority: Channel[];
  goals30d: Goal30d[];
  /** 选题方向 */
  topicDirections: string[];
  cadence: CadenceItem[];
  /**
   * 生成这份策略时用到的评论区证据(docs/28 §3 的「出口」)。
   * 没有评论的档案不写这个字段 —— 有值就说明这次生成真的读过评论。
   */
  commentEvidence?: CommentEvidence;
  /** 用户确认后才可生成计划 */
  confirmedAt?: number;
  createdAt: number;
}

/** 策略生成时参考的评论区证据 —— 给用户看「这条选题方向是从哪儿来的」 */
export interface CommentEvidence {
  /** 参与汇总的评论条数 */
  commentCount: number;
  /** 带进提示词的话题名(按评论数降序) */
  topics: string[];
}

export interface PersonalStrategy {
  kind: "personal";
  id: string;
  profileId: string;
  trackId?: string;
  trackName: string;
  /** 人设一句话 */
  persona: string;
  differentiation: string;
  /** 对标方向(账号类型描述,非抓取) */
  benchmarks: string[];
  /** 内容支柱(3~4 个固定栏目) */
  contentPillars: string[];
  channelPriority: Channel[];
  goals30d: Goal30d[];
  cadence: CadenceItem[];
  confirmedAt?: number;
  createdAt: number;
}

export type Strategy = ProductStrategy | PersonalStrategy;

// ---------- 30 天计划与任务(轨道无关) ----------

export type TaskStatus = "todo" | "generating" | "review" | "ready" | "published" | "skipped";

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "待生成",
  generating: "生成中",
  review: "待审核",
  ready: "待发布",
  published: "已发布",
  skipped: "已跳过",
};

export interface Plan {
  id: string;
  strategyId: string;
  profileId?: string;
  /** YYYY-MM-DD */
  startDate: string;
  days: number;
  rationale?: string;
  createdAt: number;
}

export interface PlanTask {
  /** Hosted tasks capture the published revision on insert. Local tasks use their creation time. */
  workflowRevision?: number;
  workflowStartedAt?: number;
  id: string;
  planId: string;
  profileId?: string;
  /** YYYY-MM-DD */
  date: string;
  channel: Channel;
  topic: string;
  /** 切入角度 / 钩子提示 */
  angle?: string;
  format: ContentFormat;
  /** 本条内容的目标(曝光 / 搜索流量 / 信任 / 转化…) */
  goal: string;
  status: TaskStatus;
  contentId?: string;
}

// ---------- 生成内容 ----------

export interface ContentVariant {
  id: string;
  title: string;
  body: string;
  hashtags: string[];
  /** 封面 / 配图建议 */
  coverIdea?: string;
  /** Explicit cover, separate from inline illustration bindings. */
  coverAssetId?: string;
  /** 抖音等视觉内容的实际媒体形态；缺省表示旧版纯文案方案。 */
  mediaKind?: "images" | "video";
  /** 多图逐张画面或短视频逐镜头的制作说明，不作为发布文案提交。 */
  mediaPlan?: string[];
  /** 正文素材位置的配图；正文变更后失效，避免将旧图套到新位置。 */
  materialImages?: { body: string; assetIds: (string | null)[] };
  notes?: string;
  /** 此方案生成时的合规原文定位与 AI 修改建议;文案改动后按 signature 判为过期 */
  complianceGuidance?: ComplianceGuidance;
}

export interface ComplianceFinding {
  id: string;
  kind: "banned_word" | "risky_claim";
  term: string;
  location: string;
  quote: string;
  detail: string;
  suggestion: string;
  aiExplanation?: string;
  aiRewrite?: string;
  /** Contextual review result; absence means the AI has not assessed this occurrence. */
  verdict?: "appropriate" | "suggestion" | "risk" | "uncertain";
}

export interface ComplianceGuidance {
  signature: string;
  findings: ComplianceFinding[];
}

export interface GeneratedContent {
  /** 云端内容版本，编辑保存时用于检测并发覆盖。 */
  revision?: string;
  id: string;
  taskId?: string;
  profileId?: string;
  channel: Channel;
  format: ContentFormat;
  variants: ContentVariant[];
  usedAssetIds: string[];
  compliance?: ComplianceReport;
  createdAt: number;
}

// ---------- 素材 ----------

export type AssetKind = "real" | "generated";

export type AssetType = "text" | "image" | "video" | "screenshot" | "feedback" | "story" | "data";

/**
 * **图片模型 id 的唯一定义处** —— 用户可选的那几档、给用户看的名字与说明在
 * `providers/image.ts` 的 `IMAGE_MODELS`(那份清单的 id 必须是本类型的子集)。
 *
 * (视频模型同理,见 `providers/video.ts` 的 `VideoModelId` / `VIDEO_MODELS`。)
 *
 * **本地配额表已经没有了**(图片 2026-09-22 删、视频 2026-09-23 删):原先这里有
 * `IMAGE_MODEL_QUOTAS` / `VIDEO_MODEL_QUOTAS`(按模型 × `SubscriptionTier` 给 basicDaily /
 * proDaily),但它们挂着的档位键(`image_tier` / `video_tier`)**从来没有人写过** ——
 * 没有任何 UI 能改,于是永远是默认值,那两张表算出来的额度**一处也不生效**。
 * 现在两条线的额度都由**服务端的档位权益**下发(`imageDailyQuota` / `videoDailyQuota`,
 * 管理员在 /admin/plans 可改),客户端 `dailyQuota.ts` 拉取、各自的 generate handler 拦。
 *
 * 所以 `SubscriptionTier`(basic / pro)也一并删了 —— 它是那两张本地表的伴生物,
 * 留着只会让下一个人以为「档位在客户端还有一份」。
 */

/**
 * 真正能生成的图片模型。**只列真接进来的** —— M2 时这里还排着 gpt-image-1 / dall-e-3 /
 * stability-sdxl / mock 四个「位」,它们当初只为那张本地配额表而存在;配额表删掉后
 * 就没有任何调用方了,留着只会让人以为能选。OpenAI / Stability 真接进来时再加回自己的 id
 * (接入计划见分支 feat/image-real-providers)。
 */
export type ImageModelId = "image-01" | "image-01-live";

export const ASSET_TYPE_LABELS: Record<AssetType, string> = {
  text: "文字素材",
  image: "图片",
  video: "视频",
  screenshot: "产品截图",
  feedback: "用户反馈",
  story: "真实故事",
  data: "数据 / 成绩",
};

/** 发布总览的一行:记录 + 来源任务 + 最新一次数据回填 */
export interface PublishOverviewItem {
  record: PublishRecord;
  task: PlanTask | null;
  latestMetric: MetricEntry | null;
}

// ---------- 评审 §3 段:评论与互动(comments) ----------

/** 评审 §3 端到端:从平台抓的评论(Playwright) + 手动录入共用同一形状 */
export interface Comment {
  id: string;
  recordId: string; // 关联 publish_records.id
  /**
   * 平台评论 id —— 判重键。自动读评论是「每次刷新读一遍」的可重复操作,没有它
   * 就会越堆越多(2026-09-21 接线时补,见 docs/28)。
   * 手动录入没有平台 id,留空;空值的行不参与判重。
   */
  platformCommentId?: string;
  /**
   * 平台用户 id。**可空**:适配器给的 CommentItem 里没有作者 id(小红书 DOM
   * 未抓),手动录入同样没有 —— 与其让写库方伪造一个值,不如允许为空。
   */
  authorId?: string;
  authorName: string; // 平台昵称
  authorFollowers?: number;
  content: string;
  publishedAt: number;
  likes: number;
  /** 来源:Playwright 自动 / 手动录入 */
  source: "auto" | "manual";
  /** LLM 聚类后回写(默认 false,聚类跑过才 true) */
  isHighIntent: boolean;
  /** LLM 生成,checkCompliance 复核后回写 */
  aiReply?: string;
  /** LLM 聚类时刻(便于按时间过滤) */
  clusteredAt?: number;
  createdAt: number;
}

/** LLM 聚类结果(单次评论批) */
export interface CommentCluster {
  id: string;
  recordId: string;
  topic: string;
  count: number;
  sampleIds: string[]; // 代表评论 id(渲染时拉详情)
  sentiment: { positive: number; neutral: number; negative: number };
  highIntentCount: number;
  generatedAt: number;
}

/** 评审 §3 段:评论跟进草稿(PR-C 调度器产物) */
export interface CommentFollowup {
  id: string;
  profileId: string;
  recordId: string;
  commentId: string;
  channel: Channel;
  /** draftReply 输出的回复正文 */
  draft: string;
  /** draftReply 输出的免责提示 */
  disclaimer: string;
  draftedAt: number;
  /** 当天零点 epoch ms(local 时区),与 unique index uq_followups_comment_day 对齐 */
  draftedAtDate: number;
  /** 调度器是否已写回 note_comments.ai_reply(PR-C 不写,恒为 null) */
  appliedAt: number | null;
}

/** 工作台聚合状态(本地 SQLite 与服务端 API 两种实现返回同一形状,故定义在此) */
export interface WorkbenchState {
  line: Line | null;
  profile: Profile | null;
  diagnosis: Diagnosis | null;
  strategy: Strategy | null;
  /** 当前生效的模型来源。proxy = 平台代理(M3),deepseek = 自有 Key,mock = 本地演示 */
  providerName: "proxy" | "deepseek" | "mock";
}

/** 素材回收站保留天数:超期由 purge 物理删除。界面倒计时与实际清除须同源(issue #89) */
export const ASSET_TRASH_DAYS = 15;
export const ASSET_TRASH_MS = ASSET_TRASH_DAYS * 86_400_000;

export interface Asset {
  id: string;
  kind: AssetKind;
  type: AssetType;
  title: string;
  body?: string;
  filePath?: string;
  channel?: Channel;
  tags: string[];
  taskId?: string;
  /** 所属档案;null = 共享素材(跨档案可见) */
  profileId?: string | null;
  /** 软删除时间戳;非空表示在回收站 */
  deletedAt?: number | null;
  createdAt: number;
  /**
   * 决策 §17 reference videos Phase 1:来源标识
   * - 'user':用户手动添加(默认,向后兼容)
   * - 'reference':账号下拉取的参考视频,含 sourceMeta
   */
  source?: "user" | "reference";
  /**
   * reference 来源的视频元数据:
   * - platformNoteId / platformUrl:平台原生定位
   * - authorId / authorName:作者
   * - thumbnailPath:本地缩略图路径
   * - collectedAt:拉取时间
   * - stats:{ likes, collects, comments }
   * - styleHint:AI prompt 用的风格特征(平台无关)
   */
  sourceMeta?: ReferenceSourceMeta;
}

export interface ReferenceSourceMeta {
  /** 网络封面地址，与本地媒体文件路径分开保存。 */
  thumbnailUrl?: string;
  platformNoteId: string;
  platformUrl: string;
  authorId?: string;
  authorName?: string;
  thumbnailPath?: string;
  collectedAt: number;
  stats?: {
    likes?: number;
    collects?: number;
    comments?: number;
  };
  styleHint?: string;
}

// ---------- 发布与数据 ----------

export interface PublishRecord {
  id: string;
  taskId: string;
  profileId?: string;
  /** 作品所属的具体媒体账号；旧记录可能尚未归属。 */
  accountId?: string | null;
  /** 导入平台上已有作品时，不创建虚构的内容任务。 */
  source?: "gravity" | "external";
  title?: string | null;
  platformNoteId?: string | null;
  channel: Channel;
  url: string;
  utmCampaign?: string;
  publishedAt: number;
  /** 平台作品已由用户确认删除；历史记录和指标仍保留。 */
  deletedAt?: number | null;
  deletionConfirmedBy?: "user" | "plugin" | null;
  /** 同一日历任务的上一次作品记录。 */
  replacesRecordId?: string | null;
  /**
   * 当初发布的是哪一版文案(`ContentVariant.id`)。
   *
   * 核对已发布作品链接时要拿它取标题去比对已发布的作品 —— 用屏幕上当前选中的那版
   * 会取到**另一版**的标题。老记录为 NULL(版本未知),调用方需要自行降级。
   */
  variantId?: string | null;
  /** 最近一次插件核实平台作品是否还在；present/missing/unknown 都写。 */
  lastVerifiedAt?: number | null;
  /** 连续未在创作中心找到的次数；present 清零。 */
  missingChecks?: number;
  /** 连续两次未找到后的「疑似已删除」时间；只提示，不替代用户确认。 */
  deletionSuspectedAt?: number | null;
  /** 最近一次核实的证据或失败原因。 */
  verificationDetail?: string | null;
}

/**
 * 「检查链接」对单条发布记录的结论。
 * - active / broken / unknown:桌面端 HEAD 探测的结果;
 * - unverifiable:该渠道根本无法从服务端探测(小红书:无登录态 HEAD 恒 404,
 *   连官网首页都是 404),结论零信息量,只能由用户打开链接自行确认。
 */
export type PublishLinkStatus = "active" | "broken" | "unknown" | "unverifiable";

export interface MetricEntry {
  /** 总览中沿用的历史字段，时间与来源单独标记；不写入采集快照。 */
  retainedMetrics?: Partial<Record<"views" | "likes" | "comments" | "favorites" | "shares" | "clicks" | "signups", { capturedAt: number; source: "visible_page" | "manual"; precision: "exact" | "approximate" }>>;
  collection?: import("./collection/accounts/collection").CollectionProvenance;
  id: string;
  publishRecordId: string;
  profileId?: string;
  capturedAt: number;
  views?: number;
  likes?: number;
  comments?: number;
  favorites?: number;
  /** 分享数(评审 #177:小红书读回需要,旧条目无值,UI 视为 0) */
  shares?: number;
  clicks?: number;
  signups?: number;
  note?: string;
}

// ---------- 媒体账号中心 + 自动发布队列(评审 #177:②段打通平台)----------

/** 媒体账号 —— 元数据上云 + cookie 留本地(§3.10 数据例外) */
export interface MediaAccount {
  /** 当前档案的关联状态；连接本身在同一登录账号内复用。 */
  linkedToProfile?: boolean;
  isDefault?: boolean;
  id: string;
  /** API/仓储返回当前使用档案；数据库旧 profile_id 保留创建来源。 */
  profileId: string;
  channel: Channel;
  /** 用户在 app 内取的别名,非平台账号名 */
  displayName: string;
  /** 平台账号主页 URL(只用于在卡片里展示头像/粉丝数) */
  profileUrl: string | null;
  /** 上次健康检查时间戳 */
  lastHealthCheckAt: number | null;
  /** 同意发布协议时间戳(PRD §6 风险控制准入 — 逐平台知情同意) */
  consentAt: number | null;
  /**
   * **当时签署**的告知书版本,形如 `GRAVITY-AUTOPUB-RA-001@v2.0`(见 `riskNoticeRef`)。
   *
   * `null` = **版本未知**:2026-09-22 开始记版本之前的签署,或从未签署。
   * 判断「要不要重新征求同意」一律走 `isConsentStale()` —— 它把 null 当「未知」
   * 而不是「过期」,不会把已有账号拦下来重签(理由见 core/src/consent.ts)。
   *
   * 可选而非必填:几十处构造 MediaAccount 的测试夹具用的是对象字面量,
   * 做成必填会一次性全断,而那些夹具跟「版本」这件事毫无关系。
   */
  consentVersion?: string | null;
  /** 该账号连续失败次数(超阈值触发自动停用,失败即降级) */
  consecutiveFailures: number;
  /** 该账号是否被自动停用(失败即降级落地状态) */
  autoDisabled: boolean;
  createdAt: number;
  // ---- 账号级数据快照(评审 §3 段"读回来")----
  // 4 个数 nullable:老账号没拉过,UI 显示"—"等用户点"刷新数据"再读。
  /** 粉丝数(本机读创作者后台 / 个人主页,各家 adapter 实现) */
  followerCount?: number | null;
  /** 关注数 */
  followingCount?: number | null;
  /** 笔记总数(创作者后台"作品"标签) */
  noteCount?: number | null;
  /** 累计获赞(创作者后台"总获赞") */
  totalLikes?: number | null;
  /** 上次刷新数据时间戳;null = 从未刷新 */
  lastStatsSyncAt?: number | null;
  creatorOverview?: import("./accounts/coaching/creator-overview").CreatorOverview | null;
}

/** 自动发布 job 状态机(评审 #177:PRD §6 状态机) */
export type PublishJobStatusName =
  | "queued"
  | "uploading"
  | "platform_reviewing"
  | "published"
  | "failed_retry"
  | "failed_abandoned"
  /** 评审 #177:用户扫码 / 登录等待中(needsUserAction 触发);不参与 tick 自动重试,
   *  避免每 30s 重弹浏览器。需要用户主动在 UI 重置 → 重新入队。 */
  | "waiting_user_action";

/** job 调度时的输入快照 —— 失败重试时重放 */
export interface PublishJobPayload {
  bilibili?: import("./publishing/schedule/extension-publish").BilibiliPublishOptions;
  /** 插件执行元数据，仅服务端写入；旧调度器必须跳过此类任务。 */
  extension?: import("./publishing/schedule/extension-publish").ExtensionPublishMeta;
  /**
   * 这条排队任务该由**谁**来发(docs/41 §3.2)。
   *
   * - 缺省 / `adapter`:桌面 playwright(`publisher.ts` 的 tick);
   * - `extension`:**插件在用户自己的浏览器里代提交** —— 由调度器到点发起,过程中没有人。
   *
   * 为什么**存下来**而不是每次现算:入队那一刻的渠道能力就是这条任务的意图,之后改设置不该
   * 把它悄悄变成另一种东西。老数据没有这个字段,按 `adapter` 解释。
   */
  dispatch?: "adapter" | "extension";
  /** 删除旧作品后，新一轮发布所替代的记录。 */
  replacesRecordId?: string;
  variantId: string;
  title: string;
  body: string;
  hashtags: string[];
  /**
   * 内容形态。**2026-09-21 新增**:知乎是第一个「一个渠道多种形态」的渠道
   * (回答 / 文章 / 想法),而小红书只有「图文笔记」一种,所以此前不需要这个字段。
   *
   * 不填时 adapter 用该渠道最稳的形态兜底(知乎 → 想法)。
   * 与 `CHANNEL_DEFAULT_FORMAT` 的关系:那里给的是**默认值**,这里是**这一次的实际形态**。
   */
  format?: ContentFormat;
  /** 客户端素材库中已上传的真实图片路径(本期用 0 张图包,M2 接真实图片模型) */
  coverPaths: string[];
  /** 知乎文章独立封面，不占正文素材位置。 */
  articleCoverPath?: string;
  /** B站/抖音：插件准备内容，用户在平台提交。 */
  manualSubmit?: boolean;
  /**
   * 视频素材的本地路径(`docs/39` A5)。**给出它 = 这一次发的是视频**,与 `coverPaths` 互斥。
   *
   * 为什么不复用 `format` 表达:「形态」说的是**产出的文本**长什么样
   * (知乎一篇长文 vs 一条回答),而这里是**提交的媒体**是什么 ——
   * 抖音方案可以是多图或视频，但真正提交哪种媒体仍由素材路径决定。
   *
   * 目前只有抖音支持插件传视频(见 `PUBLISH_CONSTRAINTS` 的 `video` 字段)。
   */
  videoPath?: string;
  /** 产品页 UTM 拼接(由 TaskDetail 复用逻辑给出) */
  utmLink?: string;
}

/** 自动发布队列 —— 与 publish_records 分离,records 是「终态快照」,jobs 是「调度单元」 */
export interface PublishJob {
  id: string;
  taskId: string;
  profileId: string;
  accountId: string;
  channel: Channel;
  status: PublishJobStatusName;
  scheduledAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  attemptCount: number;
  lastError: string | null;
  /** 成功后回填的 publish_record id */
  publishRecordId: string | null;
  /** 调度时输入的 payload 快照,失败重试时重放 */
  payload: PublishJobPayload;
  createdAt: number;
  /**
   * 这条 job 对应**发布记录的摘要** —— **只有服务端返回时会填**(`publish-jobs` 接口 join 出来的)。
   *
   * 为什么要它:job 自己只有 `publishRecordId`,要拿作品链接得再查一次记录。渲染层原先只能
   * 靠**本次会话**收到的成功事件临时拼 URL,刷新页面就丢 —— 于是历史成功行没有「查看作品」,
   * 台账等于半空。带上它之后,刷新也能看到链接,以及这条记录**还在不在**(`deletedAt`)。
   * 见 `docs/41` §6。
   */
  record?: { url: string; deletedAt: number | null };
}

/** 入队 API 的输入参数(渲染层调用) */
export interface PublishJobInput {
  taskId: string;
  accountId: string;
  /** 显式重发一条已提交但未找到平台作品的任务；旧尝试仍保留供核对。 */
  retryOfJobId?: string;
  /** 由服务端核验已确认删除的旧作品，作为新一轮发布的幂等键。 */
  replacesRecordId?: string;
  /** 计划发布时间戳(默认立即) */
  scheduledAt?: number;
  payload: PublishJobPayload;
}

export interface ReviewDecision {
  priority?: 1 | 2 | 3;
  timing?: string;
  successCriterion?: string;
  action: "stop" | "keep" | "increase";
  target: string;
  reason: string;
  /**
   * 可执行跳转(评审 §3 段"AI 周报建议 → 一键跳转")。optional:
   * - AI 觉得这条建议在 app 内有具体落点(素材库 / 计划看板 / 设置等)就填
   * - 纯观察(数据样本不足、节奏待定)不填,UI 走老路径纯文本
   * 校验规则:route 必须在 REVIEW_ACTION_ROUTES 白名单里,label 非空;
   *  不合规的 silent drop(跟其他字段同形)。
   */
  reviewAction?: ReviewAction;
}

/**
 * AI 周报决策的可执行跳转(reviewAction 用)。
 * 路由值用 nav-data.ts 里的 Page id 字符串,跟渲染层 onNavigate 兼容。
 * 白名单:不是所有 Page id 都接 — weekly report 上下文只能跳转
 * 用户在那个页面有"具体能做的"那种;其他(chat / command / data)不在白名单。
 */
export interface ReviewAction {
  /** 按钮文案,15 字内(中文为主) */
  label: string;
  /** 路由 = nav-data.ts 的 Page id("assets" / "calendar" 等) */
  route: string;
}

/** 评审 §3 段:周报可跳的页面 id 白名单。
 *  跟 nav-data.ts Page 类型保持同步(添加新页面时需同步两边)。 */
export const REVIEW_ACTION_ROUTES = [
  "assets", // 素材库 — 补素材 / 看现有素材
  "calendar", // 发布日历 — 调整发布节奏 / 看日历
  "strategy", // 定位与规划 — 调整方向
  "workshop", // 内容生产 — 生成新内容
  "queue", // 发布队列 — 看当前发布状态
  "comments", // 评论与互动 — 处理评论
  "settings", // 设置 — 改自动发布 / 拟人化配置
  "data", // 数据中心 — 补齐采集与核对指标
  "accounts", // 媒体账号中心 — 绑账号 / 看账号状态
] as const;

export type ReviewActionRoute = (typeof REVIEW_ACTION_ROUTES)[number];

export interface WeeklyReview {
  id: string;
  profileId?: string;
  /** 本周周一 YYYY-MM-DD */
  weekStart: string;
  summary: string;
  findings: string[];
  decisions: ReviewDecision[];
  nextWeekFocus: string;
  createdAt: number;
}

// ---------- 合规 ----------

export interface ComplianceIssue {
  kind: "banned_word" | "risky_claim" | "soft_ad_risk" | "ai_label";
  term?: string;
  detail: string;
  suggestion?: string;
}

export interface ComplianceReport {
  passed: boolean;
  issues: ComplianceIssue[];
  pending?: boolean;
}

// ---------- 会话 ----------

export type ChatRole = "user" | "assistant" | "system" | "tool";

export interface ChatMessage {
  id: string;
  sessionId: string;
  role: ChatRole;
  content: string;
  toolName?: string;
  createdAt: number;
  /**
   * 这条消息发出时用户在看什么(docs/43 §2.2)。只有 `role: "user"` 的消息会带。
   *
   * **随消息走,不随会话走** —— 理由见 `chat-context.ts` 的文件头。
   * 库里存 JSON 字符串,进出两端各解析一次(`parseViewContext` / `serializeViewContext`)。
   */
  viewContext?: ChatViewContext;
}

/** 对话附件(P2-3):用户上传到本次消息的文本文件。
 * - 只在「本条消息」生命周期内有效:不存 DB,刷新 / 切会话后丢失(MVP 取舍)
 * - 文本内容在调用 LLM 时内联进消息正文,让顾问能直接读文件
 * - 文件本体存到 userData/attachments/<profileId>/<id>.<ext>(与 assets 隔离) */
export interface ChatAttachment {
  /** 本地唯一 id,att_xxx */
  id: string;
  /** 文件名(含扩展名,显示用) */
  name: string;
  /** 字节数,显示在 chip 上 */
  size: number;
  /** 文件扩展名(.txt / .md / .json ...),不含点的形式 */
  ext: string;
  /** 复制后的本地路径(主进程读内容用) */
  filePath: string;
}

export interface ChatSession {
  id: string;
  /** null = 孤儿会话(建档期),首登或切档时由 saveProfile 收养 */
  profileId?: string | null;
  title: string;
  createdAt: number;
}

// ---------- 工具 ----------

export function genId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** 剔除已不在 CHANNELS 里的渠道 + 去重。不补默认值 —— 读取存量数据用。
 *
 * 渠道从 CHANNELS 移除后,之前落库的策略 / 计划里会残留已删渠道 id(2026-09-18
 * 收敛时就是这样:老策略的 channelPriority 里还留着 gongzhonghao)。读取路径用
 * 它清洗,否则 CHANNEL_LABELS[x] 取不到标签 → UI 渲染成空行,而按枚举过滤的
 * 计划生成又会把这些渠道的任务丢掉,页面和结果对不上。
 *
 * 与 sanitizeChannels 的区别:那个是「LLM 返回空就兜底给全部渠道」(生成路径),
 * 读取路径不该伪造用户没选过的渠道,所以空就是空。 */
export function pruneStaleChannels(input: unknown): Channel[] {
  const arr = Array.isArray(input) ? input : [];
  return [...new Set(arr.filter(isKnownChannel))];
}

/** 该值是否是当前在用的渠道(存量数据过滤 / 任务归属判定用) */
export function isKnownChannel(value: unknown): value is Channel {
  return (CHANNELS as string[]).includes(value as string);
}

/** 渠道的中文标签;未知渠道回落成原值(而不是渲染成空白)。
 *
 * 存量数据里可能残留已删渠道 id —— 读取路径已经用 pruneStaleChannels 清过一道,
 * 这里是第二道兜底:宁可显示原始 id 让人看出不对,也不要渲染出一行空白。 */
export function channelLabel(channel: string): string {
  return (CHANNEL_LABELS as Record<string, string | undefined>)[channel] ?? channel;
}

/** 剔除已不在 CHANNELS 里的节奏项(读取存量数据用,不补默认值) */
export function pruneStaleCadence(input: unknown): CadenceItem[] {
  const arr = Array.isArray(input) ? input : [];
  const items: CadenceItem[] = [];
  for (const raw of arr) {
    if (typeof raw !== "object" || raw === null) continue;
    const c = raw as { channel?: unknown; perWeek?: unknown };
    if (!isKnownChannel(c.channel)) continue;
    const perWeek = Number(c.perWeek);
    if (!Number.isFinite(perWeek) || perWeek <= 0) continue;
    items.push({ channel: c.channel as Channel, perWeek: Math.min(7, Math.round(perWeek)) });
  }
  return items;
}

/** 清洗 LLM 输出的渠道列表 = 剔除未知值 + 去重;为空时回退全渠道 */
export function sanitizeChannels(input: unknown): Channel[] {
  const valid = pruneStaleChannels(input);
  return valid.length ? valid : [...CHANNELS];
}

/** 清洗 LLM 输出的节奏列表 = 剔除未知项;为空时回退「小红书 2 条/周」 */
export function sanitizeCadence(input: unknown): CadenceItem[] {
  const items = pruneStaleCadence(input);
  return items.length ? items : [{ channel: "xiaohongshu", perWeek: 2 }];
}

export type ImagePurpose = "cover" | "illustration";
