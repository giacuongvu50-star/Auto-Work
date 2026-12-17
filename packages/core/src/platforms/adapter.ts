// 引力场 Gravity · 平台适配器接口(评审 #177:②段打通平台)
//
// 设计原则:本文件定义**契约**,不引入任何 playwright/Electron/Node 专属类型
// (满足 §2 `packages/core` 零 Electron 依赖硬约束)。具体实现放在
// `apps/desktop/src/main/platforms/`,通过 `registry.ts` 注入。

import type { Channel, PublishJobPayload } from "../types";

/**
 * 适配器运行时上下文 —— 由主进程 publisher.ts 注入,实现层可在此拿到
 * 已登录的 BrowserContext + userDataDir。
 *
 * 为保持 core 零依赖,这里 context 用 `unknown` 承接(实际类型在 desktop 端
 * `apps/desktop/src/main/platforms/adapter-runtime.ts` narrow 成 playwright BrowserContext)。
 *
 * 拟人化 helper(sleep / typeDelay)在 desktop 端模块级导出(desktop 端用 humanSleep / typeDelayMs),
 * 不在 AdapterContext 字段里避免与 helper 同名函数冲突。
 */
export interface AdapterContext {
  /** playwright-core 注入的 BrowserContext(已登录);core 端零依赖,用 unknown */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  context: any;
  /** 用户 Chrome userDataDir(playwright-core 接管) */
  userDataDir: string;
}

/** publishNote / readNoteMetrics / ensureSession 的结构化返回 */
export interface AdapterResult<T> {
  ok: boolean;
  value?: T;
  /** 用户可读错误消息(展示在 PublishQueue 状态列) */
  error?: string;
  /** 需要用户手动操作(扫码 / 短信验证)时给出,UI 弹 toast 引导 */
  needsUserAction?: string;
  /** 发布失败时是否已尝试点击提交；缺省代表旧适配器结果不明确。 */
  submissionAttempted?: boolean;
}

/** 单条笔记数据(小红书 / 知乎 / B站 各家 DOM 不同,各自实现) */
export interface NoteMetrics {
  views?: number;
  likes?: number;
  comments?: number;
  favorites?: number;
  shares?: number;
  capturedAt: number;
}

/**
 * 账号级数据(粉丝 / 关注 / 笔记数 / 总获赞)。
 *
 * 设计:跟 NoteMetrics 同形(数字 + capturedAt),各家平台抓法不同(创作者后台 /
 * 个人主页 / 第三方 API),但返回结构统一 —— 上层 UI / 存储只对这一种形状。
 *
 * 读路径:绑过的账号凭 cookie 走 playwright 拉取。失败 → ok:false(对齐 NoteMetrics
 * 语义,不抛)。后续接 Sora/Veo 时,跨平台数据 shape 不一致(知乎没"总获赞"概念)
 * 应在 adapter 层归一化,本 interface 保持稳定。
 */
export interface AccountStats {
  followerCount?: number;
  followingCount?: number;
  noteCount?: number;
  totalLikes?: number;
  capturedAt: number;
  /**
   * 账号**周期统计**快照(近 7 / 30 日)。
   *
   * 与上面那几个**累计值**不是一回事:累计值是「一共多少」,这个是「这段时间内多少」。
   * 数据中心那块面板显示的是**这个**,不是累计值 —— 两者容易混(2026-09-23 实机反馈:
   * 「明明读到关注数了,总体数据还是空的」)。
   *
   * 原先只有小红书能产(插件读创作者首页),所以直到 2026-09-23 才加进适配器契约。
   * **读不到时留空**:上层会保留旧快照,不会用空值把它覆盖掉。
   */
  creatorOverview?: import("../accounts/coaching/creator-overview").CreatorOverview;
}

/**
 * 单条评论(roadmap §7 评论与互动:评 LLM 聚类 / 情绪 / 高意向 → AI 回复草稿)。
 *
 * 注意:评论 ID 用平台内的稳定 ID(xhs 用 data-id 或 内部 hash),
 * 不能用 DOM 顺序/offset —— 滚动后顺序会变。id 唯一化后上层才能 dedupe。
 */
export interface CommentItem {
  /** 平台内稳定 id;缺失时 fallback 到 body hash(可能撞,但同一页内不撞) */
  id: string;
  /** 评论作者昵称 */
  authorName: string;
  /** 头像 URL(选填) */
  authorAvatarUrl?: string;
  /** 评论正文(纯文本 / Markdown 都可,L1 LLM 处理时 strip 一下) */
  bodyText: string;
  /** 评论创建时间(unix ms;若平台只给相对时间,parse 出 best-effort) */
  createdAt: number;
  /** 点赞数(选填) */
  likesCount?: number;
  /** 该评论下的回复数(选填;L1 决定要不要递归拉) */
  repliesCount?: number;
}

/**
 * 评论页(单页 = 一次滚动循环结果;xhs 用 infinite scroll 不分页)。
 */
export interface CommentsPage {
  items: CommentItem[];
  /** 本轮是否还有更多(本次滚动新增 = 0 时 false) */
  hasMore: boolean;
  /** 达到 maxItems 提前截断(与 hasMore 区分:hasMore=false 是真没评论,truncated=true 是主动截断) */
  truncated: boolean;
}

/**
 * readComments 选项 —— 控制成本(避免无限滚动)与拟人化(避免秒识)。
 *
 * 默认值保守:xhs 实测单页 ≈ 20-30 条评论,5 轮滚动 = 100-150 条,
 * 对 LLM 情绪聚类足够。xhs selector 不稳 + 滚动节流见具体实现。
 */
export interface ReadCommentsOptions {
  /** 最多拉多少条评论;超过则 truncated=true 截断,默认 100 */
  maxItems?: number;
  /** 单次滚动间隔(ms),给 DOM 留时间加载;默认 1500 */
  scrollIntervalMs?: number;
  /** 最大滚动次数,防止意外无限滚;默认 20 */
  maxScrollRounds?: number;
}

/**
 * 平台适配器 —— 「一条路跑通,其他路套用」(用户决策)。
 *
 * 实现位置:`apps/desktop/src/main/platforms/<channel>.ts`。
 * 注册表:`packages/core/src/platforms/registry.ts`(本期仅 xhs 真实现)。
 */
export interface PlatformAdapter {
  readonly channel: Channel;
  /** 启动/恢复登录态:首次扫码 / 检测 cookie 失效 */
  ensureSession(ctx: AdapterContext): Promise<AdapterResult<true>>;
  /**
   * 评审 M1 段:账号绑定 —— 走「用户主动绑定」流程,跟 ensureSession 的区别:
   * - ensureSession:快速 check 一下 cookie 是否还有效(已登录 → ok;失效 → 提示)
   * - loginAndBind:打开登录页 + 留 QR 让用户扫 + 等 cookie 写入(真绑定流程)
   * 默认用 5 分钟超时,超时返 needsUserAction,renderer 让用户重试。
   * context 由 caller 管理(launchContext / close);本方法只管 page 生命周期。
   */
  loginAndBind(
    ctx: AdapterContext,
    opts?: { timeoutMs?: number; onUrl?: (url: string) => void },
  ): Promise<AdapterResult<{
    cookiePath: string;
    /**
     * 登录过程中**顺手认出来的本人主页链接**(可选,认不出就别编)。
     *
     * 为什么值得从这里带回来:主页链接是发布时 `expectedAccountId` 的**唯一来源**
     * (服务端 `idParserFor(channel).account(profileUrl)`),而它此前只能由用户手填 ——
     * 填错一个字符,几天后发布时会报「账号不一致」,没人会想到问题出在绑定表单里。
     * 绑定那一刻我们正开着一个**已登录**的浏览器,这是认出它最可靠的时机。
     */
    profileUrl?: string;
  }>>;
  /** 发布一条笔记(由 publisher.ts 驱动);失败时返回结构化错误 */
  publishNote(ctx: AdapterContext, input: PublishJobPayload): Promise<AdapterResult<{ noteUrl: string }>>;
  /**
   * 评审 M2 段:辅助发布预填 —— 「自动填好表单让用户人工点击发出」。
   *
   * 与 publishNote 区别:
   * - publishNote 全自动:填表 + 点发布 + 抓 noteUrl,后台跑
   * - prefillNote 半自动:填表 + 故意**不**点发布,Chrome 留着用户看,用户自己点
   *
   * M2 验收「内容从素材库到发出 ≤ 3 次点击 + 1 次粘贴」要的就是这个路径。
   * 不走 publishNote 是因为:用户在平台上发违禁内容会封号,合规必须人工复核。
   *
   * 返回 true 表示「表单已填好,Chrome 窗口已留给用户」。
   * 不返 noteUrl(用户还没点);返回后 IPC 层通知渲染层 toast「已填好,请在小红书窗口复核」。
   */
  prefillNote(ctx: AdapterContext, input: PublishJobPayload): Promise<AdapterResult<true>>;
  /** 读回单条笔记数据(24h/72h 健康监测用);失败返回 ok:false 不抛 */
  readNoteMetrics(ctx: AdapterContext, noteUrl: string): Promise<AdapterResult<NoteMetrics>>;
  /**
   * 读回账号级数据(粉丝/关注/笔记数/总获赞,各家字段命名不同,adapter 归一化)。
   * 失败返回 ok:false 不抛(对齐 readNoteMetrics 语义)。
   * 尚未接通的渠道返"即将开放"错误。
   *
   * `opts.profileUrl` 是该账号**登记的平台主页链接**。加它是因为账号数据的所在页面
   * 各渠道不同、而且会变:小红书在创作者后台(不需要这个参数),而**知乎把账号数据从
   * 创作中心首页挪走了** —— 2026-09-22 实测 `/creator` 上「关注者 / 内容 / 获得赞同」
   * 一个都读不到,唯一能匹配的「关注」撞上的还是右侧影响力榜的排名数字
   * (别人的「+关注」按钮挨着下一位的排名,innerText 压平后形如「关注\n4」)。
   * 所以知乎必须先知道该打开谁的主页。
   *
   * **可选**是刻意的:不需要它的渠道保持原样,不为了统一而给所有实现强加一个用不上的参数。
   */
  readAccountStats(
    ctx: AdapterContext,
    opts?: { profileUrl?: string | null },
  ): Promise<AdapterResult<AccountStats>>;
  /** 读回评论(roadmap §7 评论与互动用,评 LLM 聚类 / 高意向);失败返回 ok:false 不抛 */
  readComments(
    ctx: AdapterContext,
    noteUrl: string,
    opts?: ReadCommentsOptions,
  ): Promise<AdapterResult<CommentsPage>>;
}