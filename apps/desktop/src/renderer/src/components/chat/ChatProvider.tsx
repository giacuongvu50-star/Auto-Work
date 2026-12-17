import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { clearSessionDraft } from "./chatDrafts";
import { confirmDialog } from "@/lib/uiDialog";
import type { Line, ChatViewContext, ChatMessage } from "@gravity/core";
import { genId, parseContentHandoff, parseContentHandoffDraft } from "@gravity/core";
import type { ChatAttachmentView, ChatItem } from "@/components/chat/ChatPanel";
import { useViewContext } from "@/components/chat/ViewContextProvider";

/**
 * 对话的状态与动作 —— **全应用一份**(docs/43 §2.3)。
 *
 * ## 为什么要提出来
 *
 * 这些状态原先全锁在 `pages/Workbench.tsx` 里。而 docs/43 要做的「右侧抽屉」是**同一份会话的
 * 第二个视图** —— 状态留在页面里的话,抽屉只能自己再拉一份历史、再订一次事件流,结果就是
 * 两份会话、两份历史、两个 busy:用户在抽屉里发一句,切到对话页看不到;流式回复只在其中
 * 一边动。**那是用户一眼就能发现的错**,而且事后再拆比现在拆贵得多。
 *
 * 所以这一步**只搬家,不改行为**(docs/43 §5 的 P1):`ChatPanel` 仍是纯展示组件,
 * `Workbench` 仍是那个布局;区别只在状态住在哪。
 *
 * ## 挂在哪
 *
 * `App.tsx` 里与 `WorkbenchStateProvider` 同级,包住 `AppShell` —— 与原先 `Workbench` 挂载的
 * 时机一致(它一直是「渲染但 hidden」的常驻页)。**别再往上挪**:登录 / 引导阶段挂上去会
 * 让 `chat.history()` 在没有会话的时候就跑。
 */
export interface ChatContextValue {
  items: ChatItem[];
  streaming: string;
  busy: boolean;
  sessions: { id: string; title: string; createdAt: number }[];
  sessionsLoading: boolean;
  sessionsError: string | null;
  loadSessions: () => Promise<void>;
  currentSessionId: string | null;
  /** 流中断 / 服务端报错 / 超时 → 顶部横幅 + 重试入口;null 时不显示 */
  error: string | null;
  /** 本次会话累计 token 用量(切 session / 新建会话时清零) */
  usedTokens: { prompt: number; completion: number; total: number };
  send: (text: string, attachments?: ChatAttachmentView[], context?:ChatViewContext) => void;
  retry: () => void;
  regenerate: () => void;
  cancel: () => void;
  newSession: () => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  switchSession: (sessionId: string) => Promise<void>;
  /** 选轨道(Onboarding):主进程建开场白,这里把返回的消息铺进来 */
  startLine: (line: Line) => Promise<void>;
  /** 清空当前视图(工作台「重置」用;不删库里的会话) */
  resetView: () => void;
  reload: () => Promise<void>;
}

const ChatContext = createContext<ChatContextValue | null>(null);

/**
 * 60s 没新事件就视为流中断(网络 / 死锁)。
 * 评审 #154 真实 dogfooding:与主进程 service.ts 的 60s 兜底对齐
 * (生成路径早期版本用 60s 总预算,deepseek 拥塞时 35s 不够;审查时实际触发,提至 60s 留足冗余);
 * 触发时主动调 chat:cancel,让主进程 AbortController 立即 abort,避免「横幅已弹但
 * 请求还在跑」导致用户点重试时和上一条并发抢资源。后续主进程会 emit error 事件
 * 「已停止本次回复」/「生成超时(60 秒),请重试」,渲染层 error 分支会覆盖此处临时 banner,
 * 文案以主进程为准。
 */
const STREAM_TIMEOUT_MS = 60_000;

function chatItems(messages: ChatMessage[]): ChatItem[] {
  return messages.filter(m => m.role !== "system").map(m => {
    if (m.role === 'tool') {
      const item: Extract<ChatItem, {kind:'tool'}> = {kind:'tool',id:m.id,name:m.toolName,label:m.content,ok:!m.content.includes('失败')};
      if (m.toolName !== 'prepare_content_handoff') return item;
      const handoff = parseContentHandoff(m.content);
      if (handoff) return {...item,ok:true,label:'作品已整理，确认后带入编辑器',result:JSON.stringify({...handoff,messageId:m.id,sessionId:m.sessionId})};
      item.ok = false;
      // 旧版曾保存不一致的媒体字段：保留原消息，显示可理解的校验原因，不暴露整段 JSON。
      try {
        const value = JSON.parse(m.content);
        if (value?.schema === 'gravity.content-handoff.v1') {
          item.label = '作品草稿未通过校验，请在对话中重新整理';
          parseContentHandoffDraft(value.draft);
        }
      } catch (error) {
        if (item.label !== m.content && error instanceof Error) item.errorMessage = error.message;
      }
      return item;
    }
    return m.role === 'user' ? {kind:'user',id:m.id,content:m.content,viewContext:m.viewContext}
      : {kind:'assistant',id:m.id,content:m.content};
  });
}

export function ChatProvider({ children }: { children: ReactNode }) {
  /**
   * 「发这句话时用户在看什么」—— 发送那一刻取一次,随消息走(docs/43 §2.2)。
   * 取的是 ref 一样的当下值,不订阅:上下文变化不该让整棵对话树重渲染。
   */
  const { context: viewContext, setSelection } = useViewContext();
  const [items, setItems] = useState<ChatItem[]>([]);
  const [streaming, setStreaming] = useState("");
  const [busy, setBusy] = useState(false);
  /** 当前活跃 session id(从 chat.history().sessionId 读取;切档案/session 后变更) */
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  /** 当前档案的会话列表(按 createdAt desc) */
  const [sessions, setSessions] = useState<{ id: string; title: string; createdAt: number }[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [usedTokens, setUsedTokens] = useState<{ prompt: number; completion: number; total: number }>({
    prompt: 0,
    completion: 0,
    total: 0,
  });
  /** 最近一次用户发的文本(供重试用;成功后不清,失败保留) */
  const lastUserTextRef = useRef<string | null>(null);
  const lastUserContextRef = useRef<ChatViewContext | undefined>(undefined);
  const lastUserAttachmentsRef = useRef<ChatAttachmentView[]>([]);
  /** 流超时检测:每次新 chunk 续命 */
  const streamTimeoutRef = useRef<number | null>(null);
  const streamRef = useRef("");
  const historyGenerationRef = useRef(0);

  const clearStreamTimeout = useCallback(() => {
    if (streamTimeoutRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(streamTimeoutRef.current);
      streamTimeoutRef.current = null;
    }
  }, []);

  const resetStreamTimeout = useCallback(() => {
    clearStreamTimeout();
    if (typeof window === "undefined") return;
    streamTimeoutRef.current = window.setTimeout(() => {
      // 只在 busy 时报告超时(用户空闲时不算)
      setBusy((b) => {
        if (b) {
          setError((prev) => prev ?? "对话等待超时(60 秒),已自动取消,请重试或换个问题");
          // 主动让主进程中止,不等它自己的兜底 timer 触发
          void window.gravity.chat.cancel();
        }
        return b;
      });
    }, STREAM_TIMEOUT_MS);
  }, [clearStreamTimeout]);

  const loadSessions = useCallback(async () => {
    const generation = historyGenerationRef.current;
    setSessionsLoading(true);
    setSessionsError(null);
    try {
      const list = (await window.gravity.chat.listSessions()) as {
        id: string;
        title: string;
        createdAt: number;
      }[];
      if (generation === historyGenerationRef.current) setSessions(list);
    } catch (err) {
      if (generation === historyGenerationRef.current) {
        setSessionsError(`历史对话读取失败：${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      if (generation === historyGenerationRef.current) setSessionsLoading(false);
    }
  }, []);

  const reload = useCallback(async () => {
    const generation = ++historyGenerationRef.current;
    const { sessionId, messages } = await window.gravity.chat.history();
    if (generation !== historyGenerationRef.current) return;
    setCurrentSessionId(sessionId ?? null);
    setItems(chatItems(messages));
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    void reload();

    const off = window.gravity.chat.onEvent((event) => {
      switch (event.type) {
        case "workspace-started":
          // 同一条发送正在新空间继续；同步替换历史，不能重置 busy 或异步 reload 覆盖新流。
          historyGenerationRef.current++;
          setCurrentSessionId(event.sessionId);
          setItems(chatItems(event.messages));
          setSessions([]);
          setSessionsError(null);
          setSessionsLoading(false);
          streamRef.current = "";
          setStreaming("");
          setUsedTokens({ prompt: 0, completion: 0, total: 0 });
          setSelection(null);
          lastUserContextRef.current = { page: lastUserContextRef.current?.page ?? "chat" };
          resetStreamTimeout();
          void loadSessions();
          break;
        case "delta":
          streamRef.current += event.text;
          setStreaming(streamRef.current);
          resetStreamTimeout();
          break;
        case "segment":
          setItems((prev) => [...prev, { kind: "assistant", id: genId("ui"), content: event.content }]);
          streamRef.current = "";
          setStreaming("");
          resetStreamTimeout();
          break;
        case "tool-start":
          setItems((prev) => [
            ...prev,
            {
              kind: "tool",
              id: genId("ui"),
              label: `正在${event.label}…`,
              ok: true,
              running: true,
              name: event.name,
              startedAt: Date.now(),
              args: event.args,
            },
          ]);
          resetStreamTimeout();
          break;
        case "tool-end":
          setItems((prev) => {
            const next = [...prev];
            for (let i = next.length - 1; i >= 0; i--) {
              const item = next[i];
              if (item.kind === "tool" && item.running) {
                const durationMs = item.startedAt !== undefined ? Date.now() - item.startedAt : undefined;
                next[i] = {
                  kind: "tool",
                  id: item.id,
                  label: event.summary,
                  ok: event.ok,
                  name: event.name ?? item.name,
                  startedAt: item.startedAt,
                  durationMs,
                  // 成功才带 result;失败带 errorMessage(互斥)
                  result: event.ok ? event.result : undefined,
                  errorMessage: event.ok ? undefined : event.errorMessage,
                };
                break;
              }
            }
            return next;
          });
          resetStreamTimeout();
          break;
        case "tool-progress":
          // 评审 #154 真实 dogfooding:长工具执行期间主进程每 10s 发一次心跳,
          // 这里只重置流超时,UI 不显示额外 chip(避免与正常 tool 状态混淆)。
          resetStreamTimeout();
          break;
        case "state-changed":
          // 普通工具更新不重读聊天；切档案必须立即断开旧会话视图。
          if (event.chatReset) {
            historyGenerationRef.current++;
            setItems([]);
            setSessions([]);
            setSessionsError(null);
            setSessionsLoading(false);
            setCurrentSessionId(null);
            streamRef.current = "";
            setStreaming("");
            setBusy(false);
            setError(null);
            lastUserTextRef.current = null;
            lastUserContextRef.current = undefined;
            lastUserAttachmentsRef.current = [];
            setUsedTokens({ prompt: 0, completion: 0, total: 0 });
            clearStreamTimeout();
            void reload().catch(err => setError(err instanceof Error ? err.message : String(err)));
          }
          break;
        case "done":
          setItems((prev) => [
            ...prev,
            { kind: "assistant", id: genId("ui"), content: event.content, reasoning: event.reasoning },
          ]);
          streamRef.current = "";
          setStreaming("");
          setBusy(false);
          setError(null); // 成功结束 → 清错
          if (event.usage) setUsedTokens(event.usage);
          clearStreamTimeout();
          break;
        case "error":
          // 流中断:不再加 tool chip(容易和正常 tool 状态混淆),改为顶部横幅 + 重试
          setError(event.message);
          streamRef.current = "";
          setStreaming("");
          setBusy(false);
          clearStreamTimeout();
          break;
      }
    });
    return off;
  }, [reload, loadSessions, setSelection, resetStreamTimeout, clearStreamTimeout]);

  const send = useCallback(
    (text: string, attachments: ChatAttachmentView[] = [], context?:ChatViewContext) => {
      lastUserTextRef.current = text;
      lastUserContextRef.current = context??viewContext;
      lastUserAttachmentsRef.current = [...attachments];
      setError(null); // 新发送 → 清旧错
      // P2-3:用户消息带上附件渲染;主进程拿到后内联文件内容给 LLM,DB 只存文本
      const userItem: ChatItem = {
        kind: "user",
        id: genId("ui"),
        content: text,
        ...(attachments.length > 0 ? { attachments } : {}),
        // 乐观渲染这条时就带上徽章;主进程会把同一份上下文落到这条消息上,
        // 所以刷新之后徽章还在(不是只活在这次运行里)
        viewContext:context??viewContext,
      };
      setItems((prev) => [...prev, userItem]);
      setBusy(true);
      resetStreamTimeout();
      const generation = historyGenerationRef.current;
      void (async () => {
        try { await window.gravity.chat.send(text, attachments, context??viewContext); }
        catch (err) {
          if (generation !== historyGenerationRef.current) return;
          setBusy(false);
          clearStreamTimeout();
          setError(`消息发送失败，原消息和附件已保留，可重试：${err instanceof Error ? err.message : String(err)}`);
        }
      })();
    },
    [resetStreamTimeout, clearStreamTimeout, viewContext],
  );

  /** 重试:拿最近一次用户文本重新发送(没有就什么都不做) */
  const retry = useCallback(() => {
    const text = lastUserTextRef.current;
    if (text) send(text, lastUserAttachmentsRef.current, lastUserContextRef.current);
  }, [send]);

  /** 重新生成:删最后一条助手消息(若是 tool/segment 也一并清掉)→ 重发上一条用户文本 */
  const regenerate = useCallback(() => {
    const text = lastUserTextRef.current;
    if (!text) return;
    setItems((prev) => {
      // 删最后一条助手文本与可能存在的中间 segment/tool chip(busy 时不该出现,但防御)
      const last = prev[prev.length - 1];
      if (last && (last.kind === "assistant" || (last.kind === "tool" && !last.running))) {
        return prev.slice(0, -1);
      }
      return prev;
    });
    send(text, lastUserAttachmentsRef.current, lastUserContextRef.current);
  }, [send]);

  const cancel = useCallback(() => {
    void window.gravity.chat.cancel();
  }, []);

  /** 切到历史 session:更新 ACTIVE_SESSION + 重读该 session 的 messages */
  const switchSession = useCallback(
    async (sessionId: string) => {
      if (busy || sessionId === currentSessionId) return;
      try {
        await window.gravity.chat.switchSession(sessionId);
        lastUserTextRef.current = null;
        lastUserContextRef.current = undefined;
        lastUserAttachmentsRef.current = [];
        setError(null);
        // 切 session → 清零 token(旧 session 的累计属于旧 session)
        setUsedTokens({ prompt: 0, completion: 0, total: 0 });
        await reload();
      } catch (err) {
        setError(`切换历史对话失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [busy, currentSessionId, reload],
  );

  /** 新建会话:由服务端创建空 session → 切到它 → 清空当前 items */
  const newSession = useCallback(async () => {
    if (busy) return; // 生成中拒绝(防止把活跃 session 切走导致后续工具调用落到新 session)
    try {
      await window.gravity.chat.newSession();
      setItems([]);
      streamRef.current = "";
      setStreaming("");
      setError(null);
      lastUserTextRef.current = null;
      lastUserContextRef.current = undefined;
      lastUserAttachmentsRef.current = [];
      setUsedTokens({ prompt: 0, completion: 0, total: 0 });
      await reload();
    } catch (err) {
      setError(`新建对话失败，请稍后重试：${err instanceof Error ? err.message : String(err)}`);
    }
  }, [busy, reload]);

  /**
   * 评审 #177:删除会话 — 二次确认后 IPC 删 → reload 自动切到剩余最新
   * (reload 内部读 getActiveSessionId,删活跃 session 后 IPC handler 已清 ACTIVE_SESSION,
   * 此时返回 null,ensureActiveSession 兜底建新对话)
   */
  const deleteSession = useCallback(
    async (sessionId: string) => {
      if (busy) return; // 与 newSession 同语义
      if (!(await confirmDialog("确定删除该对话?\n该对话下的所有消息都会被清除,且不可恢复。"))) return;
      try {
        await window.gravity.chat.deleteSession(sessionId);
        clearSessionDraft(sessionId);
        // 重读历史:删的是活跃 → ACTIVE_SESSION 已清 → ensureActiveSession 兜底;
        // 删的是非活跃 → 当前活跃不变,reload 直接刷消息列表
        await reload();
      } catch {
        /* 静默:典型原因:agent 正在生成(IPC handler 已 throw) */
      }
    },
    [busy, reload],
  );

  const startLine = useCallback(async (line: Line) => {
    if (busy) throw new Error("当前对话还在处理中，请等待完成后再开始。");
    const generation = ++historyGenerationRef.current;
    const { sessionId, messages } = await window.gravity.chat.startLine(line);
    if (generation !== historyGenerationRef.current) return;
    setCurrentSessionId(sessionId);
    setItems(messages.map((m) => ({ kind: m.role as "user" | "assistant", id: m.id, content: m.content })));
    lastUserTextRef.current = null;
    lastUserContextRef.current = undefined;
    lastUserAttachmentsRef.current = [];
    streamRef.current = "";
    setStreaming("");
    setError(null);
    setUsedTokens({ prompt: 0, completion: 0, total: 0 });
    await loadSessions();
  }, [busy, loadSessions]);

  const resetView = useCallback(() => {
    setItems([]);
    streamRef.current = "";
    setStreaming("");
    setBusy(false);
  }, []);

  return (
    <ChatContext.Provider
      value={{
        items,
        streaming,
        busy,
        sessions,
        sessionsLoading,
        sessionsError,
        loadSessions,
        currentSessionId,
        error,
        usedTokens,
        send,
        retry,
        regenerate,
        cancel,
        newSession,
        deleteSession,
        switchSession,
        startLine,
        resetView,
        reload,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
}

export function useChat(): ChatContextValue {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error("useChat 必须在 ChatProvider 内使用");
  return ctx;
}
