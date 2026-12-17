import { draftKey, legacyDraftKey, readDraft, writeDraft } from "./chatDrafts";
import { Ellipsis } from "lucide-react";
import { withRecoveryStatus } from "./toolFeedback";
import ContentHandoffCard from './ContentHandoffCard';
import HandoffBlockedCard from './HandoffBlockedCard';
import { type ReactNode, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, CircleAlert, CircleCheck, Copy, Crosshair, Download, FileText, History, Maximize2, Minimize2, Paperclip, Plus, RotateCcw, Search, Send, Share2, Sparkles, Square, TriangleAlert, X } from "lucide-react";
import { viewPageLabel, type ChatViewContext } from "@gravity/core";
import { cn } from "@/lib/utils";
import Markdown from "./Markdown";
import SlashMenu, { filterSlashCommands } from "./SlashMenu";

/** slash 面板的 listbox id —— textarea 用 aria-controls / aria-activedescendant 指过来 */
const SLASH_LISTBOX_ID = "chat-slash-listbox";

/** P2-3 附件信息(与 preload 的 ChatAttachmentView 同构,这里重声明以避免 renderer 直接依赖 preload 类型) */
export interface ChatAttachmentView {
  id: string;
  name: string;
  size: number;
  ext: string;
  filePath: string;
}

export type ChatItem =
  | {
      kind: "user";
      id: string;
      content: string;
      /** P2-3:用户消息附带的文件;只在「本次会话内」有效,DB 不存 */
      attachments?: ChatAttachmentView[];
      /**
       * 发这句话时用户在看什么(docs/43 §2.2)。**落库**,翻历史也看得见 ——
       * 否则事后没人还原得出「第二段太硬」当时改的是哪一篇。
       */
      viewContext?: ChatViewContext;
    }
  | {
      kind: "assistant";
      id: string;
      content: string;
      /** 模型推理过程(只 reasoning 模型如 deepseek-v4-pro 有);Bubble 折叠展示 */
      reasoning?: string;
    }
  | {
      kind: "tool";
      id: string;
      label: string;
      ok: boolean;
      running?: boolean;
      recovered?: boolean;
      /** 工具函数名(如 build_product_profile),点开展开看 */
      name?: string;
      /** tool-start 时间戳(ms);用于计算耗时 */
      startedAt?: number;
      /** tool-end 计算后写回的耗时 */
      durationMs?: number;
      /** 工具参数(原始 JSON 字符串);点击展开 ToolChip 可看 */
      args?: string;
      /** 工具返回结果(成功时);同上 */
      result?: string;
      /** 失败时的错误信息 */
      errorMessage?: string;
    };

interface ChatPanelProps {
  /** 工作台归档入口，与历史对话并排显示。 */
  headerActions?: ReactNode;
  /** 当前业务步骤的明确入口，放大对话时仍保留在输入区上方。 */
  composerActions?: ReactNode;
  guided?:boolean;
  items: ChatItem[];
  streaming: string;
  busy: boolean;
  mockMode: boolean;
  /** 当前档案 id(用于草稿按档案 key 隔离;null 时落到 _shared) */
  profileId: string | null;
  /** 当前档案轨道(用于空状态文案 + 快捷建议差异化;A/B 线分文案) */
  profileKind: "product" | "personal" | null;
  /** 流中断 / 服务端报错 / 超时 → 顶部错误横幅 + 重试入口;null 时不显示 */
  error: string | null;
  /** 本次对话累计 token 用量(footer 展示);空对话 total=0 时不显示 */
  usedTokens?: { prompt: number; completion: number; total: number };
  /** 重试:拿最近一次用户文本重发(error 非空 + 父组件有 lastUserText 时可调) */
  onRetry: () => void;
  /** 重新生成(对最后一条助手消息):删掉最后一条助手 + 用同一 prompt 重发 */
  onRegenerate: () => void;
  /** 当前档案的会话列表(按 createdAt desc;Onboarding 完成前为空,不显示下拉) */
  sessions: { id: string; title: string; createdAt: number }[];
  sessionsLoading?: boolean;
  sessionsError?: string | null;
  onReloadSessions?: () => void;
  /** 当前活跃 session id(高亮在下拉中) */
  currentSessionId: string | null;
  /** 点击下拉里某条 → 切到该 session(Workbench 调 IPC) */
  onSwitchSession: (sessionId: string) => void;
  /** 评审 #177:删除会话(下拉每条 hover 时显 X);不传则下拉不显删除按钮 */
  onDeleteSession?: (sessionId: string) => void;
  /** 新建会话(头部「+」按钮):由父组件调 chat:new-session → 清空当前 items */
  onNewSession: () => void;
  onSend: (text: string, attachments: ChatAttachmentView[]) => void;
  onCancel: () => void;
  onOpenSettings: () => void;
  /**
   * 重新开始(保留现有 reset 行为)。
   * PR #71 重写时声明 required,但 Workbench 父组件没有传 —— 这是上游接口 bug,
   * 在本 PR(D1)里把 onReset 改成 optional,调用方不传则不显示「重新开始」按钮。
   * Workbench 后续若要恢复 reset 流程(议 #113 类),自己实现 onReset 后再传回来。
   */
  onReset?: () => void;
}

/** 按轨道分文案 + 快捷建议 —— A 线(产品)/ B 线(从零起号)对应不同引导语 */
const EMPTY_STATE: Record<
  "product" | "personal" | "_default",
  { greeting: string; suggestions: string[] }
> = {
  product: {
    greeting: "把你的产品 URL 粘给我,30 秒生成诊断;或挑一项快速开始:",
    suggestions: ["诊断我的产品", "生成 30 天计划", "给我今日建议"],
  },
  personal: {
    greeting: "想做内容但没方向?选个赛道先,或告诉我你的兴趣和擅长:",
    suggestions: ["推荐适合我的赛道", "生成 30 天内容计划", "给我今日建议"],
  },
  _default: {
    // 尚未建档的过渡态(Onboarding 还没完成时不会到这里,兜底用)
    greeting: "告诉我你的情况,AI 顾问会带着你走通增长闭环。",
    suggestions: ["诊断我的产品", "生成 30 天计划", "给我今日建议"],
  },
};

/** 空状态快捷建议 —— 按轨道差异化(见 EMPTY_STATE)。 */

function Bubble({
  item,
  onRegenerate,
  highlight,
}: {
  item: Extract<ChatItem, { kind: "user" | "assistant" }>;
  /** 重新生成(只有助手消息显示) */
  onRegenerate?: () => void;
  /** P2-4 搜索高亮状态:idle=正常渲染 / match=搜索命中(强调样式) / dim=搜索未命中(淡化) */
  highlight?: "idle" | "match" | "dim";
}) {
  const isUser = item.kind === "user";
  const [copied, setCopied] = useState(false);
  // 复制气泡内容(用户 + 助手消息都能复制);2s 内显示「已复制」反馈
  async function copy() {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(item.content);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* 剪贴板不可用(隐私模式 / 权限被拒)静默忽略 */
    }
  }
  const hasReasoning = !isUser && typeof item.reasoning === "string" && item.reasoning.length > 0;
  const attachments = isUser ? item.attachments : undefined;
  return (
    <div className={cn("group/bubble flex", isUser ? "justify-end" : "justify-start")}>
      {/* 对齐保持 isUser 判别:用户消息右对齐,助手左对齐(勿改成固定 items-start) */}
      <div className={cn("flex max-w-[78%] flex-col", isUser ? "items-end" : "items-start")}>
        {/* 思考过程折叠块(只在助手消息且 reasoning 非空时显示) */}
        {hasReasoning && <ReasoningBlock text={item.reasoning ?? ""} />}
        {/* 上下文徽章(在气泡上方):这句话当时在说哪一个东西。
            **有选中对象才显示** —— 只有页面时那是环境信息,不值得占一行 */}
        {isUser && item.viewContext?.selection && (
          <span
            className="mb-1 inline-flex max-w-full items-center gap-1 rounded-md border border-primary/30 bg-primary-soft px-2 py-0.5 text-[11px] text-[#4c1d95]"
            title={`发这句话时在「${viewPageLabel(item.viewContext.page)}」,选中的是 ${item.viewContext.selection.label}`}
          >
            <Crosshair className="size-3 shrink-0" />
            <span className="truncate">{item.viewContext.selection.label}</span>
          </span>
        )}
        {/* P2-3:用户消息附件 chip(在气泡上方) */}
        {isUser && attachments && attachments.length > 0 && (
          <div className="mb-1 flex flex-wrap justify-end gap-1">
            {attachments.map((att) => (
              <span
                key={att.id}
                className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary-soft px-2 py-0.5 text-[11px] text-[#4c1d95]"
                title={att.filePath}
              >
                <FileText className="size-3" />
                <span className="max-w-[180px] truncate">{att.name}</span>
                <span className="opacity-60">{formatSize(att.size)}</span>
              </span>
            ))}
          </div>
        )}
        <div
          className={cn(
            "rounded-2xl px-4 py-2.5 text-sm leading-relaxed transition-all",
            isUser
              ? "selectable whitespace-pre-wrap bg-gradient-to-br from-[#7c3aed] to-[#8c40ed] text-white"
              : "border border-border bg-card text-foreground shadow-[var(--shadow-card)]",
            // P2-4 搜索高亮:命中加主色描边 + 主色光晕;未命中淡化;空闲不应用
            highlight === "match" && "ring-2 ring-primary ring-offset-2 ring-offset-background",
            highlight === "dim" && "opacity-40",
          )}
        >
          {isUser ? item.content : <Markdown source={item.content} />}
        </div>
        {/* 操作行:复制 + 重新生成(只在助手消息显示重新生成) */}
        <div className={cn("mt-1 flex items-center gap-1", isUser ? "flex-row-reverse" : "")}>
          <button
            type="button"
            onClick={copy}
            aria-label="复制这条消息"
            title="复制到剪贴板"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground opacity-0 transition-all hover:bg-[#fcfaff] hover:text-[#7c3aed] group-hover/bubble:opacity-100"
          >
            {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
            {copied ? "已复制" : "复制"}
          </button>
          {!isUser && onRegenerate && (
            <button
              type="button"
              onClick={onRegenerate}
              aria-label="重新生成这条回复"
              title="重发上一条用户消息,得到新回复"
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground opacity-0 transition-all hover:bg-[#fcfaff] hover:text-[#7c3aed] group-hover/bubble:opacity-100"
            >
              <RotateCcw className="size-3" /> 重新生成
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const MemoBubble = memo(Bubble);

/** 模型推理过程折叠块 —— 默认收起,展开后看到完整思考链。
 * 用浅灰底 + monospace 与正常气泡区分,提示"这是过程不是结论"。 */
function ReasoningBlock({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-1.5 w-full">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted"
      >
        <ChevronDown
          className={cn("size-3 transition-transform", open && "rotate-180")}
        />
        <span className="font-medium">思考过程</span>
        <span className="opacity-60">{text.length} 字</span>
      </button>
      {open && (
        <pre className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/30 p-2.5 font-mono text-[11px] leading-relaxed text-muted-foreground">
{text}
        </pre>
      )}
    </div>
  );
}

/** 字节数 → 人类可读(P2-3 chip 用) */
function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function ToolChip({
  item,
  highlight,
}: {
  item: Extract<ChatItem, { kind: "tool" }>;
  /** P2-4 搜索高亮状态 */
  highlight?: "idle" | "match" | "dim";
}) {
  const [expanded, setExpanded] = useState(false);
  const hasDetail = !item.running && (item.name !== undefined || item.durationMs !== undefined);
  // 成功带 result / 失败带 errorMessage(互斥)—— 展开区才显示
  const dot =
    item.running ? "border-border bg-card text-muted-foreground"
    : item.recovered ? "border-border bg-muted text-muted-foreground"
    : item.ok ? "border-emerald-200 bg-emerald-50 text-emerald-700"
    : "border-red-200 bg-red-50 text-red-700";
  return (
    <div className="flex justify-start" role={!item.running && !item.ok && !item.recovered ? "alert" : undefined}>
      <div
        className={cn(
          "inline-flex max-w-[90%] flex-col gap-1 rounded-2xl border px-3 py-1.5 text-xs transition-all",
          dot,
          highlight === "match" && "ring-2 ring-primary ring-offset-2 ring-offset-background",
          highlight === "dim" && "opacity-40",
        )}
      >
        <button
          type="button"
          onClick={() => hasDetail && setExpanded((v) => !v)}
          disabled={!hasDetail}
          className="flex items-center gap-2 text-left"
        >
          {item.running ? (
            <span className="size-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
          ) : item.ok || item.recovered ? (
            <CircleCheck className="size-3.5" />
          ) : (
            <CircleAlert className="size-3.5" />
          )}
          <span className="truncate">{item.recovered ? "草稿已重新整理，先前格式错误已恢复" : item.label}</span>
          {hasDetail && (
            <ChevronDown
              className={cn(
                "size-3 text-current/60 transition-transform",
                expanded && "rotate-180",
              )}
            />
          )}
        </button>
        {expanded && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 pl-5 text-[11px]">
            {item.name && (
              <>
                <dt className="opacity-60">工具</dt>
                <dd className="font-mono">{item.name}</dd>
              </>
            )}
            {item.recovered && <><dt className="opacity-60">先前提示</dt><dd>{item.label}</dd></>}
            <dt className="opacity-60">状态</dt>
            <dd>{item.running ? "运行中" : item.recovered ? "本轮已重新整理成功，保留先前错误供查看" : item.ok ? "完成" : "失败"}</dd>
            {item.durationMs !== undefined && (
              <>
                <dt className="opacity-60">耗时</dt>
                <dd>{(item.durationMs / 1000).toFixed(2)}s</dd>
              </>
            )}
            {item.args !== undefined && (
              <>
                <dt className="self-start pt-0.5 opacity-60">参数</dt>
                <dd className="max-h-60 overflow-y-auto break-all whitespace-pre-wrap font-mono opacity-90">{item.args}</dd>
              </>
            )}
            {item.ok && item.result !== undefined && (
              <>
                <dt className="self-start pt-0.5 opacity-60">结果</dt>
                <dd className="max-h-60 overflow-y-auto break-all whitespace-pre-wrap font-mono opacity-90">{item.result}</dd>
              </>
            )}
            {!item.ok && item.errorMessage !== undefined && (
              <>
                <dt className="self-start pt-0.5 opacity-60">错误</dt>
                <dd className="max-h-60 overflow-y-auto break-all whitespace-pre-wrap font-mono opacity-90">{item.errorMessage}</dd>
              </>
            )}
          </dl>
        )}
      </div>
    </div>
  );
}

const MemoToolChip = memo(ToolChip);

function StreamingBubble({ content }: { content: string }) {
  return (
    <div className="flex justify-start">
      <div className="selectable max-w-[78%] whitespace-pre-wrap rounded-2xl border border-border bg-card px-4 py-2.5 text-sm leading-relaxed shadow-[var(--shadow-card)]">
        {content}
        <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-foreground/60 align-middle motion-reduce:animate-none" />
      </div>
    </div>
  );
}

function BusyIndicator() {
  return (
    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="size-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" /> 思考中…
    </div>
  );
}

const STICK_BOTTOM_PX = 60;

export default function ChatPanel({
  headerActions,
  composerActions,
  guided=false,
  items,
  streaming,
  busy,
  mockMode,
  profileId,
  profileKind,
  sessions,
  sessionsLoading = false,
  sessionsError = null,
  onReloadSessions,
  currentSessionId,
  onSwitchSession,
  onDeleteSession,
  onNewSession,
  error,
  usedTokens,
  onRetry,
  onRegenerate,
  onSend,
  onCancel,
  onOpenSettings,
  onReset,
}: ChatPanelProps) {
  const key = draftKey(profileId, currentSessionId);
  const [input, setDraft] = useState(() => readDraft(key));
  const [legacyDraft, setLegacyDraft] = useState(() => readDraft(legacyDraftKey(profileId)));
  const setInput = useCallback((text: string) => {
    writeDraft(key, text);
    setDraft(text);
  }, [key]);
  const [expandedChat, setExpandedChat] = useState(false);
  useEffect(() => {
    if (!expandedChat) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229) setExpandedChat(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [expandedChat]);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // 仅当用户本来就贴在底部时才跟随滚动;用户往上翻阅时不打扰
  const stickToBottomRef = useRef(true);
  const pointerDownRef = useRef(false);
  const lastScrollTopRef = useRef(0);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const trimmedQuery = searchQuery.trim();
  const isSearching = searchOpen && trimmedQuery.length > 0;
  const matches = useMemo(() => {
    if (!isSearching) return items.map(() => true);
    const q = trimmedQuery.toLowerCase();
    return items.map((item) => {
      // user/assistant 用 content,tool 用 label(简短摘要)+ name(工具名)
      const text =
        item.kind === "tool" ? `${item.label} ${item.name ?? ""}` : item.content;
      return text.toLowerCase().includes(q);
    });
  }, [items, trimmedQuery, isSearching]);

  const [historyOpen, setHistoryOpen] = useState(false);

  const matchCount = isSearching ? matches.filter(Boolean).length : 0;
  // P2-5 分享:点击头部按钮展开下拉,提供「复制 Markdown / 导出文件」两个动作
  const [shareOpen, setShareOpen] = useState(false);
  const shareTools = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!shareOpen) return;
    const outside = (event: PointerEvent) => {
      if (!shareTools.current?.contains(event.target as Node)) setShareOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShareOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [shareOpen]);
  const [shareFeedback, setShareFeedback] = useState<null | "copied" | "exported" | "error">(null);
  // 2 秒后自动清掉反馈提示(成功 / 失败都让用户看一眼就行)
  const feedbackTimerRef = useRef<number | null>(null);
  function flashFeedback(kind: "copied" | "exported" | "error") {
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    setShareFeedback(kind);
    feedbackTimerRef.current = window.setTimeout(() => {
      setShareFeedback(null);
      feedbackTimerRef.current = null;
    }, 2200);
  }

  /** 把整段对话序列化成可粘贴的 Markdown:
   * - user/assistant 用 **角色** 标题分段
   * - tool 消息用 blockquote(> 🔧 工具名 · 摘要)折叠进上下文
   * - 时序保持 items 顺序 */
  function formatChatAsMarkdown(): string {
    const lines: string[] = [];
    lines.push(`# AI 增长顾问 · ${currentSessionTitle}`);
    lines.push("");
    lines.push(`_导出时间:${new Date().toLocaleString("zh-CN")}_`);
    lines.push("");
    lines.push("---");
    lines.push("");
    for (const item of items) {
      switch (item.kind) {
        case "user":
          lines.push("**👤 用户**");
          lines.push("");
          lines.push(item.content || "_(空)_");
          lines.push("");
          break;
        case "assistant":
          lines.push("**🤖 顾问**");
          lines.push("");
          lines.push(item.content);
          lines.push("");
          break;
        case "tool": {
          // tool 消息折叠为引用块,保留执行过程但不喧宾夺主
          const status = item.running ? "运行中" : item.recovered ? "本轮已重新整理成功，保留先前错误供查看" : item.ok ? "完成" : "失败";
          const dur =
            item.durationMs !== undefined ? ` · ${(item.durationMs / 1000).toFixed(2)}s` : "";
          const name = item.name ? ` \`${item.name}\`` : "";
          lines.push(`> 🔧 ${item.label}${name} _(${status}${dur})_`);
          lines.push("");
          break;
        }
      }
    }
    return lines.join("\n");
  }

  async function handleCopyMarkdown() {
    try {
      const md = formatChatAsMarkdown();
      await navigator.clipboard.writeText(md);
      flashFeedback("copied");
    } catch (err) {
      console.error("[gravity] 复制 Markdown 失败:", err);
      flashFeedback("error");
    }
    setShareOpen(false);
  }

  async function handleExportMarkdown() {
    try {
      const md = formatChatAsMarkdown();
      // 文件名:会话标题 + 当前时间戳,避免重名覆盖
      const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const safeTitle = currentSessionTitle.replace(/[\\/:*?"<>|]/g, "_");
      const defaultName = `${safeTitle}_${ts}.md`;
      const path = await window.gravity.chat.exportMarkdown({ defaultName, content: md });
      if (path) flashFeedback("exported");
    } catch (err) {
      console.error("[gravity] 导出 Markdown 失败:", err);
      flashFeedback("error");
    }
    setShareOpen(false);
  }
  const currentSessionTitle =
    sessions.find((s) => s.id === currentSessionId)?.title ?? "当前对话";

  // slash 命令面板状态:
  // - slashOpen:输入以 / 开头且无空格时(等待用户选命令,不是发完整 /clear 文本)
  // - activeIndex:键盘高亮的命令索引
  // 输入含空格后认为用户在敲完整命令文,自动关闭菜单
  const slashQuery = input.startsWith("/") && !input.includes(" ") ? input.slice(1) : "";
  const slashOpen = slashQuery !== "" || (input === "/");
  // 过滤实现与 SlashMenu 共用同一个函数,菜单显示与键盘导航永远一致(review #3)。
  // useMemo 不是因为 SLASH_COMMANDS 会变(它是常量),而是为了让返回的数组引用稳定 ——
  // 它进了 SlashMenu 的 props,每次渲染新建数组会让菜单无谓重渲染。
  const slashFiltered = useMemo(() => filterSlashCommands(slashQuery), [slashQuery]);
  const [slashIndex, setSlashIndex] = useState(0);
  // 命令 → 动作查表:加命令只改这里,onSelect 与 Enter 走同一条路(review #1 #6)
  const slashRunners = useMemo<Record<string, () => void>>(
    () => ({
      clear: () => onNewSession(),
      regenerate: () => onRegenerate(),
    }),
    [onNewSession, onRegenerate],
  );
  const runSlashCommand = useCallback(
    (id: string) => {
      const run = slashRunners[id];
      if (!run) {
        console.warn(`[gravity] 未知 slash 命令:${id}`);
        return;
      }
      setInput("");
      run();
    },
    [slashRunners, setInput],
  );
  // 输入变化时高亮归零(避免旧的 activeIndex 越界)
  useEffect(() => {
    setSlashIndex(0);
  }, [slashQuery]);


  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    // 内容增长时保留手动设定的高度；清空草稿后恢复默认两行。
    if (!input) el.style.height = "";
    else el.style.height = `${Math.max(el.clientHeight, el.scrollHeight)}px`;
  }, [input, profileId]);

  useEffect(() => {
    if (!composerRef.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const el = scrollRef.current;
      if (el && stickToBottomRef.current && !pointerDownRef.current) {
        el.scrollTop = el.scrollHeight;
        lastScrollTopRef.current = el.scrollTop;
      }
    });
    observer.observe(composerRef.current);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    stickToBottomRef.current = true;
    lastScrollTopRef.current = 0;
  }, [currentSessionId]);

  useEffect(() => {
    const endPointer = () => {
      if (!pointerDownRef.current) return;
      pointerDownRef.current = false;
      const el = scrollRef.current;
      if (!el) return;
      stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_BOTTOM_PX;
      lastScrollTopRef.current = el.scrollTop;
    };
    window.addEventListener("pointerup", endPointer);
    window.addEventListener("pointercancel", endPointer);
    return () => {
      window.removeEventListener("pointerup", endPointer);
      window.removeEventListener("pointercancel", endPointer);
    };
  }, []);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottomRef.current && !pointerDownRef.current) {
      el.scrollTop = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
    }
  }, [currentSessionId, items, streaming]);

  function handleScroll() {
    const el = scrollRef.current;
    if (!el) return;
    if (!pointerDownRef.current) {
      const movingUp = el.scrollTop < lastScrollTopRef.current - 1;
      stickToBottomRef.current = !movingUp && el.scrollHeight - el.scrollTop - el.clientHeight < STICK_BOTTOM_PX;
    }
    lastScrollTopRef.current = el.scrollTop;
  }

  // P2-3 待发送附件(用户挑了还没发的文件;按顺序追加;× 单个移除)
  const [attachments, setAttachments] = useState<ChatAttachmentView[]>([]);
  const [attachmentError, setAttachmentError] = useState("");
  const pickerEpoch = useRef(0);
  // Preserve the scroll container and expanded layout. Reset only conversation state.
  useLayoutEffect(() => {
    setDraft(readDraft(key));
    setLegacyDraft(readDraft(legacyDraftKey(profileId)));
    setAttachments([]);
    setAttachmentError("");
    setSearchOpen(false);
    setSearchQuery("");
    setHistoryOpen(false);
    setShareOpen(false);
    setShareFeedback(null);
    return () => { pickerEpoch.current++; };
  }, [key, profileId]);

  async function handlePickAttachments() {
    const epoch = pickerEpoch.current;
    setAttachmentError("");
    try {
      const picked = await window.gravity.chat.pickAttachments();
      if (epoch !== pickerEpoch.current) return;
      if (picked.length > 0) {
        setAttachments((prev) => [...prev, ...picked]);
      }
    } catch {
      if (epoch !== pickerEpoch.current) return;
      setAttachmentError("无法添加附件，请确认文件仍存在且可以读取，然后重新选择。");
    }
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }

  function submit() {
    const text = input.trim();
    // P2-3:允许「只发附件,文本为空」(用户上传文件 + 一句简短提问 = 空文本靠附件也能理解)
    if ((!text && attachments.length === 0) || busy) return;
    setInput("");
    setAttachmentError("");
    onSend(text, attachments);
    setAttachments([]); // 发送后清空待发送附件
  }

  const showEmpty = items.length === 0 && !streaming;
  const emptyState = guided ? {greeting:"告诉我你的产品、目标或眼下最想解决的一件事，我会结合当前工作空间带你一步步推进。",suggestions:[]} : EMPTY_STATE[profileKind ?? "_default"];

  return (
    <div className={cn("gravity-chat-panel flex h-full min-h-0 flex-col bg-background", expandedChat && "gravity-chat-expanded")}>
      {/* 7.1 对话头部 */}
      <div className="gravity-chat-panel-header flex min-h-[68px] shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-card-soft px-6 py-3">
        <div>
          <div className="text-sm font-semibold">你的创作合伙人</div>
          <div className="mt-0.5 text-xs text-muted-foreground">结合当前工作空间，一起推敲下一步</div>
        </div>
        <div className="gravity-chat-panel-actions flex flex-wrap items-center gap-2">
          <button type="button" aria-label={expandedChat ? "还原对话区域" : "放大对话区域"}
            aria-pressed={expandedChat} title={expandedChat ? "还原对话区域（Esc）" : "放大对话区域"}
            onClick={() => setExpandedChat(value => !value)}
            className="flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs text-muted-foreground hover:bg-muted">
            {expandedChat ? <Minimize2 className="size-3.5"/> : <Maximize2 className="size-3.5"/>}
            {expandedChat ? "还原" : "放大对话"}
          </button>
          {headerActions}
          {/* 历史入口常驻:区分加载、读取失败和确实为空。 */}
          {(
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  if (!historyOpen) onReloadSessions?.();
                  setHistoryOpen((v) => !v);
                }}
                aria-haspopup="listbox"
                aria-expanded={historyOpen}
                className="flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                title={`历史对话 · ${currentSessionTitle}`}
              >
                <History className="size-3.5" />
                <span>历史对话</span>
                <ChevronDown className="size-3" />
              </button>
              {historyOpen && (
                <div
                  role="listbox"
                  className="absolute right-0 top-full z-20 mt-1 max-h-72 w-72 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
                >
                  {sessionsLoading && <p role="status" className="px-3 py-4 text-xs text-muted-foreground">正在读取历史对话…</p>}
                  {sessionsError && <div className="px-3 py-3 text-xs">
                    <p role="alert" className="break-words text-destructive">{sessionsError}</p>
                    <button type="button" onClick={onReloadSessions} className="mt-2 rounded-md border border-border px-3 py-1.5">重新读取</button>
                  </div>}
                  {!sessionsLoading && !sessionsError && sessions.length === 0 && <p className="px-3 py-4 text-xs text-muted-foreground">当前档案还没有历史对话</p>}
                  {sessions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      role="option"
                      disabled={busy}
                      aria-selected={s.id === currentSessionId}
                      onClick={() => {
                        setHistoryOpen(false);
                        if (s.id !== currentSessionId) onSwitchSession(s.id);
                      }}
                      className={cn(
                        "group flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs transition-colors",
                        s.id === currentSessionId
                          ? "bg-primary-soft font-medium text-[#4c1d95]"
                          : "text-foreground hover:bg-muted/60",
                      )}
                    >
                      <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
                        <span className="w-full truncate font-medium">{s.title}</span>
                        <span className="text-[10px] text-muted-foreground">
                          {new Date(s.createdAt).toLocaleString("zh-CN")}
                        </span>
                      </div>
                      {/* 评审 #177:历史会话删除按钮(hover 时显,键盘 tab 也能看到) */}
                      {onDeleteSession && (
                        <span
                          role="button"
                          tabIndex={0}
                          aria-label={`删除会话 ${s.title}`}
                          onClick={(e) => {
                            e.stopPropagation(); // 防止冒泡到外层 button 触发切 session
                            onDeleteSession(s.id);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              e.stopPropagation();
                              onDeleteSession(s.id);
                            }
                          }}
                          className="ml-auto flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-red-100 hover:text-red-600 group-hover:opacity-100 focus:opacity-100 focus:outline-none focus-visible:ring-1 focus-visible:ring-red-400"
                        >
                          <X className="size-3" />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {/* 新建会话按钮 —— 头部右侧、「+」图标,生成中禁用(避免抢占活跃 session) */}
          <button
            type="button"
            onClick={onNewSession}
            disabled={busy}
            aria-label={guided ? "新对话" : "新建会话"}
            title="开启新对话(保留历史会话)"
            className={cn("flex h-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50", guided ? "gap-1 px-2" : "w-9")}
          >
            <Plus className="size-4" />{guided && "新对话"}
          </button>
          {onReset && (
            <button
              onClick={onReset}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label="重新开始"
              title="重新选择轨道(数据保留在库中)"
            >
              <RotateCcw className="size-3.5" /> 重新开始
            </button>
          )}
          {/* P2-5 分享按钮:展开下拉,提供「复制 / 导出 Markdown」 */}
          <div className="relative chat-share-tools" ref={shareTools}>
            <button type="button" className="chat-more" aria-label="更多对话操作" aria-haspopup="menu"
              aria-expanded={shareOpen} onClick={() => setShareOpen(open => !open)}>
              <Ellipsis size={17}/>更多
            </button>
            <button
              type="button"
              onClick={() => setShareOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={shareOpen}
              aria-label="分享对话"
              title="复制或导出对话"
              className={cn(
                "flex h-9 w-9 items-center justify-center rounded-lg border transition-colors",
                shareOpen
                  ? "border-primary bg-primary-soft text-[#4c1d95]"
                  : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <Share2 className="size-3.5" />
            </button>
            {shareOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full z-30 mt-1 w-56 overflow-hidden rounded-lg border border-border bg-popover shadow-lg"
              >
                <button type="button" role="menuitem" className="chat-more-search"
                  onClick={() => { setShareOpen(false); setSearchOpen(open => !open); }}>
                  <Search size={15}/>{searchOpen ? "关闭搜索" : "搜索消息"}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleCopyMarkdown}
                  className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-muted/60"
                >
                  <Copy className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  <span className="flex flex-col">
                    <span className="font-medium text-foreground">复制为 Markdown</span>
                    <span className="text-[11px] text-muted-foreground">
                      整段对话复制到剪贴板,可粘贴到 Notion / 博客
                    </span>
                  </span>
                </button>
                <div className="mx-3 border-t border-border" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportMarkdown}
                  className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-muted/60"
                >
                  <Download className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  <span className="flex flex-col">
                    <span className="font-medium text-foreground">导出 Markdown 文件</span>
                    <span className="text-[11px] text-muted-foreground">
                      弹保存对话框,文件名含会话标题 + 时间戳
                    </span>
                  </span>
                </button>
              </div>
            )}
          </div>
          {/* P2-4 搜索按钮:点击展开/收起搜索栏 */}
          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            aria-label={searchOpen ? "关闭搜索" : "搜索消息"}
            title="搜索当前对话消息"
            aria-pressed={searchOpen}
            className={cn(
              "chat-search-trigger flex h-9 w-9 items-center justify-center rounded-lg border transition-colors",
              searchOpen
                ? "border-primary bg-primary-soft text-[#4c1d95]"
                : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Search className="size-3.5" />
          </button>
        </div>
      </div>

      {/* P2-4 搜索栏:展开时贴在头部下方;Esc 关闭 */}
      {searchOpen && (
        <div className="flex shrink-0 items-center gap-2 border-b border-border bg-card-soft px-6 py-2">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setSearchOpen(false);
                setSearchQuery("");
              }
            }}
            placeholder="搜索当前对话消息…"
            aria-label="搜索关键词"
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/70"
          />
          {trimmedQuery.length > 0 && (
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {matchCount > 0 ? `${matchCount} 处匹配` : "无匹配"}
            </span>
          )}
          {trimmedQuery.length > 0 && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="清空搜索"
              title="清空"
              className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      )}

      {/* P2-5 分享操作反馈(复制 / 导出 / 失败)—— 浮在头部下方 2.2s 自动消失 */}
      {shareFeedback && (
        <div
          role="status"
          className={cn(
            "absolute right-6 top-[80px] z-40 rounded-md px-3 py-1.5 text-xs shadow-md",
            shareFeedback === "error"
              ? "border border-red-200 bg-red-50 text-red-700"
              : "border border-primary/30 bg-primary-soft text-[#4c1d95]",
          )}
        >
          {shareFeedback === "copied" && "已复制 Markdown 到剪贴板"}
          {shareFeedback === "exported" && "已导出 Markdown 文件"}
          {shareFeedback === "error" && "操作失败,查看控制台日志"}
        </div>
      )}

      {/* 7.1.5 流中断 / 服务端报错 / 超时 → 红色错误横幅 + 重试入口(error 非空时显示) */}
      {error && (
        <div
          role="alert"
          className="mx-6 mt-4 flex min-h-[38px] shrink-0 items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 text-xs text-red-700 shadow-[0_0_0_3px_rgba(220,38,38,.08)]"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <CircleAlert className="size-3.5 shrink-0" />
            <span className="truncate">{error}</span>
          </span>
          <button
            type="button"
            onClick={onRetry}
            className="flex shrink-0 items-center gap-1 rounded-md border border-red-300 bg-white px-2.5 py-1 font-medium text-red-700 transition-colors hover:bg-red-100"
          >
            <RotateCcw className="size-3" /> 重试
          </button>
        </div>
      )}

      {/* 7.2 Mock 模式提示(仅 mock 显示) */}
      {mockMode && (
        <div className="mx-6 mt-4 flex h-[38px] shrink-0 items-center justify-between gap-3 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 text-xs text-[var(--warning-text)]">
          <span className="flex min-w-0 items-center gap-1.5">
            <TriangleAlert className="size-3.5 shrink-0" />
            <span className="truncate">Mock 模式:尚未配置 DeepSeek Key,当前为占位内容</span>
          </span>
          <button className="shrink-0 font-medium underline underline-offset-2" onClick={onOpenSettings}>
            去设置
          </button>
        </div>
      )}

      {/* 消息按实际高度排版，避免动态内容导致气泡重叠。 */}
      {showEmpty ? (
        <div className="gravity-chat-messages min-h-0 flex-1 overflow-y-auto px-6 py-6">
          <div className="flex h-full flex-col items-center justify-center gap-3">
            <div className="grid size-12 place-items-center rounded-2xl bg-primary-soft text-primary">
              <Sparkles className="size-5" />
            </div>
            <p className="max-w-md text-center text-sm text-muted-foreground">{emptyState.greeting}</p>
            <div className="flex flex-wrap justify-center gap-2">
              {emptyState.suggestions.map((s) => (
                <button
                  key={s}
                  disabled={busy}
                  onClick={() => onSend(s, [])}
                  className="rounded-full border border-primary-border bg-card px-3.5 py-1.5 text-xs text-[#4c1d95] transition-colors hover:bg-primary-soft-2 disabled:opacity-50"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div
          ref={scrollRef}
          data-testid="chat-scroll-area"
          onPointerDownCapture={() => {
            pointerDownRef.current = true;
            stickToBottomRef.current = false;
          }}
          onScroll={handleScroll}
          className="gravity-chat-messages min-h-0 flex-1 space-y-[18px] overflow-y-auto px-6 py-6"
        >
          {items.map((item, index) => {
            const hl: "idle" | "match" | "dim" = !isSearching ? "idle" : matches[index] ? "match" : "dim";
            return item.kind === "tool" ? (
              item.name==='prepare_content_handoff'&&!item.ok&&!item.running&&/推广方向还没确认|请先生成策略/.test(item.label) ?
              <HandoffBlockedCard key={item.id} busy={busy} onSend={text=>onSend(text,[])}/> :
              item.name==='prepare_content_handoff'&&item.ok&&!item.running&&item.result ?
              <ContentHandoffCard key={item.id} result={item.result} profileId={profileId} sessionId={currentSessionId} busy={busy} onSend={text=>onSend(text,[])}/> :
              <MemoToolChip key={item.id} item={withRecoveryStatus(items, index)} highlight={hl} />
            ) : (
              <MemoBubble key={item.id} item={item} onRegenerate={onRegenerate} highlight={hl} />
            );
          })}
          {streaming && <StreamingBubble content={streaming} />}
          {busy && !streaming && <BusyIndicator />}
        </div>
      )}

      {/* 7.4 输入区 */}
      <div ref={composerRef} className="gravity-chat-composer shrink-0 border-t border-border bg-card-soft px-6 pb-4 pt-3">
        {composerActions}
        {legacyDraft && !input && currentSessionId && (
          <button type="button" className="mb-2 text-xs text-primary underline" onClick={() => {
            if (writeDraft(key, legacyDraft)) writeDraft(legacyDraftKey(profileId), "");
            setDraft(legacyDraft);
            setLegacyDraft("");
            inputRef.current?.focus();
          }}>恢复此工作空间的旧版草稿到当前对话</button>
        )}
        {attachmentError && (
          <div role="alert" className="mb-2 flex items-center gap-2 text-xs text-destructive">
            <span>{attachmentError}</span>
            <button type="button" disabled={busy} onClick={handlePickAttachments} className="underline">重新选择</button>
            <button type="button" aria-label="关闭附件错误" onClick={() => setAttachmentError("")}><X size={14}/></button>
          </div>
        )}
        {/* 本次对话 token 用量(>0 时显示):空对话不占空间;mock 模式加「估算」标签让用户知道是估算值 */}
        {usedTokens && usedTokens.total > 0 && (
          <div className="mb-1.5 flex items-center justify-end gap-1 text-[10px] text-muted-foreground">
            <span>本次对话</span>
            <span className="font-mono font-medium tabular-nums text-foreground/70">{usedTokens.total.toLocaleString()}</span>
            <span>tokens</span>
            {mockMode && <span className="opacity-60">(估算)</span>}
            <span className="opacity-50">·</span>
            <span className="opacity-60">输入 {usedTokens.prompt.toLocaleString()}</span>
            <span className="opacity-60">/</span>
            <span className="opacity-60">输出 {usedTokens.completion.toLocaleString()}</span>
          </div>
        )}
        {/* P2-3 待发送附件 chip(在输入框上方,左对齐) */}
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {attachments.map((att) => (
              <span
                key={att.id}
                className="inline-flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary-soft px-2.5 py-1 text-xs text-[#4c1d95]"
                title={att.filePath}
              >
                <FileText className="size-3" />
                <span className="max-w-[200px] truncate font-medium">{att.name}</span>
                <span className="opacity-60">{formatSize(att.size)}</span>
                <button
                  type="button"
                  onClick={() => removeAttachment(att.id)}
                  aria-label={`移除附件 ${att.name}`}
                  className="ml-0.5 grid size-4 place-items-center rounded text-[#4c1d95]/60 transition-colors hover:bg-white/60 hover:text-[#4c1d95]"
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="relative">
          {/* slash 命令面板(input 上方弹出,绝对定位) */}
          {slashOpen && (
            <SlashMenu
              commands={slashFiltered}
              activeIndex={Math.min(slashIndex, Math.max(0, slashFiltered.length - 1))}
              onSelect={runSlashCommand}
              onHover={(i) => setSlashIndex(i)}
              disabled={busy}
              listboxId={SLASH_LISTBOX_ID}
            />
          )}
        <div
          className={cn(
            "flex items-end gap-2 rounded-[14px] border border-border bg-card p-2 shadow-[var(--shadow-card)]",
            "focus-within:border-primary focus-within:ring-2 focus-within:ring-[var(--ring)]",
          )}
        >
          {/* P2-3 📎 按钮:在 textarea 左侧,弹文件选择器 */}
          <button
            type="button"
            onClick={handlePickAttachments}
            disabled={busy}
            aria-label="附加文本文件"
            title="附加文本文件(.txt/.md/.json/.csv/.log 等)"
            className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
          >
            <Paperclip className="size-4" />
          </button>
          <textarea
            ref={inputRef}
            rows={2}
            // ARIA 1.2 combobox 模式,与 CommandPalette 一致:屏幕阅读器能拿到
            // 面板开合状态与当前高亮项(review #2)
            role="combobox"
            aria-expanded={slashOpen}
            aria-controls={slashOpen ? SLASH_LISTBOX_ID : undefined}
            aria-activedescendant={
              slashOpen && slashFiltered.length > 0
                ? `${SLASH_LISTBOX_ID}-opt-${slashFiltered[Math.min(slashIndex, slashFiltered.length - 1)]?.id}`
                : undefined
            }
            aria-autocomplete="list"
            value={input}
            placeholder={guided?"说说你的想法，或回答上面的问题…":"输入消息，Enter 发送，Shift+Enter 换行"}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              // Windows 中文输入法选词期间由输入法处理按键，兼容只报告 229 的事件。
              if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
              // slash 命令打开时:ArrowUp/Down 切换,Enter 执行,Esc 关闭
              if (slashOpen && slashFiltered.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSlashIndex((i) => (i + 1) % slashFiltered.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSlashIndex((i) => (i - 1 + slashFiltered.length) % slashFiltered.length);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setInput("");
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  // 生成中不执行命令:/clear 会触发 chat:new-session,把活跃 session
                  // 切走会让还在流的工具调用落到新 session(review #5)
                  if (busy) return;
                  const cmd = slashFiltered[Math.min(slashIndex, slashFiltered.length - 1)];
                  if (!cmd) return;
                  runSlashCommand(cmd.id);
                  return;
                }
              }
              // 默认:Enter / Ctrl+Enter 都发送,Shift+Enter 换行(中文 IME 不抢 Enter 选词)
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                (e.ctrlKey || e.metaKey || !e.altKey)
              ) {
                e.preventDefault();
                submit();
              }
            }}
            className="gravity-chat-input min-w-0 flex-1 resize-y bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground/70"
            aria-label="输入消息"
          />
          {busy ? (
            <button
              onClick={onCancel}
              className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-card text-muted-foreground transition-colors hover:bg-muted"
              title="停止"
              aria-label="停止"
            >
              <Square className="size-4" />
            </button>
          ) : (
            <button
              onClick={submit}
              disabled={!input.trim() && attachments.length === 0}
              className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-white shadow-[var(--shadow-purple)] transition-colors hover:bg-[var(--primary-hover)] disabled:opacity-40 disabled:shadow-none"
              title="发送"
              aria-label="发送"
            >
              <Send className="size-4" />
            </button>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
