import type { PublishCommand, PublishPhase } from "../../../../packages/core/src/publishing/schedule/extension-publish";
import { checkPublish, fillPublish, inspectCreatorReceipt, preparePublish } from "./xiaohongshu-publish";
import { zhihuArticleListPage, zhihuArticlePage, zhihuEditorPage } from "./zhihu-publish";
import { douyinManagePage, douyinPublishPage } from "./douyin-publish";
import { bilibiliPublishPage, bilibiliManagePage } from "./bilibili-publish";
import { checkXhsVideo, fillXhsVideo, isXhsVideo, prepareXhsVideo } from './xiaohongshu-video';

/**
 * 核对**没有结论**时,要说清是哪一种「没有结论」。
 *
 * 原先只有一个值 `{ pending: "identity" }`,于是它被四处当成了通用的「继续等」哨兵:
 * 知乎的编辑器页、已发布文章页、抖音页都用它表示「这一页本来就不做核对」,知乎的列表页
 * 还用它表示「列表里没有唯一匹配的作品」。编排层拿到这同一个值,只能翻译成同一句话 ——
 * 「笔记管理页的当前账号身份尚未就绪」—— 而这四种**一种都不是身份问题**。
 * 2026-09-23 实机:用户在 Gravity 看到的就是这句,照着去查身份,查不出东西。
 *
 * `detail` 带的是**证据**(列表里看到几条、标题是什么),不是客套话:核对失败最常见的
 * 原因就是页面结构变了,不把「看到了什么」带出来,这条报错就没有下一步可走。
 */
export type PublishInspectPending =
  | { pending: "identity"; detail?: string }
  /** 标签页根本不在核对用的那一页上(还停在编辑器 / 刚发布的作品页 / 没有核对适配器) */
  | { pending: "elsewhere"; detail: string }
  /** 页面是对的,但上面没有唯一匹配这篇作品的结果 */
  | { pending: "no-match"; detail: string };

/** 核对**有**结论时的回执 */
export type PublishInspectDone = { phase: PublishPhase; noteUrl?: string; message?: string };

/** 一次核对的结果:`null` = 这一页还没有可判断的证据,继续等(不是失败,也不是成功) */
export type PublishInspectOutcome = PublishInspectPending | PublishInspectDone | null;

/**
 * 内容脚本侧的**发布页面适配器** —— 一个渠道一个。
 *
 * ## 为什么需要这层
 *
 * 原先 `content/publishing.ts` 把小红书的四步(准备 / 填写 / 核对 / 回执)写死在分支里,
 * 而且是靠 `if (location.origin !== "https://creator.xiaohongshu.com") throw` 把别的渠道
 * 挡在外面的。加第二个渠道时,那串 if 不会报错、只会**静默走小红书的分支** ——
 * 在一个知乎页面上执行小红书的选择器,失败信息还指向小红书。
 *
 * 抽成适配器之后,`pageFor(origin)` 找不到适配器就直接抛「这个页面不支持发布」,
 * 失败是响的,不是哑的。
 *
 * ## 分寸:适配器**不负责点击**
 *
 * `check` 只返回要点的那个按钮,点击由调用方做(见 `content/publishing.ts`)。
 * 「只点一次」是这个全自动链路里最要命的一条不变量(见 `publishing.test.ts` 的
 * 「收到服务端许可后才点击一次」与 `canPublishTransition` 里 submitting 的自环),
 * 集中在**一个地方**执行,比散在每个适配器里各自 `click()` 好查得多。
 */
export interface PublishPageContext {
  /** 当前浏览器登录的创作者 id;拿不到时返 null(由调用方决定是等待还是停) */
  creatorId: () => string | null;
}

export interface PublishPageAdapter {
  /**
   * 本适配器负责哪些页面。
   *
   * **按 origin + pathname 判,不只看 origin** —— 知乎的发布页在 `zhuanlan.zhihu.com/write`,
   * 而作品列表在 `www.zhihu.com/creator/...`;只看 origin 的话,一个普通的知乎内容页
   * 也会被当成发布页,`PUBLISH_READY` 会回 true,插件就以为自己站在能发布的页面上。
   */
  matches(origin: string, pathname: string): boolean;
  /** 提交之后,「平台已经接收了」的判定 */
  submissionDone(doc: Document, pathname: string): boolean;
  /** 打开页面后的准备:核对账号与页面状态 */
  prepare(doc: Document, command: PublishCommand, ctx: PublishPageContext): Promise<void>;
  /** 可选：在媒体传输前先建立会触发页面跳转的草稿。 */
  prime?(doc: Document, command: PublishCommand, ctx: PublishPageContext): Promise<void>;
  /** 填标题 / 正文 / 图片 */
  fill(doc: Document, command: PublishCommand, files: File[], ctx: PublishPageContext): Promise<void>;
  /** 核对无误后返回**要点的那个按钮**(不点 —— 见上面的分寸说明) */
  check(doc: Document, command: PublishCommand, ctx: PublishPageContext): HTMLElement;
  /** 提交之后的**只读**核对(不产生任何副作用) */
  inspect(doc: Document, command: PublishCommand, ctx: PublishPageContext): Promise<PublishInspectOutcome>;
}

/** 小红书图文与视频分别填写，共用账号核对和发布回执。 */
const xiaohongshuPublishPage: PublishPageAdapter = {
  matches: (origin) => origin === "https://creator.xiaohongshu.com",
  submissionDone: (doc, pathname) =>
    /\/publish\/success(?:\/|$)/.test(pathname) || !!doc.querySelector('[data-testid="publish-success"]'),
  prepare: (doc, command, ctx) => isXhsVideo(command) ? prepareXhsVideo(doc, command, ctx.creatorId) : preparePublish(doc, command, ctx.creatorId),
  fill: (doc, command, files, ctx) => isXhsVideo(command) ? fillXhsVideo(doc, command, files, ctx.creatorId) : fillPublish(doc, command, files, ctx.creatorId),
  check: (doc, command, ctx) => isXhsVideo(command) ? checkXhsVideo(doc, command, ctx.creatorId) : checkPublish(doc, command, ctx.creatorId),
  inspect: (doc, command, ctx) => inspectCreatorReceipt(doc, command, ctx.creatorId),
};

/** 按当前页找适配器;没有就返 null(调用方给可读报错,不猜) */
export function pageFor(origin: string, pathname: string): PublishPageAdapter | null {
  return PAGES.find((page) => page.matches(origin, pathname)) ?? null;
}

const PAGES: readonly PublishPageAdapter[] = [xiaohongshuPublishPage, zhihuEditorPage, zhihuArticlePage, zhihuArticleListPage, douyinPublishPage, douyinManagePage, bilibiliPublishPage, bilibiliManagePage];
