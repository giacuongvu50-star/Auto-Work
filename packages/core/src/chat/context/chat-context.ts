// 引力场 Gravity · 对话消息的「视图上下文」(docs/43 §2.2)
//
// 「就地对话」要回答的是**这句话在说哪一个东西**:在审核中心选中一篇稿子说「第二段太硬」,
// 合伙人得知道「第二段」指的是哪一篇。
//
// ## 为什么随消息走,不随会话走
//
// 会话是长的,视图是变的。把当前视图挂在会话上,必然出现「三小时前那句『把它改口语点』
// 现在指向了另一篇稿子」—— 翻历史时**没人还原得出当时指的是谁**,而这正是事后排查
// 「AI 怎么把我另一篇改了」时唯一能依靠的证据。所以它存在**每条用户消息**上。
//
// ## 形状为什么这么小
//
// 只存 `page` + 一个 `{kind, id, label}`,不存对象快照:快照会立刻过期(标题改了、稿子删了),
// 而这里要的是**指针 + 当时的称呼**。label 是给人看的(历史里的徽章、提示词里的那句话),
// id 是给工具用的。

/** 能被「选中」的东西 —— 加类型时要同步扩这里与上报的那几页(docs/43 §2.4) */
export type ChatSelectionKind = "content" | "task" | "record" | "account" | "metric";

export interface ChatSelection {
  kind: ChatSelectionKind;
  id: string;
  /** 给人看的名字(标题 / 链接 / 账号名);历史徽章与提示词都用它 */
  label: string;
  variantId?: string;
}

export interface ChatViewContext {
  /** 导航里的页面 id(core 不认识渲染层的 Page 联合,这里按字符串收) */
  page: string;
  selection?: ChatSelection;
}

const SELECTION_KINDS: ReadonlyArray<ChatSelectionKind> = ["content", "task", "record", "account", "metric"];

/** 页面 id → 给人看的名字。认不出的页面直接用 id(不编一个名字出来) */
const PAGE_LABELS: Record<string, string> = {
  chat: "工作台 · 对话",
  command: "指挥中心",
  diagnosis: "定位与规划 · 产品诊断",
  strategy: "定位与规划",
  topics: "热点发现 · 找选题",
  accounts: "媒体账号中心",
  workshop: "内容工坊",
  review: "内容审核中心",
  assets: "素材库",
  calendar: "发布日历",
  queue: "发布台账",
  autopublish: "自动发布",
  data: "数据中心",
  comments: "评论与互动",
  weekly: "AI 周报",
  billing: "订阅与账单",
  settings: "设置",
};

/** label 的硬上限 —— 它要进提示词、进徽章、进数据库,不能由页面随手塞一整段正文 */
const LABEL_MAX = 60;

/**
 * 把渲染层送来的上下文**收干净**。
 *
 * 这是个跨进程边界:渲染层可以送任何东西过来,而它最终会进提示词和数据库。
 * 不合法的整条丢掉(返回 undefined),**不做部分修复** —— 半个上下文比没有更难查。
 */
export function sanitizeViewContext(raw: unknown): ChatViewContext | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const value = raw as { page?: unknown; selection?: unknown };
  if (typeof value.page !== "string" || !value.page || value.page.length > 40) return undefined;
  const context: ChatViewContext = { page: value.page };
  const selection = value.selection as { kind?: unknown; id?: unknown; label?: unknown; variantId?: unknown } | undefined;
  if (selection && typeof selection === "object") {
    const { kind, id, label, variantId } = selection;
    if (
      typeof kind === "string" &&
      SELECTION_KINDS.includes(kind as ChatSelectionKind) &&
      typeof id === "string" && id && id.length <= 120 &&
      typeof label === "string"
    ) {
      if (variantId !== undefined && (!["task", "content"].includes(kind) || typeof variantId !== "string" || !variantId || variantId.length > 120)) return context;
      context.selection = {
        kind: kind as ChatSelectionKind,
        id,
        ...(variantId ? { variantId: variantId as string } : {}),
        label: label.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX),
      };
    }
  }
  return context;
}

/** 存库用:对象 → JSON 字符串(没有上下文就是 null,不存空对象) */
export function serializeViewContext(context: ChatViewContext | undefined): string | null {
  return context ? JSON.stringify(context) : null;
}

/** 读库用:JSON 字符串 → 对象。**坏数据当没有**(旧消息、手改过的行都会走到这里) */
export function parseViewContext(raw: unknown): ChatViewContext | undefined {
  if (!raw) return undefined;
  if (typeof raw === "object") return sanitizeViewContext(raw);
  if (typeof raw !== "string") return undefined;
  try {
    return sanitizeViewContext(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

/** 页面的中文名(认不出就返回原 id) */
export function viewPageLabel(page: string): string {
  return PAGE_LABELS[page] ?? page;
}

/**
 * 给模型看的那句话。
 *
 * 明确写出「用户正在看」而不是把它伪装成用户说的话 —— 模型要能分清
 * 「这是环境信息」和「这是用户的要求」。没有选中对象时只说页面:
 * 那也是有用的(在数据中心问「为什么掉了」与在审核中心问,意思不同)。
 */
export function describeViewContext(context: ChatViewContext | undefined): string {
  if (!context) return "";
  const where = `用户正在「${viewPageLabel(context.page)}」页面`;
  if (!context.selection) return `${where},没有选中具体对象。`;
  const { kind, id, label, variantId } = context.selection;
  const kindLabel = { content: "内容", task: "任务", record: "发布记录", account: "媒体账号", metric: "指标" }[kind];
  return `${where},当前选中的${kindLabel}是「${label}」(id: ${id})${variantId ? `，当前文案版本 id: ${variantId}` : ""}。用户这句话若用了「这个 / 它 / 这篇」,指的就是它。`;
}
