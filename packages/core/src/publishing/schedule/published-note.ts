import { idParserFor, type CollectablePlatform } from "../../collection/accounts/collection";

export interface PublishedNoteTask {
  requestId: string;
  /**
   * 目标渠道。**决定用哪个平台的 URL 解析器核对作品链接** ——
   * 原先这里没有渠道,`xhsId` 写死,知乎的作品链接一律被判「不符」。
   */
  channel: CollectablePlatform;
  expectedAccountId: string;
  title: string;
  /** 已由用户确认删除的旧作品；重发读取时插件必须排除这些作品。 */
  excludedNoteIds?: string[];
  /**
   * 本次核对期望命中的作品 ID —— **给了它就按作品 ID 认身份,标题不再参与**。
   *
   * 「核对已登记作品链接」这条路上标题是不可靠的:文案可能在发布后被改过,承载它的
   * variant 也可能因为「重新生成」而不复存在;而作品 ID 是登记时就落库的、不会变。
   * 所以这里的语义是「我知道要核对的是哪一篇」,不是「我猜它标题是什么」。
   */
  expectedNoteId?: string;
  /**
   * 读取现场要把「读到了什么」整条交回给用户确认时置 true:标题不一致不算不匹配。
   * 身份、账号、链接形态仍然严格校验 —— 放宽的只有标题这一项。
   *
   * 与 `expectedNoteId` 的分工见 `validatePublishedNote` 的注释。
   */
  tolerateTitleMismatch?: boolean;
  /**
   * 只做「这篇还在不在」的定时核实，不登记、不替换。
   * 页面未打开时允许后台开一个非激活的创作中心标签页，读完关闭。
   */
  verifyOnly?: boolean;
}
export interface PublishedNoteEvidence {
  requestId: string;
  loggedAccountId: string;
  sourceAccountId: string;
  title: string;
  url: string;
}
/**
 * 「从浏览器读取作品」的入参与结果(2026-09-23)。
 * 服务端两件都核实不了 —— 它看不见浏览器里那条作品 —— 所以由主进程把「读到了什么」
 * 原样带回界面,用户确认后再写:需要确认时**不落库**,只回一份待确认的说明。
 */
export interface PublishedNoteCaptureInput {
  taskId: string;
  accountId: string;
  variantId: string;
  jobId?: string;
  /**
   * 客户端**看到的**要被替代的那条记录。
   * 已确认删除后读取新作品时由界面直接给出;读取现场确认替换时由界面回传
   * 待确认说明里的 `replacesRecordId`。服务端据它挡住「确认期间有效记录已变」。
   */
  replacesRecordId?: string;
  /** 用户确认「原作品已在小红书删除,本条替换它」。 */
  replacementConfirmed?: boolean;
  /** 用户确认「标题与方案不一致,仍要关联」。 */
  titleConfirmed?: boolean;
}
export interface PublishedNoteConfirmation {
  noteUrl: string;
  noteTitle: string;
  expectedTitle: string;
  /** 读到的作品将替换这条记录;null 表示本次是全新登记,不涉及替换。 */
  replacesRecordId: string | null;
  previousUrl: string | null;
  previousPublishedAt: number | null;
  titleMismatch: boolean;
}
export type PublishedNoteCapture =
  | { status: "saved"; url: string; message: string }
  | ({ status: "needs_confirmation" } & PublishedNoteConfirmation);

/**
 * 核对从浏览器读到的作品是不是「这一篇」。
 *
 * **三条判据的优先级,别混**(2026-09-23 合并两套机制时定下):
 *
 * 1. 读到的作品 ID **等于** `expectedNoteId` —— 身份由作品 ID 认,标题根本不参与。用于核对
 *    **已登记**的那一篇:那时文案可能被改过、承载它的 variant 也可能已被「重新生成」换掉,
 *    只有作品 ID 是登记时落库、不会变的。
 * 2. 对不上、或没带 `expectedNoteId`,且 `requireTitle === false`(即 `task.tolerateTitleMismatch`)—— 标题放行,
 *    身份**降级为「本人的某篇作品」**:校验里剩下的只有 requestId + 账号 + 链接形态,
 *    不再能区分是哪一篇,由用户看着读到的标题确认(读取现场确认替换)。
 * 3. 其余 —— 严格比标题。登记**新**作品走这条,标题才是身份证据。
 *
 * 传 `requireTitle: false` 时**不返回**任何额外字段 —— evidence 的字段集合是写死的
 * 五元组,加字段会让服务端那次 `Object.keys(...)` 全等校验把旧版插件全挡在门外。
 * 标题是否真的对得上,由调用方拿 `value.title` 自己比。
 */
export function validatePublishedNote(
  raw: unknown,
  task: PublishedNoteTask,
  options?: { requireTitle?: boolean },
): PublishedNoteEvidence {
  const parser = idParserFor(task.channel);
  if (!parser) throw new Error("该渠道暂不支持从浏览器读取作品");
  const value = raw as PublishedNoteEvidence | null;
  if (!value || typeof value !== "object" || Object.keys(value).sort().join() !== "loggedAccountId,requestId,sourceAccountId,title,url" || value.requestId !== task.requestId || value.loggedAccountId !== task.expectedAccountId || value.sourceAccountId !== task.expectedAccountId || typeof value.title !== "string" || typeof value.url !== "string") throw new Error("作品身份、标题或链接与当前任务不符，未保存");
  const contentId = parser.content(value.url);
  if (!contentId) throw new Error("作品链接不属于该渠道，未保存");
  // 对上「登记过的那一篇」就是最强证据,标题不必再看;对不上**不硬拒** —— 手动重发
  // 之后要读的往往是另一篇新作品,那是合法场景,退到下面的标题规则(调用方通常已放行),
  // 由读取现场把「读到的到底是哪一条」交回用户确认。
  const matchesExpected = !!task.expectedNoteId && contentId === task.expectedNoteId;
  if (!matchesExpected && options?.requireTitle !== false && value.title !== task.title) throw new Error("作品身份、标题或链接与当前任务不符，未保存");
  // 规范化改成**去 query / fragment**,而不是拼某个渠道的 URL 模板:
  // 效果一样(知乎的跟踪参数、xhs 的 xsec_token 都被丢掉)且渠道无关。
  const clean = new URL(value.url);
  clean.search = "";
  clean.hash = "";
  return { ...value, url: clean.toString() };
}
