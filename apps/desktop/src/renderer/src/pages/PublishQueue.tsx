import AdapterRecovery from '@/components/publish/AdapterRecovery';
import { confirmDialog } from '@/lib/uiDialog';
import VerificationRecovery from "@/components/publish/VerificationRecovery";
import { requiresVerification } from "../../../main/publish/delivery/publishRecovery";
import PublishControl from "@/components/publish/PublishControl";
import ConfirmSubmittedDeletion from "@/components/publish/ConfirmSubmittedDeletion";
import ChannelIcon from "@/components/layout/ChannelIcon";
import WorkspaceMetrics from "@/components/layout/WorkspaceMetrics";
// 引力场 Gravity · 发布台账(评审 #177;重构见 docs/41)
//
// **一行 = 一个任务**:它是「我发的那篇内容」,发布记录与每次尝试收在行里展开。
// 原先一行是**一次尝试**(job)—— 同一篇内容删了重发就是两行,而它们本来就是同一件事,
// 于是「这篇现在到底到哪一步了」在页面上看不出来。
//
// 两个按钮的分工,别混:
// - **检查链接**:桌面端发一个 HEAD,平台**能给的结论才给**(小红书根本探不出来、知乎一律 403);
// - **核对链接**:让插件到浏览器里读页面,把「这条作品到底在不在、是哪一篇」问实。
//
// 数据来自三处:`publish.listJobs()`(尝试 / 中间态)、`publish.overview()`(发布记录 + 任务,
// **含手动补录的那些**)、以及事件订阅 + 5 秒轮询带来的实时感。

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Clock, FileText, PencilLine, Search, Send, Activity, Check, ChevronDown, ChevronRight, Copy, ExternalLink, Loader2, Trash2, X } from "lucide-react";
import { EmptyStateCard } from "@/components/ui/EmptyStateCard";
import { copyTextToClipboard, formatPublishCopy } from "@/lib/formatPublishCopy";
import type {
  Channel,
  MediaAccount,
  PublishDisplayState,
  PublishJob,
  PublishLinkStatus,
  PublishOverviewItem,
  PublishedNoteCapture,
  PublishedNoteConfirmation,
} from "@gravity/core";
import {
  CHANNEL_LABELS,
  IN_FLIGHT_DISPLAY_STATES,
  PUBLISH_DISPLAY_LABELS,
  currentItem,
  isSuperseded,
  publishDisplayState,
} from "@gravity/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { JobStatusBadge } from "@/components/publish/JobStatusBadge";
import { asPublishEvent } from "@/components/publish/PublishEventView";
import { useReportSelection } from "@/components/chat/ViewContextProvider";

const LEDGER_PAGE_SIZE = 6;

type LoadState = "loading" | "ready" | "error";

interface BannerState {
  kind: "health" | "consent";
  message: string;
  noteUrl?: string;
}

interface FilterTab {
  key: "all" | "today" | "in_flight" | "done" | "needs_action" | "failed";
  label: string;
  /** 看**任务**的展示态,不是某一次尝试的 job.status —— 归一在 core 的 `publishDisplayState` */
  states?: PublishDisplayState[];
  /** 「今日」:按最新动静落在今天的行 */
  today?: boolean;
}

const TABS: FilterTab[] = [
  { key: "all", label: "全部" },
  { key: "today", label: "今日", today: true },
  { key: "in_flight", label: "进行中", states: IN_FLIGHT_DISPLAY_STATES },
  { key: "done", label: "已发布", states: ["published"] },
  // `needs_action` 不在「进行中」也不在「失败」里:调度器根本不拣它,而它又确实没出错。
  // 没有这一档的话,任务进了这个状态就从所有页签里消失,只能在「全部」里翻 ——
  // 而它恰恰是唯一需要用户动手的一档。
  { key: "needs_action", label: "待我处理", states: ["needs_action"] },
  { key: "failed", label: "失败", states: ["failed"] },
];

/** 台账上的一行:一个任务,以及它的记录与尝试 */
interface LedgerRow {
  taskId: string;
  channel: Channel;
  title: string;
  state: PublishDisplayState;
  archived: boolean;
  /** 新 → 旧 */
  jobs: PublishJob[];
  records: PublishOverviewItem[];
  plannedAt: number | null;
  finishedAt: number | null;
  /**
   * 这一行要显示的作品链接。
   *
   * 两个来源,优先级明确:**发布记录**(`overview`,权威、含手动补录)优先,退到
   * **尝试自带的记录摘要**(`job.record`,服务端 join 出来的,见 docs/41 §6)。
   * 两条都可能有,也可能都没有(入队了还没发出去)。
   */
  linkedUrl: string | null;
}

/** 最近一次动静的时刻(尝试的计划时刻、或记录发布时间,取大的) */
function lastTouched(row: LedgerRow): number {
  return Math.max(row.plannedAt ?? 0, ...row.records.map((r) => r.record.publishedAt));
}

/**
 * 把「一堆尝试」和「一堆记录」按 `taskId` 归并成任务行。
 *
 * 两者可能各自缺一半:入队了还没发出去 → 只有尝试;手动补录的作品 → 只有记录。
 * 所以两边都要能建行,缺的那半留空而不是编一个。
 */
function buildRows(jobs: PublishJob[], overview: PublishOverviewItem[]): LedgerRow[] {
  const rows = new Map<string, LedgerRow>();
  const ensure = (taskId: string, channel: Channel, title: string): LedgerRow => {
    const found = rows.get(taskId);
    if (found) {
      if (!found.title && title) found.title = title;
      return found;
    }
    const created: LedgerRow = { taskId, channel, title, state: "queued", archived: false, jobs: [], records: [], plannedAt: null, finishedAt: null, linkedUrl: null };
    rows.set(taskId, created);
    return created;
  };

  for (const job of jobs) {
    const row = ensure(job.taskId, job.channel, job.payload.title);
    row.jobs.push(job);
    row.plannedAt = row.plannedAt === null ? job.scheduledAt : Math.min(row.plannedAt, job.scheduledAt);
    if (job.finishedAt) row.finishedAt = Math.max(row.finishedAt ?? 0, job.finishedAt);
  }
  for (const item of overview) {
    if (item.record.source === "external") continue;
    const row = ensure(item.record.taskId, item.record.channel, item.task?.topic ?? "");
    row.records.push(item);
  }

  for (const row of rows.values()) {
    row.jobs.sort((a, b) => b.createdAt - a.createdAt || b.scheduledAt - a.scheduledAt);
    row.records.sort((a, b) => b.record.publishedAt - a.record.publishedAt);
    // 任务的展示态 = **最新一次尝试**的展示态;一条尝试都没有、只有记录 → 那它已经发出去了
    row.archived = row.records.length > 0 && row.records.every(item => !!item.record.deletedAt)
      && (!row.jobs.length || jobArchived(row.jobs[0], row));
    row.state = row.archived ? "needs_action" : row.jobs.length ? publishDisplayState(row.jobs[0]) : "published";
    // 链接:先看发布记录(权威),再看尝试自带的那份摘要
    row.linkedUrl = row.records.find(item => !item.record.deletedAt)?.record.url
      ?? row.jobs.find(job => !jobArchived(job, row) && !job.record?.deletedAt && job.record?.url)?.record?.url
      ?? row.jobs.find(job => job.status === "published" && job.payload.extension?.phase === "published"
        && !job.payload.extension.deletionRetired && !jobArchived(job, row) && !job.record?.deletedAt)?.payload.extension?.noteUrl
      ?? null;
  }
  return [...rows.values()].sort((a, b) => lastTouched(b) - lastTouched(a));
}

/** 这次尝试产出的记录已被删除 —— 与发布助手同一个判据(见 `ExtensionPublishPanel` 的 `archived`) */
function jobArchived(job: PublishJob, row: LedgerRow): boolean {
  return !!job.record?.deletedAt || !!job.publishRecordId
    && row.records.some((item) => item.record.id === job.publishRecordId && !!item.record.deletedAt);
}

const fmtTime = (value: number | null) => (value ? new Date(value).toLocaleString("zh-CN") : "—");

/** 链接检查的结论 → 文案与配色。四种状态各有各的说法,别混(见 publishLinkStatus 的注释) */
function linkView(status: PublishLinkStatus | undefined): { text: string; className: string } | null {
  switch (status) {
    case "active": return { text: "✓ 可访问", className: "text-emerald-600" };
    case "broken": return { text: "✗ 链接失效", className: "text-red-600" };
    // 这个渠道**根本探不出来**(小红书:连官网首页 HEAD 都 404)——请求都没发,别让它看起来像「查过了」
    case "unverifiable": return { text: "— 需自行打开确认", className: "text-muted-foreground" };
    // 探了但平台不给结论(知乎实测一律 403 反爬,或网络抖动)→ 到浏览器里核对
    case "unknown": return { text: "? 平台不给答案，需浏览器核对", className: "text-amber-600" };
    default: return null;
  }
}

export default function PublishQueue({ initialTaskId, onAdjustContent, onOpenTasks, onOpenTask }: { onOpenTasks?:()=>void; initialTaskId?: string; onOpenTask?: (taskId: string) => void; onAdjustContent?: (target:{taskId:string;variantId?:string;profileId:string})=>void } = {}) {
  const [jobs, setJobs] = useState<PublishJob[]>([]);
  const [overview, setOverview] = useState<PublishOverviewItem[]>([]);
  const [loading, setLoading] = useState<LoadState>("loading");
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [targetTaskId, setTargetTaskId] = useState(initialTaskId ?? null);
  const [channelFilter, setChannelFilter] = useState<string>("all");
  const [tab, setTab] = useState<FilterTab["key"]>("all");
  const [banner, setBanner] = useState<BannerState | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>(initialTaskId ? { [initialTaskId]: true } : {});
  /**
   * 「当前这一条」—— 展开哪一行,就把它报给就地对话(docs/43 §2.4)。
   *
   * 用单独一个 id 而不是从 `expanded` 里推:可以同时展开好几行,那时「这条」指谁就说不清了。
   * **最后展开的那一条**是唯一有依据的答案(用户刚点开它),收起时立刻清掉。
   */
  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(initialTaskId ?? null);
  /** taskId → 该任务各条记录的链接检查结果 */
  const [linkChecks, setLinkChecks] = useState<Record<string, { id: string; url: string; status: PublishLinkStatus }[]>>({});
  const [linkBusy, setLinkBusy] = useState<string | null>(null);
  /**
   * 插件在线状态与本档案的账号 —— 「核对链接」两样都要:核对是**插件在浏览器里读页面**,
   * 读之前得指名读哪个账号(账号从最新一次尝试上取,手动补录的记录没有尝试,见 `captureLink`)。
   */
  const [connected, setConnected] = useState(false);
  const [accounts, setAccounts] = useState<MediaAccount[]>([]);
  const [captureBusy, setCaptureBusy] = useState<string | null>(null);
  /** jobId → 正在等插件回话的取消请求 */
  const [cancelBusy, setCancelBusy] = useState<string | null>(null);
  /** 正在勾选「我已在<平台>删除」的那条记录(两步确认的第一步) */
  const [confirmingDeletedId, setConfirmingDeletedId] = useState<string | null>(null);
  const [deletionBusy, setDeletionBusy] = useState(false);
  /** 读回来等用户拍板的那一篇(可能替换旧作品 / 标题与方案不一致)。**确认前不落库**。 */
  const [pending, setPending] = useState<{ taskId: string; confirm: PublishedNoteConfirmation } | null>(null);
  /**
   * jobId → 笔记 URL。只由本次会话收到的 job-success 事件填充。
   *
   * **常驻来源是服务端 join 出来的 `job.record.url`**(刷新页面也在,见 docs/41 §6),
   * 这份会话值补的是「事件到下一次轮询(5 秒)」之间的空档。
   * 注意别把它塞进 `publishRecordId` —— 那是个 id 字段,拿它当 href 会渲染出坏链接。
   */
  const [noteUrls, setNoteUrls] = useState<Record<string, string>>({});
  /**
   * 正在等插件回报的那一行(记的是点下去时的 `updatedAt`)。
   *
   * **不能拿 `resumeExtension` 的 promise 当终点**:那个 promise 只等到「指令发出去」
   * 就返回了(插件是收到指令才开始跑,几十秒后才回报)。所以按钮秒变回可点,第二次点就撞上
   * 「插件正在执行上一次核对」(2026-09-23 实机)。盯的是**插件回报**这件事本身:行里的
   * `updatedAt` 一动就说明它回报过了,核对才算完。
   */
  const [checking, setChecking] = useState<{ id: string; since: number } | null>(null);
  const [copiedTaskId, setCopiedTaskId] = useState<string | null>(null);

  const copyJobPayload = useCallback(async (row: LedgerRow, job: PublishJob) => {
    const text = formatPublishCopy({
      title: job.payload.title || row.title,
      body: job.payload.body,
      hashtags: job.payload.hashtags,
      utmLink: job.payload.utmLink,
    });
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedTaskId(row.taskId);
      window.setTimeout(() => {
        setCopiedTaskId((cur) => (cur === row.taskId ? null : cur));
      }, 2200);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const [nextJobs, nextOverview] = await Promise.all([
        window.gravity.publish.listJobs() as Promise<PublishJob[]>,
        window.gravity.publish.overview() as Promise<PublishOverviewItem[]>,
      ]);
      setJobs(nextJobs);
      setOverview(nextOverview);
      setLoading("ready");
    } catch {
      setLoading("error");
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { void load(); }, 5000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    let disposed = false;
    const refresh = () => {
      void window.gravity.collection.status()
        .then((s) => { if (!disposed) setConnected(s.collectionBrowser === "embedded" || !!s.online); })
        .catch(() => { if (!disposed) setConnected(false); });
      void window.gravity.accounts.list()
        .then((list) => { if (!disposed) setAccounts(list as MediaAccount[]); })
        .catch(() => {});
    };
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => { disposed = true; clearInterval(timer); };
  }, []);

  useEffect(() => {
    const off = window.gravity.publish.subscribe((evt: unknown) => {
      const e = asPublishEvent(evt);
      if (!e) return;
      switch (e.type) {
        case "job-queued":
          void load();
          break;
        case "job-started":
        case "job-progress":
          setJobs((prev) =>
            prev.map((j) =>
              j.id === e.jobId
                ? {
                    ...j,
                    status: "status" in e && typeof e.status === "string"
                      ? (e.status as PublishJob["status"])
                      : j.status,
                  }
                : j,
            ),
          );
          break;
        case "job-success":
          // 会话里先存一份刚发出的 URL:常驻来源是服务端 join 出来的 `job.record.url`,
          // 但它要等下一次轮询才到(见上面 `noteUrls` 的注释)。
          setNoteUrls((prev) => ({ ...prev, [e.jobId]: e.noteUrl }));
          setJobs((prev) =>
            prev.map((j) =>
              j.id === e.jobId
                ? { ...j, status: "published", finishedAt: Date.now() }
                : j,
            ),
          );
          break;
        case "job-failed":
          setJobs((prev) =>
            prev.map((j) =>
              j.id === e.jobId
                ? {
                    ...j,
                    status: e.willRetry ? "failed_retry" : "failed_abandoned",
                    finishedAt: Date.now(),
                    lastError: e.error,
                    attemptCount: j.attemptCount + 1,
                  }
                : j,
            ),
          );
          break;
        case "health-degraded":
          setBanner({
            kind: "health",
            message: `${e.accountId} 账号近 24h 曝光下跌 ${e.dropPct}%,疑似平台限流,建议暂停该账号自动发布`,
            noteUrl: e.noteUrl,
          });
          break;
        case "consent-needed":
          setBanner({ kind: "consent", message: e.message });
          break;
      }
    });
    return () => off();
  }, [load]);

  /**
   * 「核对结果」—— 让插件去平台上核对一遍,不重发。
   *
   * 这个按钮原先是一次**纯静默**的往返:插件要打开作品列表、逐条比对,几十秒后才回报,
   * 而回报的内容常常与原状态一字不差(同样的原因、同样的措辞)—— 用户看到的就是
   * 「点了没有反应」(2026-09-23 实机)。所以点完立刻给两样看得见的东西:按钮进入
   * 「核对中」、顶部说清已经发出去的请求是什么。真正的结果仍旧由插件回报后写进行里
   * (`payload.extension.message` / `updatedAt`)。
   */
  const checkReceipt = useCallback(async (job: PublishJob) => {
    setChecking({ id: job.id, since: job.payload.extension?.updatedAt ?? 0 });
    try {
      await (job.payload.extension?.submittedAt ? window.gravity.publish.inspectExtension(job.id) : window.gravity.publish.resumeExtension(job.id));
      setBanner({
        kind: "consent",
        message: job.payload.extension?.submittedAt ? `正在内置浏览器核对「${job.payload.title}」的发布结果（不会重发）。请保持 Gravity 窗口开启。` : `已恢复「${job.payload.title}」的发布流程，请等待内置浏览器回报。`,
      });
      await load();
    } catch (err) {
      // 报错就是这一趟没跑起来(没配对、上一次还在跑…),马上解锁 —— 不该让用户干等 90 秒
      setChecking(null);
      setBanner({ kind: "consent", message: err instanceof Error ? err.message : String(err) });
    }
  }, [load]);

  /** 插件回报了(或这一行没了)就解锁 */
  useEffect(() => {
    if (!checking) return;
    const job = jobs.find((j) => j.id === checking.id);
    if (!job || (job.payload.extension && job.payload.extension.updatedAt !== checking.since)) setChecking(null);
  }, [jobs, checking]);

  /**
   * 兜底解锁。
   *
   * 上面那条靠「插件回报」解锁,可插件可能断连、卡住、或者浏览器被关掉 —— 那时没人会回报,
   * 按钮就永远锁着。给一个上限(够跑完 12 次轮询 + 逐页加载),到点自己解开。
   */
  useEffect(() => {
    if (!checking) return;
    const timer = setTimeout(() => setChecking(null), 90_000);
    return () => clearTimeout(timer);
  }, [checking]);

  /**
   * 检查链接 —— **按任务**跑(它的所有记录),粒度正好对上「一行 = 一个任务」。
   *
   * 拿不准的一律 `unknown`/`unverifiable`,不猜:标成「失效」会让界面给出删除入口,
   * 而用户照着清理是不可逆的。
   */
  const checkLinks = useCallback(async (taskId: string) => {
    setLinkBusy(taskId);
    try {
      const results = await window.gravity.publish.checkLinks(taskId);
      setLinkChecks((prev) => ({ ...prev, [taskId]: results }));
    } catch (err) {
      setBanner({ kind: "consent", message: err instanceof Error ? err.message : String(err) });
    } finally {
      setLinkBusy(null);
    }
  }, []);

  /**
   * 核对链接 —— 让插件到浏览器里把「这条作品在不在、是哪一篇」读实。
   *
   * 与「检查链接」的分工:**检查**给结论(HEAD,平台能给的才给),**核对**用浏览器把结论问实。
   * 判据与确认流程与发布助手那套**同源**(见 `collection/publishedNote.ts`):读到的是另一篇、
   * 或标题与方案不一致时,**绝不替用户认**,停下来让他拍板。
   *
   * 账号从**最新一次尝试**上取(记录自己没有 `accountId`)。手动补录的作品没有尝试,
   * 那时只在「该渠道恰好只有一个账号」时才敢用 —— 多账号下猜错等于拿另一个号去核对。
   */
  const [recoveryTask, setRecoveryTask] = useState<string | null>(null);
  const [captureFailures, setCaptureFailures] = useState<Record<string, string>>({});
  const captureLink = useCallback(async (
    row: LedgerRow,
    confirm?: { replacesRecordId?: string; replacementConfirmed?: boolean; titleConfirmed?: boolean },
  ) => {
    const job = row.jobs[0];
    const live = row.records.find((item) => !item.record.deletedAt)?.record;
    const channelAccounts = accounts.filter((a) => a.channel === row.channel && !a.autoDisabled);
    const accountId = job?.accountId ?? channelAccounts.find(account => account.isDefault)?.id ?? (channelAccounts.length === 1 ? channelAccounts[0].id : "");
    const variantId = live?.variantId ?? job?.payload.variantId;
    if (!accountId || !variantId) {
      setBanner({ kind: "consent", message: "这条记录没有对应的发布任务或账号，没法核对；请到任务详情里核对。" });
      return;
    }
    // 没有有效记录、但有已删除的旧记录 → 这次读取要**关联替换**那一条(与发布助手同一判据)
    const replacesRecordId = !live ? row.records[0]?.record.id : undefined;
    setCaptureBusy(row.taskId);
    setBanner(null);
    try {
      const result = await window.gravity.publish.captureFromBrowser({
        taskId: row.taskId,
        accountId,
        variantId,
        ...(job && !jobArchived(job, row) && job.accountId === accountId ? { jobId: job.id } : {}),
        ...(replacesRecordId ? { replacesRecordId } : {}),
        ...confirm,
      });
      if (result.status === "needs_confirmation") {
        setPending({ taskId: row.taskId, confirm: result });
        return;
      }
      setPending(null);
      setCaptureFailures(prev => { const next = { ...prev }; delete next[row.taskId]; return next; });
      setBanner({
        kind: "consent",
        message: live && !confirm
          ? "已核对：浏览器中的作品与当前任务已保存的作品一致，未新增发布记录。"
          : (result as Extract<PublishedNoteCapture, { status: "saved" }>).message,
      });
      await load();
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "");
      setCaptureFailures(prev => ({ ...prev, [row.taskId]: message }));
      setBanner({ kind: "consent", message: `本次核对未通过：${message}。历史发布记录保留；如已在平台删除，请确认删除后退回待发布。` });
    } finally {
      setCaptureBusy(null);
    }
  }, [accounts, load]);

  /**
   * 取消这一趟发布。
   *
   * **只有还没点过发布的那一趟能取消** —— 提交不可逆,过了那一步说「已取消」是撒谎。
   * 能不能取消由**插件**判断(它才知道走到哪一步了),拒了就把原因原样给用户:
   * 那句「已经点过发布了,不能取消」比灰掉一个按钮有用得多。
   */
  const cancelPublish = useCallback(async (job: PublishJob) => {
    setCancelBusy(job.id);
    try {
      const result = await window.gravity.publish.cancelExtension(job.id);
      setBanner({
        kind: "consent",
        message: result.ok
          ? "已请求取消这一趟发布；页面会停在原地，结果会更新在这一行。"
          : `没能取消：${result.reason ?? "插件没有说明原因"}`,
      });
      await load();
    } catch (err) {
      setBanner({ kind: "consent", message: err instanceof Error ? err.message : String(err) });
    } finally {
      setCancelBusy(null);
    }
  }, [load]);

  /**
   * 确认「这条作品我已经在平台上删掉了」。
   *
   * **这是用户断言,不是探测结果** —— 链接检查代替不了它(小红书那条链路上定过):服务端从不
   * 核对平台,删没删由用户说了算。所以界面要求**两步**(先勾选再点确认),防误点。
   *
   * 不确认的后果是数据中心一直把它算作在发(2026-09-24 真机:平台上删了一篇,Gravity 里仍是两篇)。
   */
  const confirmDeleted = useCallback(async (recordId: string, retireTask: boolean) => {
    setDeletionBusy(true);
    try {
      await window.gravity.publish.confirmDeleted(recordId, { retireTask });
      setConfirmingDeletedId(null);
      await load();
    } catch (err) {
      setBanner({ kind: "consent", message: err instanceof Error ? err.message : String(err) });
    } finally {
      setDeletionBusy(false);
    }
  }, [load]);

  const removeJob = useCallback(async (job: PublishJob) => {
    if (!(await confirmDialog("删除这条发布任务？已发布的平台内容和数据回填不会被删除。"))) return;
    setDeletingId(job.id);
    try {
      await window.gravity.publish.removeJob(job.id);
      setJobs((prev) => prev.filter((item) => item.id !== job.id));
      setNoteUrls((prev) => {
        const next = { ...prev };
        delete next[job.id];
        return next;
      });
    } catch (err) {
      setBanner({
        kind: "consent",
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDeletingId(null);
    }
  }, []);

  const allRows = useMemo(() => buildRows(jobs, overview).map(row =>
    captureFailures[row.taskId] && !row.archived ? { ...row, state: "needs_action" as const } : row
  ), [jobs, overview, captureFailures]);
  const statusFiltered = useMemo(() => {
    const filter = TABS.find((t) => t.key === tab);
    if (filter?.today) {
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      return allRows.filter((row) => lastTouched(row) >= start.getTime());
    }
    if (filter?.states) return allRows.filter((row) => filter.states!.includes(row.state));
    return allRows;
  }, [allRows, tab]);

  const filtered = useMemo(() => statusFiltered.filter(row =>
    (!targetTaskId || row.taskId === targetTaskId) &&
    (channelFilter === "all" || row.channel === channelFilter) &&
    (!query.trim() || `${row.title} ${row.taskId} ${row.linkedUrl ?? ""}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  ), [statusFiltered, query, channelFilter, targetTaskId]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / LEDGER_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filtered.slice((currentPage - 1) * LEDGER_PAGE_SIZE, currentPage * LEDGER_PAGE_SIZE);
  useEffect(() => { setPage(1); }, [tab, query, channelFilter, targetTaskId]);
  useEffect(() => { setPage(previous => Math.min(previous, pageCount)); }, [pageCount]);

  /** 展开的那一行就是「当前这一条」;它可能因筛选而不在列表里 —— 那时按没选中算 */
  const focusedRow = pageRows.find((row) => row.taskId === focusedTaskId);
  useReportSelection(
    focusedRow ? { kind: "task", id: focusedRow.taskId, label: focusedRow.title || focusedRow.taskId } : null,
  );

  /** 页签上的计数:一屏就知道「有几件事等着我」 */
  const counts = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return Object.fromEntries(TABS.map((t) => [
      t.key,
      t.today
        ? allRows.filter((row) => lastTouched(row) >= start.getTime()).length
        : t.states
          ? allRows.filter((row) => t.states!.includes(row.state)).length
          : allRows.length,
    ]));
  }, [allRows]);

  return (
    <div className="gravity-ledger-page gravity-content-page mx-auto max-w-[1540px] px-8 py-10 space-y-4">
      <div>
        <h1 className="text-xl font-bold">发布台账</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          从排队到发布，每篇内容的状态、作品链接与发布历程都在这里。
        </p>
      </div>

      <PublishControl/>
      <WorkspaceMetrics items={[
        { label: "登记内容", value: loading !== "ready" ? "—" : counts.all, note: "每篇内容独立记录", icon: <FileText className="size-4" /> },
        { label: "已发布", value: loading !== "ready" ? "—" : counts.done, note: "发布状态已确认", icon: <CheckCircle2 className="size-4" /> },
        { label: "待我处理", value: loading !== "ready" ? "—" : counts.needs_action, note: "查看具体原因后继续", icon: <AlertCircle className="size-4" /> },
        { label: "进行中", value: loading !== "ready" ? "—" : counts.in_flight, note: "准备、上传或提交中", icon: <Clock className="size-4" /> },
      ]} />

      {banner && (
        <div
          className={`flex items-start justify-between gap-2 rounded-md border p-2.5 text-xs ${
            banner.kind === "health"
              ? "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/35 dark:bg-amber-950/40 dark:text-amber-200"
              : "border-violet-200 bg-violet-50 text-violet-900"
          }`}
        >
          <div className="flex items-start gap-2">
            <Activity className="mt-0.5 size-3.5 shrink-0" />
            <div>
              <div>{banner.message}</div>
              {banner.noteUrl && (
                <a
                  href={banner.noteUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-flex items-center gap-1 underline"
                >
                  <ExternalLink className="size-3" /> 查看笔记
                </a>
              )}
            </div>
          </div>
          <button
            onClick={() => setBanner(null)}
            className="ml-2 shrink-0 text-muted-foreground hover:text-foreground"
            aria-label="关闭横幅"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      <section className="gravity-ledger-controls">
        <div className="gravity-ledger-controls-heading"><div><span className="gravity-page-eyebrow">PUBLISHING LEDGER</span><h2>每篇作品，有迹可循</h2></div><span className="gravity-ledger-connection"><i data-connected={connected}/>{connected ? "采集浏览器就绪" : "浏览器插件未连接"}</span></div>
        <div className="gravity-ledger-toolbar"><div className="gravity-ledger-tabs" aria-label="发布状态筛选">{TABS.map(t => <button type="button" key={t.key} aria-pressed={tab === t.key} onClick={() => setTab(t.key)}>{t.label}<span>{loading === "ready" ? counts[t.key] : "—"}</span></button>)}</div>
        <div className="gravity-ledger-filters"><label className="gravity-ledger-search"><Search size={17}/><span className="sr-only">搜索内容标题、编号或链接</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索标题、编号或链接"/></label><label><span className="sr-only">筛选发布渠道</span><select value={channelFilter} onChange={event => setChannelFilter(event.target.value)}><option value="all">全部渠道</option>{Object.entries(CHANNEL_LABELS).map(([channel, label]) => <option key={channel} value={channel}>{label}</option>)}</select></label></div></div>
      </section>

      {targetTaskId && <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground"><span>当前仅显示所选任务的发布记录</span><Button variant="link" size="sm" onClick={() => setTargetTaskId(null)}>查看全部任务</Button></div>}

      {loading === "loading" ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            加载中…
          </CardContent>
        </Card>
      ) : loading === "error" ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-destructive">
            <p>发布记录暂时无法读取，已有投稿状态尚未核对。</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={()=>{setLoading("loading");void load();}}>重新读取记录</Button>
          </CardContent>
        </Card>
      ) : filtered.length === 0 ? (
        allRows.length > 0 ? (
          <EmptyStateCard
            icon={<Search className="size-5" />}
            eyebrow="FILTERED LEDGER"
            title="没有符合筛选条件的内容"
            description="可以清除筛选，查看其他发布记录。"
            primaryAction={{
              label: "清除筛选，查看全部",
              onClick: () => {
                setQuery('');
                setChannelFilter('all');
                setTab('all');
                setTargetTaskId(null);
              },
            }}
          />
        ) : (
          <EmptyStateCard
            icon={<Send className="size-5" />}
            eyebrow="PUBLISHING LEDGER"
            title="这里还没有内容"
            description="先打开一条任务，在「发布」步骤核对账号、文案与素材。提交后，这里会显示进度；已手动发布的作品也可在任务内补录链接。"
            hints={["选择任务核对文案与封面", "提交发布或手动补录链接", "统一追踪审核与作品状态"]}
            primaryAction={onOpenTasks ? { label: "打开任务准备发布", onClick: onOpenTasks } : undefined}
          />
        )
      ) : (
        <Card className="gravity-ledger-table-card">
          <div className="gravity-ledger-table-caption"><strong>发布记录</strong><span>当前 {filtered.length} 篇 · 展开内容查看记录与尝试</span></div>
          <div className="gravity-ledger-table-scroll">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2 font-medium">内容</th>
                  <th className="px-3 py-2 font-medium">平台</th>
                  <th className="px-3 py-2 font-medium">状态</th>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">计划 · 实际</th>
                  <th className="px-3 py-2 font-medium">链接</th>
                  <th className="px-4 py-2 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => {
                  const open = !!expanded[row.taskId];
                  const latestRecord = currentItem(row.records);
                  const check = latestRecord
                    ? linkChecks[row.taskId]?.find((r) => r.id === latestRecord.record.id)
                    : undefined;
                  const view = linkView(check?.status);
                  const liveJob = row.jobs[0];
                  const receiptJob = row.jobs.find(job => job.payload.extension?.submittedAt
                    && !job.payload.extension.deletionRetired && !jobArchived(job, row) && !job.record?.deletedAt);
                  const needsRecovery = !receiptJob && !!liveJob && !row.linkedUrl && !row.records.some(item => !item.record.deletedAt) && !jobArchived(liveJob, row) && !liveJob.payload.extension?.deletionRetired && liveJob.status !== "published" && (!!liveJob.payload.extension || liveJob.status === "waiting_user_action");
                  const latestUrl = row.linkedUrl ?? (!row.archived && liveJob ? noteUrls[liveJob.id] : undefined);
                  const channelAccounts = accounts.filter((a) => a.channel === row.channel && !a.autoDisabled);
                  const simulated = latestRecord?.record.url?.startsWith("https://example.invalid/gravity-demo/") ?? false;
                  const canCapture = !simulated && connected && (!!liveJob || channelAccounts.length === 1);
                  const captureReason = simulated ? "演示作品未在平台发布" : !connected
                    ? "插件未连接，请先在数据中心完成配对"
                    : channelAccounts.length !== 1 && !liveJob
                      ? `这条是手动补录的记录，该渠道有多个账号，没法确定用哪个核对`
                      : "";
                  const showPending = pending?.taskId === row.taskId;
                  return (
                    <Fragment key={row.taskId}>
                      <tr className={`gravity-ledger-main-row ${open ? "is-expanded" : ""}`}>
                        <td className="px-4 py-2.5">
                          <div className="flex items-start gap-1.5">
                            <button
                              onClick={() => {
                                setExpanded((prev) => ({ ...prev, [row.taskId]: !open }));
                                // 展开 = 成为「当前这一条」;收起 = 不再是(不留一个看不见的选中)
                                setFocusedTaskId(open ? null : row.taskId);
                              }}
                              aria-expanded={open}
                              aria-label={`${open ? "收起" : "展开"} ${row.title || row.taskId}`}
                              className="gravity-ledger-expand"
                            >
                              {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                            </button>
                            <div className="min-w-0">
                              <div className="gravity-ledger-title">{row.title || "（未命名内容）"}</div>
                              <div className="mt-0.5 text-[10px] text-muted-foreground tabular-nums">
                                编号 {row.taskId.slice(-6)} · {row.records.length} 条记录 · {row.jobs.length} 次尝试
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="gravity-ledger-channel"><ChannelIcon channel={row.channel} size={27}/>{CHANNEL_LABELS[row.channel] ?? row.channel}</span>
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge variant="outline" data-state={row.state} className="gravity-ledger-status">
                            {row.archived ? (latestRecord?.task?.status === "skipped" ? "已结束" : "待重发") : captureFailures[row.taskId] ? "核对未通过" : PUBLISH_DISPLAY_LABELS[row.state]}
                          </Badge>
                          {liveJob?.lastError && (
                            <div
                              className="mt-2 max-w-[280px] whitespace-normal break-words text-xs leading-relaxed text-muted-foreground"
                              title={liveJob.lastError}
                            >
                              {liveJob.lastError}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted-foreground tabular-nums">
                          <div className="gravity-ledger-time"><span>计划</span>{row.plannedAt == null && latestRecord?.task?.date ? latestRecord.task.date : fmtTime(row.plannedAt)}</div>
                          <div className="gravity-ledger-time"><span>实际</span>{fmtTime(row.finishedAt ?? latestRecord?.record.publishedAt ?? null)}</div>
                        </td>
                        <td className="px-3 py-2.5 text-xs">
                          {simulated ? <span>本地演示</span> : latestUrl ? (
                            <a
                              href={latestUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex max-w-[220px] items-center gap-1 truncate text-violet-700 hover:underline"
                            >
                              <ExternalLink className="size-3 shrink-0" /> 查看作品
                            </a>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                          {view && <div className={`mt-0.5 ${view.className}`}>{view.text}</div>}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {onOpenTask && <Button size="sm" variant="outline" aria-label={`打开作品：${row.title}`} onClick={() => onOpenTask(row.taskId)}>打开作品</Button>}
                            {liveJob && (liveJob.payload.title || liveJob.payload.body || liveJob.payload.hashtags?.length) && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                aria-label={`复制文案：${row.title}`}
                                title="一键复制完整发帖文案（标题 + 正文 + #话题标签）"
                                onClick={() => void copyJobPayload(row, liveJob)}
                              >
                                {copiedTaskId === row.taskId ? (
                                  <>
                                    <Check className="mr-1 size-3.5 text-emerald-600" />
                                    已复制
                                  </>
                                ) : (
                                  <>
                                    <Copy className="mr-1 size-3.5" />
                                    复制文案
                                  </>
                                )}
                              </Button>
                            )}
                            {onAdjustContent && liveJob && (row.state === "needs_action" || row.state === "failed") && <Button size="sm" variant="outline" className="border-primary/50 bg-accent text-foreground" aria-label={`去调整内容：${row.title}`} onClick={()=>onAdjustContent({taskId:row.taskId,variantId:liveJob.payload.variantId,profileId:liveJob.profileId})}><PencilLine className="mr-1.5 size-4"/>去调整内容</Button>}
                            {!simulated && row.records.length > 0 && <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              disabled={linkBusy === row.taskId || row.records.length === 0}
                              title={row.records.length === 0 ? "还没有发布记录可检查" : "对这条任务的每条记录做一次链接检查（平台可能给不出结论）"}
                              onClick={() => void checkLinks(row.taskId)}
                            >
                              {linkBusy === row.taskId ? "检查中…" : "检查链接"}
                            </Button>}
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-xs"
                              disabled={captureBusy === row.taskId || !!checking || !canCapture}
                              title={captureReason || "在采集浏览器中核对作品链接"}
                              onClick={() => {
                                if (receiptJob) { void checkReceipt(receiptJob); return; }
                                if (needsRecovery) {
                                  setExpanded(previous => ({ ...previous, [row.taskId]: true }));
                                  setRecoveryTask(row.taskId);
                                  setBanner({ kind: "consent", message: liveJob.payload.extension
                                    ? "尚未收到这次任务的提交回执。请查看展开的投稿进度与提示；如果已在平台手动发布，请打开该作品详情页后使用下方读取入口核对。此次操作不会重新提交。"
                                    : "尚未确认这次任务是否发布成功。请核对原账号作品列表，并在下方补录作品链接或确认未发布。此次操作不会重新提交。" });
                                  return;
                                }
                                void captureLink(row);
                              }}
                            >
                              {captureBusy === row.taskId || checking?.id === receiptJob?.id && !!checking ? "核对中…" : "核对发布结果"}
                            </Button>
                          </div>
                          {captureReason && <div role="status" className="mt-1 text-right text-[10px] text-amber-700">暂不能核对：{captureReason}</div>}
                        </td>
                      </tr>

                      {showPending && pending && (
                        <tr className="border-b border-border bg-amber-50/60">
                          <td colSpan={6} className="px-4 py-2.5">
                            <div role="alert" className="space-y-1 text-xs">
                              <p className="font-medium">
                                读到的是「{pending.confirm.noteTitle}」
                                <a className="ml-2 break-all font-normal text-muted-foreground underline" href={pending.confirm.noteUrl} target="_blank" rel="noreferrer">
                                  {pending.confirm.noteUrl}
                                </a>
                              </p>
                              {pending.confirm.replacesRecordId && (
                                <p className="text-amber-700">
                                  这条将替换同一任务下已登记的那条：
                                  <span className="break-all">{pending.confirm.previousUrl}</span>
                                  {pending.confirm.previousPublishedAt ? `（${new Date(pending.confirm.previousPublishedAt).toLocaleString("zh-CN")} 发布）` : ""}
                                  。请确认你已在{CHANNEL_LABELS[row.channel] ?? row.channel}删除它。
                                </p>
                              )}
                              {pending.confirm.titleMismatch && (
                                <p className="text-amber-700">作品标题与当前方案标题不一致（方案：「{pending.confirm.expectedTitle}」）。</p>
                              )}
                              <div className="flex gap-2 pt-1">
                                <Button
                                  size="sm"
                                  className="h-7 px-2 text-xs"
                                  disabled={captureBusy === row.taskId}
                                  onClick={() => void captureLink(row, {
                                    replacesRecordId: pending.confirm.replacesRecordId ?? undefined,
                                    replacementConfirmed: !!pending.confirm.replacesRecordId,
                                    titleConfirmed: pending.confirm.titleMismatch,
                                  })}
                                >
                                  确认并保存
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-xs"
                                  disabled={captureBusy === row.taskId}
                                  onClick={() => setPending(null)}
                                >
                                  取消
                                </Button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}

                      {open && row.records.map((item) => {
                        const recordCheck = linkChecks[row.taskId]?.find((r) => r.id === item.record.id);
                        const recordView = linkView(recordCheck?.status);
                        return (
                          <tr key={item.record.id} className="border-b border-border/50 bg-muted/10 text-xs">
                            <td className="py-1.5 pl-10 pr-3" colSpan={3}>
                              <a className="break-all text-violet-700 hover:underline" href={item.record.url} target="_blank" rel="noreferrer">
                                {item.record.url}
                              </a>
                              {item.record.deletedAt && (
                                <span className="ml-2 whitespace-nowrap text-amber-700">
                                  {/* 判据收敛到 core 的 `isSuperseded`:「被新的顶掉」还是「用户自己删的」
                                      是两个问题,台账与数据中心原先各写一份,口径漂过(docs/42)。
                                      注意保留 whitespace-nowrap —— 台账那一列不该换行。 */}
                                  {isSuperseded(item.record, row.records.map((r) => r.record)) ? "已替换" : "已删除"}
                                </span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3 py-1.5 text-muted-foreground tabular-nums">{fmtTime(item.record.publishedAt)}</td>
                            <td className="px-3 py-1.5" colSpan={2}>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                {recordView && <span className={recordView.className}>{recordView.text}</span>}
                                {/* 「我已在<平台>删除」是**用户断言**:服务端从不核对平台,删没删由用户说了算。
                                    两步(先勾选再点确认)是为了防误点 —— 它会让这条记录不再计入在发作品 */}
                                {!item.record.deletedAt && (
                                  <span className="inline-flex items-center gap-1.5">
                                    <label className="inline-flex cursor-pointer items-center gap-1 text-muted-foreground">
                                      <input
                                        type="checkbox"
                                        checked={confirmingDeletedId === item.record.id}
                                        onChange={(e) => setConfirmingDeletedId(e.target.checked ? item.record.id : null)}
                                      />
                                      我已在{CHANNEL_LABELS[row.channel] ?? row.channel}删除
                                    </label>
                                    {/* 两种意图分开(2026-09-24, docs/41 §2.3):「稍后重发」只把记录拿掉、
                                        任务退回可发布;「不要了」连任务一起标已跳过 —— 否则它还能被再发一次 */}
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-6 px-2 text-[11px]"
                                      disabled={deletionBusy || confirmingDeletedId !== item.record.id}
                                      title="删掉之后还能再发这一条内容（任务退回可发布）"
                                      onClick={() => void confirmDeleted(item.record.id, false)}
                                    >
                                      删除，稍后重发
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-6 px-2 text-[11px] text-muted-foreground hover:text-destructive"
                                      disabled={deletionBusy || confirmingDeletedId !== item.record.id}
                                      title="连任务一起收尾：不再排期、不再入队，同一条内容以后不会再自动发出去"
                                      onClick={() => void confirmDeleted(item.record.id, true)}
                                    >
                                      删除，这篇不要了
                                    </Button>
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}

                      {open && row.jobs.map((job) => (
                        <Fragment key={job.id}><tr className="border-b border-border/50 bg-muted/5 text-xs">
                          <td className="py-1.5 pl-10 pr-3" colSpan={3}>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="text-muted-foreground tabular-nums">
                                尝试 {new Date(job.scheduledAt).toLocaleString("zh-CN")}
                              </span>
                              {/* 尝试这一层显示**调度器那份原始状态**(带颜色,一眼看出是失败还是已发布);
                                  任务那一层显示归一后的展示态 —— 两层说的不是同一件事,所以两个都留着 */}
                              <JobStatusBadge status={job.status} />
                              {job.payload.extension?.message && (
                                <span className="text-muted-foreground">{job.payload.extension.message}</span>
                              )}
                              {job.payload.extension?.submittedAt && (
                                <span className="text-muted-foreground tabular-nums">
                                  上次核对 {new Date(job.payload.extension.updatedAt).toLocaleTimeString("zh-CN")}
                                </span>
                              )}
                              {/* 这一次尝试产出的作品(服务端 join 出来的记录摘要)—— 一眼看出「哪一次发出去的是哪一篇」 */}
                              {job.record?.url && (
                                <a className="break-all text-violet-700 hover:underline" href={job.record.url} target="_blank" rel="noreferrer">
                                  {job.record.url}
                                </a>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-1.5" colSpan={2}>
                            {job.payload.extension && !job.payload.extension.submittedAt && !requiresVerification(job.payload.extension.message) && job.payload.extension.phase !== "published" && !job.payload.extension.deletionRetired && (
                              <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={checking?.id === job.id} onClick={() => void checkReceipt(job)}>
                                {checking?.id === job.id ? "核对中…" : job.payload.extension.submittedAt ? "核对结果" : job.payload.extension.deletionConfirmedAt ? "重新发布" : "继续发布"}
                              </Button>
                            )}
                            {/* 取消只在**还没点过发布**的几个阶段给出来(preparing/uploading/needs_action);
                                点了发布之后的那几个阶段,插件的回答只会是「不能取消」,那就不必摆一个按钮在那儿 */}
                            {job.payload.extension && !job.payload.extension.submittedAt
                              && ["preparing", "uploading", "needs_action"].includes(job.payload.extension.phase) && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                                disabled={cancelBusy === job.id}
                                title="停止这一趟发布（只能取消还没点过发布的那一趟）"
                                onClick={() => void cancelPublish(job)}
                              >
                                {cancelBusy === job.id ? "取消中…" : "取消这次发布"}
                              </Button>
                            )}
                            <VerificationRecovery key={`${job.id}:${job.payload.extension?.updatedAt}`} job={job} onDone={()=>void load()}/>
                            <ConfirmSubmittedDeletion key={job.payload.extension?.executionId ?? job.id} job={job} onConfirmed={() => { void load(); }} />
                            {!job.payload.extension && job.status === "failed_retry" && (
                              <RetryButton jobId={job.id} onRetry={() => void load()} />
                            )}
                          </td>
                          <td className="px-4 py-1.5 text-right">
                            <Button
                              size="icon"
                              variant="ghost"
                              disabled={deletingId === job.id || job.status === "uploading" || job.status === "platform_reviewing"}
                              onClick={() => void removeJob(job)}
                              aria-label={`删除发布任务 ${job.payload.title}`}
                              title={job.status === "uploading" || job.status === "platform_reviewing" ? "任务正在发布或平台审核中，暂时不能删除" : "删除发布任务"}
                              className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
                            >
                              {deletingId === job.id ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                            </Button>
                          </td>
                        </tr>
                        {recoveryTask === row.taskId && job === liveJob && job.payload.extension && !job.payload.extension.submittedAt && <tr><td colSpan={6} className="px-6 py-3"><Button size="sm" variant="outline" disabled={captureBusy === row.taskId} onClick={() => void captureLink(row)}>已手动发布，从作品详情页读取</Button></td></tr>}
                        {!job.payload.extension && job.status === "waiting_user_action" && <tr className="border-b border-border/50 bg-muted/5"><td colSpan={6} className="px-6 py-3"><details open={recoveryTask === row.taskId || undefined}><summary className="cursor-pointer text-xs text-muted-foreground">处理这条历史记录</summary><div className="pt-3"><AdapterRecovery key={`${job.id}:${recoveryTask === row.taskId}`} initialOpen={recoveryTask === row.taskId} job={job} onDone={() => void load()} /></div></details></td></tr>}
                        </Fragment>
                      ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <nav className="gravity-activity-pagination gravity-ledger-pagination" aria-label="发布记录分页">
            <span aria-live="polite">共 {filtered.length} 篇 · 第 {(currentPage - 1) * LEDGER_PAGE_SIZE + 1}–{Math.min(currentPage * LEDGER_PAGE_SIZE, filtered.length)} 篇 · 每页 {LEDGER_PAGE_SIZE} 篇</span>
            <div>
              <button type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>上一页</button>
              <label className="gravity-activity-page-select"><span className="sr-only">选择发布记录页码</span><select value={currentPage} onChange={event => setPage(Number(event.target.value))}>{Array.from({ length: pageCount }, (_, index) => <option key={index + 1} value={index + 1}>第 {index + 1} 页</option>)}</select><span>/ {pageCount} 页</span></label>
              <button type="button" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>下一页</button>
            </div>
          </nav>
        </Card>
      )}
    </div>
  );
}

function RetryButton({
  jobId,
  onRetry,
  label = "立即重试",
  delayMs = 30_000,
}: {
  jobId: string;
  onRetry: () => void;
  label?: string;
  /** 重新入队后多久才轮到它:失败重试留 30s 冷却,用户手动扫码后则立刻排 */
  delayMs?: number;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-7 px-2 text-xs"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await window.gravity.publish.updateJob(jobId, {
            status: "queued",
            lastError: null,
            scheduledAt: Date.now() + delayMs,
          });
          onRetry();
        } catch (err) {
          console.error("[gravity] 重试失败:", err);
        } finally {
          setBusy(false);
        }
      }}
    >
      {label}
    </Button>
  );
}
