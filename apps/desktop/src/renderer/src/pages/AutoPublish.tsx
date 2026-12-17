import { ScheduleActions } from '@/components/publish/PublishSchedule';
// 引力场 Gravity · 自动发布(docs/41 的拆页决定:策略与调度独立于发布台账)
//
// 两件事,原先一件埋在设置页、另一件根本没有:
//
// - **策略**:逐渠道的开关 + 风控闸门 + 知情同意(PRD §6),从 Settings 搬过来;
// - **调度**:哪些任务在等、**为什么还没发** —— 这一段是这一页存在的理由。调度器的判据
//   (能力位 / 开关 / 同意 / 顺延 / 还没到点)原先在界面上完全看不见:任务静静躺在队列里,
//   用户分不清是「在等」还是「这个渠道根本不会自动发」。

import { Fragment, useCallback, useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, ListOrdered, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import type { Channel, MediaAccount, PublishHoldKind, PublishJob, PublishOverviewItem } from "@gravity/core";
import {
  CHANNELS,
  CHANNEL_LABELS,
  formatConsentRecord,
  needsConsent,
  publishDisplayState,
  PUBLISH_DISPLAY_LABELS,
  publishHold,
  riskNoticeRef,
} from "@gravity/core";
// 能力位与渠道说明在子路径下(与 Settings 原先的写法一致)
import { unattendedExecutorOf } from "@gravity/core/platforms/registry";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConsentDialog } from "@/components/publish/ConsentDialog";
import ChannelIcon from "@/components/layout/ChannelIcon";

/**
 * 渠道 → settings 里**开关**的字段名。
 *
 * ⚠️ 必须与主进程 `autoPublishSettings.ts` 的 `AUTO_PUBLISH_KEYS` **一一对应** ——
 * 渲染层拿不到主进程模块。(这两张表原先在 Settings 里,搬页时一起搬过来,没有留第二份。)
 */
const ENABLED_FIELD: Record<Channel, string> = {
  xiaohongshu: "xhsEnabled",
  zhihu: "zhihuEnabled",
  bilibili: "bilibiliEnabled",
  douyin: "douyinEnabled",
};

/** 渠道 → 它的**同意记录**字段名。与主进程 `RISK_CONSENT_FIELD_BY_CHANNEL` 一一对应 */
const RISK_CONSENT_FIELD: Record<Channel, string> = {
  xiaohongshu: "riskConsentXhs",
  zhihu: "riskConsentZhihu",
  bilibili: "riskConsentBilibili",
  douyin: "riskConsentDouyin",
};

interface AutoPublishConfig {
  enabledByChannel: Record<string, boolean>;
  riskConsentByChannel: Record<string, { at: number; version: string | null } | null>;
  freqPerDay: number;
  humanizeMin: number;
  humanizeMax: number;
  consecutiveFailureThreshold: number;
  healthDropPct: number;
  /** 「前提不满足最多等多久」(小时);null = 没配,走默认的「等到计划当天结束」 */
  deadlineHoursByChannel: Record<string, number | null>;
}

/** 「为什么还没发」的说法 —— 判据在 core 的 `publishHold`,这里只负责措辞与颜色 */
const HOLD_VIEW: Record<PublishHoldKind, { text: string; className: string }> = {
  "channel-not-automatic": { text: "不会自动发：该渠道还没有无人值守发布（走「通过内置浏览器发布」，你在场确认）", className: "text-muted-foreground" },
  "channel-off": { text: "等开关：该渠道的自动发布没开", className: "text-amber-700" },
  "needs-consent": { text: "等你同意：《自动发布风险告知》还没签（或签的是旧版）", className: "text-amber-700" },
  "dispatch-error": { text: "派发受阻：请查看内容下方的具体原因", className: "text-amber-700" },
  rescheduled: { text: "今日频率已达上限，已顺延至次日", className: "text-amber-700" },
  waiting: { text: "还没到点", className: "text-muted-foreground" },
  // 说**我们真正知道的那件事**。§3.3 把这一档叫「等条件」,条件有三件(浏览器在、插件连着、
  // 登录态有效),而我们只测得到前两件 —— 笼统说「等条件」会让用户去查一个我们没查过的东西。
  "plugin-offline": { text: "等条件：请保持 Gravity 窗口打开，等待内置浏览器空闲", className: "text-amber-700" },
};
const READY_VIEW = { text: "下一轮就会发", className: "text-emerald-600" };

/**
 * 超时提示怎么说 —— 逐渠道各一套,但**绝大多数情况四个渠道是同一个值**(都没配)。
 * 四条并排写只会让人看不清,所以统一时说一句;真被改得不一样了才逐个列出来。
 */
function deadlineSummary(byChannel: Record<string, number | null> | undefined): string {
  const say = (h: number | null) => (h === null ? "到计划当天结束" : `到点后 ${h} 小时`);
  // 兜底到 `{}`:这个对象来自 IPC,老版本主进程不返回它。一个**显示用**的辅助函数
  // 不该因为少一个字段就把整页炸掉(React 里抛出去就是白屏)。
  const values = CHANNELS.map((c) => byChannel?.[c] ?? null);
  if (new Set(values).size === 1) return say(values[0]);
  return CHANNELS.map((c, i) => `${CHANNEL_LABELS[c]} ${say(values[i])}`).join("；");
}

export interface PublishJumpContext { taskId?: string; accountId?: string; settingsSection?: "services" | "models"; }
export type PublishJumpPage = "queue" | "settings" | "accounts";
export default function AutoPublish({ onNavigate }: { onNavigate?: (page: PublishJumpPage, context?: PublishJumpContext) => void }) {
  const [cfg, setCfg] = useState<AutoPublishConfig | null>(null);
  const [jobs, setJobs] = useState<PublishJob[]>([]);
  const groupedJobs = Array.from(jobs.reduce((groups, job) => {
    const key = `${job.profileId}:${job.taskId}`;
    const entries = groups.get(key) ?? [];
    entries.push(job); groups.set(key, entries); return groups;
  }, new Map<string, PublishJob[]>()).values()).map(entries => {
    const priority = (job: PublishJob) => ["uploading", "platform_reviewing"].includes(job.status) ? 0 : job.status === "queued" ? 1 : job.status === "failed_retry" ? 2 : 3;
    const sorted = [...entries].sort((a, b) => priority(a) - priority(b) || b.createdAt - a.createdAt || b.scheduledAt - a.scheduledAt);
    return { current: sorted[0], others: sorted.slice(1) };
  });
  const [accounts, setAccounts] = useState<MediaAccount[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  /** 插件连着且能发布 —— 判据与调度器同一个(`ExtensionPublisher.available()`),不在这里另写一份 */
  const [pluginAvailable, setPluginAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  /** null = 不显示;"consent" = 征求同意(会改状态);"view" = 只读回看(无副作用) */
  const [consentMode, setConsentMode] = useState<"consent" | "view" | null>(null);
  /** 正在征求意见的是**哪个渠道** —— 同意是逐平台的,只记「要开」会问错平台 */
  const [consentChannel, setConsentChannel] = useState<Channel | null>(null);

  const load = useCallback(async () => {
    const results = await Promise.allSettled([
      window.gravity.autoPublish.get() as Promise<AutoPublishConfig>,
      window.gravity.publish.listJobsByStatus(["queued", "uploading", "platform_reviewing", "failed_retry", "waiting_user_action", "published"]) as Promise<PublishJob[]>,
      window.gravity.accounts.list() as Promise<MediaAccount[]>,
      (window.gravity.publish.overview?.() ?? Promise.resolve([])) as Promise<PublishOverviewItem[]>,
    ]);
    const [configResult, jobsResult, accountsResult, recordsResult] = results;
    if (configResult.status === "fulfilled") setCfg(configResult.value);
    if (jobsResult.status === "fulfilled") {
      const all = jobsResult.value;
      const records = recordsResult.status === "fulfilled" ? recordsResult.value : [];
      setJobs(all.filter(job => job.status !== "published" && !(job.status === "waiting_user_action"
        && !job.payload.extension?.submittedAt
        && (records.some(({ record }) => !record.deletedAt && record.taskId === job.taskId && record.accountId === job.accountId && record.publishedAt > job.createdAt) || all.some(done => done.status === "published" && !!done.publishRecordId && !done.record?.deletedAt
          && !done.payload.extension?.deletionRetired && done.taskId === job.taskId
          && done.profileId === job.profileId && done.accountId === job.accountId && done.createdAt > job.createdAt)))));
    }
    if (accountsResult.status === "fulfilled") setAccounts(accountsResult.value);
    const labels = ["发布策略", "调度任务", "媒体账号", "作品记录"];
    setLoadError(results.flatMap((result, index) => result.status === "rejected"
      ? [`${labels[index]}读取失败：${result.reason instanceof Error ? result.reason.message : "请检查服务连接后重试"}`]
      : []).join("；"));
    setLoaded(true);
    // 单独拿、单独兜底:插件状态取不到时只该让「等条件」这一档失准,不该把整页的
    // 策略与队列一起清空(上面那个 catch 会把三样都变成空)。
    // 用 try 而不是 .catch():`collection` 整个拿不到时,`.status` 会在 Promise 之前就抛。
    try {
      setPluginAvailable((await window.gravity.collection.status()).publishReady);
    } catch {
      setPluginAvailable(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // 调度每 30 秒一轮(publisher.ts),这里 5 秒刷一次足够看清「卡在哪」
    const timer = setInterval(() => { void load(); }, 5000);
    return () => clearInterval(timer);
  }, [load]);

  async function toggleAutoPublish(channel: Channel, next: boolean) {
    if (next) {
      // 先记下是哪个渠道再弹同意:同意文案里带着渠道名,顺序反了会「问小红书、开知乎」
      setConsentChannel(channel);
      setConsentMode("consent");
    } else {
      await saveToggle(channel, false);
    }
  }

  async function saveToggle(channel: Channel, enabled: boolean) {
    setBusy(true);
    setMsg(null);
    try {
      await window.gravity.autoPublish.set({
        [ENABLED_FIELD[channel]]: enabled ? "1" : "0",
        // 启用时把知情同意落盘(时间 + **当时签的那一版**告知书)。
        // 停用不清除:同意的是「我知道风险」,不是「我现在开着」,关掉再开不必重签。
        ...(enabled
          ? { [RISK_CONSENT_FIELD[channel]]: formatConsentRecord(Date.now(), riskNoticeRef()) }
          : {}),
      });
      setCfg((prev) =>
        prev
          ? {
              ...prev,
              enabledByChannel: { ...prev.enabledByChannel, [channel]: enabled },
              riskConsentByChannel: {
                ...prev.riskConsentByChannel,
                [channel]: enabled
                  ? { at: Date.now(), version: riskNoticeRef() }
                  : (prev.riskConsentByChannel[channel] ?? null),
              },
            }
          : prev,
      );
      setMsg({ ok: true, text: `${enabled ? "已启用" : "已停用"}${CHANNEL_LABELS[channel]}自动发布` });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  const now = Date.now();

  return (
    <div className="gravity-content-page gravity-autopublish-redesign space-y-5">
      <div>
        <h1 className="text-xl font-bold">让安排，按计划发生</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          逐渠道决定「要不要无人值守发」，以及每条排队任务现在卡在哪一步。
        </p>
      </div>

      <div className="gravity-system-columns"><section className="gravity-execution-hero"><h2>你决定发什么，<br/>工具负责准时准备。</h2><p>先确认作品和账号，再把重复操作交给工具。每条任务的执行进展和平台回执分别保留。</p><ol className="gravity-publish-flow">{["确认内容", "确认账号", "安排时间", "执行与记录"].map((label,index) => <li key={label}><span>{String(index+1).padStart(2,"0")}</span><strong>{label}</strong></li>)}</ol></section><Card className="gravity-execution-environment"><CardHeader><CardTitle>执行环境</CardTitle></CardHeader><CardContent><dl>{[{label:"内置浏览器",value:loaded ? pluginAvailable ? "可执行" : "等待就绪" : "读取中"},{label:"已启用渠道",value:cfg ? Object.values(cfg.enabledByChannel).filter(Boolean).length : "—"},{label:"绑定账号",value:loaded ? accounts.length : "—"},{label:"未完成任务",value:loaded ? groupedJobs.length : "—"}].map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl><Button variant="outline" onClick={() => void load()}><RefreshCw size={17}/> 刷新执行状态</Button></CardContent></Card></div>
      <div className="gravity-automation-layout">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="size-4" /> 策略
            {cfg && (Object.values(cfg.enabledByChannel).some(Boolean)
              ? <Badge variant="success">已启用</Badge>
              : <Badge variant="secondary">未启用</Badge>)}
          </CardTitle>
          <CardDescription>
            按渠道开启自动发布。启用前需确认账号并同意风险告知；平台可能限流或封禁。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="auto-policy-channels">
            {CHANNELS.map((c) => {
              // 「有没有可用的无人值守执行器」——两条路(playwright / 插件)任一可用即算
              const automatic = unattendedExecutorOf(c) !== null;
              const on = cfg?.enabledByChannel[c] ?? false;
              const consent = cfg?.riskConsentByChannel[c] ?? null;
              return (
                <div key={c} className="auto-policy-channel" data-channel={c}>
                  <ChannelIcon channel={c} size={38} />
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{CHANNEL_LABELS[c]}</div>
                    <div className="auto-policy-channel-status">
                      {automatic ? on ? "自动发布已开启" : "自动发布已关闭" : "暂未开放自动发布"}
                    </div>
                    {automatic && <div className="auto-policy-consent" title={consent ? `确认于 ${new Date(consent.at).toLocaleDateString("zh-CN")}` : undefined}>{consent ? "已确认风险告知" : "开启时确认风险告知"}</div>}
                  </div>
                  {automatic ? (
                    <label className="relative inline-flex shrink-0 cursor-pointer items-center">
                      <input
                        type="checkbox"
                        id={`auto-publish-channel-${c}`}
                        checked={on}
                        onChange={(e) => void toggleAutoPublish(c, e.target.checked)}
                        disabled={busy}
                        aria-label={`启用${CHANNEL_LABELS[c]}自动发布`}
                        className="peer sr-only"
                      />
                      <div className="h-6 w-11 rounded-full border border-border bg-muted transition-colors peer-checked:border-violet-200 peer-checked:bg-primary-soft peer-disabled:opacity-50 peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2" />
                      <div className="pointer-events-none absolute left-0.5 top-0.5 size-5 rounded-full bg-foreground/40 transition-transform peer-checked:translate-x-5 peer-checked:bg-violet-600" />
                    </label>
                  ) : (
                    // 不能自动发的渠道**不给开关**:开关打开却没有实现,调度器会撞 stub、
                    // 累加失败,最后把账号 autoDisabled(registry.ts 里记着这条教训)
                    <span className="auto-policy-unavailable">辅助发布</span>
                  )}
                </div>
              );
            })}
          </div>

          {cfg && (
            <dl className="auto-policy-rules">
              <div><dt>发布节奏</dt><dd>每账号每天最多 {cfg.freqPerDay} 条 · 动作间隔 {(cfg.humanizeMin / 1000).toFixed(0)}–{(cfg.humanizeMax / 1000).toFixed(0)} 秒<small>超出日限额顺延至次日 9 点</small></dd></div>
              <div><dt>异常保护</dt><dd>连续失败 {cfg.consecutiveFailureThreshold} 次自动停用 · 数据下跌 {cfg.healthDropPct}% 提醒</dd></div>
              <div><dt>等待与恢复</dt><dd>{deadlineSummary(cfg.deadlineHoursByChannel)}<small>等待连接或登录；超时会标记，恢复后继续执行</small></dd></div>
            </dl>
          )}

          <div className="flex gap-2">
            {/* 「查看」走只读模式:与「重新同意」共用一个弹窗时,点「同意并继续」会把自动发布
                重新打开并刷新同意时间戳 —— 「看一下」被反向执行成「重新同意并启用」(评审 #180 M7) */}
            <Button variant="outline" size="sm" onClick={() => setConsentMode("view")} disabled={!cfg}>
              查看完整风险告知
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void load()}>
              <RefreshCw className="mr-1 size-3.5" /> 刷新策略
            </Button>
          </div>

          {msg && (
            <div className="flex items-center gap-1.5 text-sm">
              {msg.ok ? <CheckCircle2 className="size-4 text-emerald-600" /> : <XCircle className="size-4 text-destructive" />}
              <span className={msg.ok ? "text-emerald-700" : "text-destructive"}>{msg.text}</span>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ListOrdered className="size-4" /> 调度
            {jobs.length > 0 && <Badge variant="outline">{groupedJobs.length} 个任务 · {jobs.length} 条发布记录</Badge>}
          </CardTitle>
          <CardDescription>
            同一任务合并展示，当前执行或排期优先，其他发布记录可展开查看。每 5 秒刷新一次。
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loadError && <div role="alert" className="mb-3 text-sm text-destructive">
            <p>{loadError}</p>
            <Button variant="outline" size="sm" className="mt-2" onClick={() => void load()}>重新读取</Button>
          </div>}
          {!loaded ? <p role="status" className="py-6 text-center text-sm text-muted-foreground">正在读取调度任务…</p> : jobs.length === 0 && !loadError ? (
            <div className="py-6 text-center text-xs text-muted-foreground">
              暂无未完成的发布任务。去「内容审核中心」选择账号并确认入队；仅标记为待发布的内容不会自动入队。
            </div>
          ) : jobs.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 font-medium">内容</th>
                    <th className="px-3 py-2 font-medium">渠道</th>
                    <th className="px-3 py-2 font-medium">计划时刻</th>
                    <th className="px-3 py-2 font-medium">现在卡在哪</th>
                  </tr>
                </thead>
                <tbody>
                  {groupedJobs.map(({ current: job, others }) => {
                    const account = accounts.find((a) => a.id === job.accountId);
                    const hold = publishHold(job, {
                      channelEnabled: cfg?.enabledByChannel[job.channel] ?? false,
                      // 同意是**逐账号**的事实,账号列表拿不到时保守当作「还缺」——
                      // 宁可说「等你同意」也不要说「下一轮就发」然后不发
                      accountNeedsConsent: account ? needsConsent(account) : true,
                      pluginAvailable,
                      now,
                    });
                    const state = publishDisplayState(job);
                    const view = state === "queued"
                      ? hold === "channel-not-automatic" ? HOLD_VIEW[hold] : !cfg || !account
                        ? { text: "无法确认发布条件，请检查策略与账号", className: "text-amber-700" }
                        : hold ? HOLD_VIEW[hold] : READY_VIEW
                      : state === "needs_action"
                        ? { text: "等待人工处理：请到发布台账查看原因并继续", className: "text-amber-700" }
                        : job.status === "failed_retry"
                          ? { text: "等待重试：请到发布台账查看重试安排", className: "text-amber-700" }
                          : { text: state === "platform_reviewing" ? "已提交平台，等待审核结果" : PUBLISH_DISPLAY_LABELS[state], className: "text-muted-foreground" };
                    const action = state === "queued" && hold === "channel-off"
                      ? {label:"查看渠道策略",run:()=>{const input=document.getElementById(`auto-publish-channel-${job.channel}`);input?.scrollIntoView({block:"center",behavior:"instant"});input?.focus();}}
                      : state === "queued" && (!cfg || hold === "plugin-offline")
                        ? {label:"检查本地连接",run:()=>onNavigate?.("settings",{settingsSection:"services"})}
                        : state === "queued" && (!account || hold === "needs-consent")
                          ? {label:"查看账号授权",run:()=>onNavigate?.("accounts",{accountId:account?.id})}
                          : {label:state === "platform_reviewing" ? "查看审核结果" : state === "needs_action" ? "去处理" : job.status === "failed_retry" ? "查看重试安排" : "查看发布任务",run:()=>onNavigate?.("queue",{taskId:job.taskId})};
                    return (
                      <Fragment key={`${job.profileId}:${job.taskId}`}><tr className="border-b border-border last:border-b-0 align-top">
                        <td className="py-2">
                          <div className="line-clamp-1 font-medium">{job.payload.title}</div>
                          <div className="mt-0.5 text-[10px] text-muted-foreground">
                            {account ? account.displayName : "账号已不在当前档案"} · 尝试 {job.attemptCount} 次
                            {job.lastError || job.payload.extension?.message ? ` · ${job.lastError || job.payload.extension?.message}` : ""}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <span className="inline-flex items-center gap-2 whitespace-nowrap text-xs font-medium">
                            <span aria-hidden="true"><ChannelIcon channel={job.channel} size={24} /></span>
                            {CHANNEL_LABELS[job.channel] ?? job.channel}
                          </span>
                        </td>
                        <td className="min-w-48 px-3 py-2 text-xs text-muted-foreground tabular-nums">
                          {new Date(job.scheduledAt).toLocaleString("zh-CN")}
                          {job.status==='queued'&&!job.payload.extension&&!job.startedAt&&!job.publishRecordId&&<ScheduleActions id={job.id} at={job.scheduledAt} onChanged={load}/>}
                        </td>
                        <td className={`px-3 py-2 text-xs ${view.className}`}><p>{view.text}</p>{onNavigate && <Button variant="link" size="sm" className="mt-1 h-auto px-0 py-1 text-xs" aria-label={`${action.label}：${job.payload.title}`} onClick={action.run}>{action.label}<ArrowRight aria-hidden="true" className="ml-1 size-3" /></Button>}</td>
                      </tr>
                      {others.length > 0 && <tr><td colSpan={4} className="pb-4">
                        <details className="rounded-lg border border-border bg-muted/20 px-4 py-3">
                          <summary className="cursor-pointer text-sm text-muted-foreground">本任务其他发布记录 · {others.length} 条{others.some(item => item.status === "waiting_user_action") ? " · 含待处理记录" : ""}</summary>
                          <p className="mt-2 text-xs text-muted-foreground">这些是同一任务的不同发布记录；新排期不会自动取消旧记录或确认旧投稿结果。</p>
                          <ul className="mt-3 space-y-3">{others.map(item => <li key={item.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-border pt-3">
                            <div className="min-w-0 flex-1"><p className="text-sm font-medium">{item.payload.title}</p><p className="mt-1 text-xs text-muted-foreground">{CHANNEL_LABELS[item.channel]} · {accounts.find(account => account.id === item.accountId)?.displayName ?? "账号不可用"} · {new Date(item.scheduledAt).toLocaleString("zh-CN")} · {PUBLISH_DISPLAY_LABELS[publishDisplayState(item)]}</p>{item.lastError && <p className="mt-1 break-words text-xs text-muted-foreground">{item.lastError}</p>}</div>
                            <div className="flex flex-wrap gap-2">{item.status === "queued" && !item.payload.extension && !item.startedAt && !item.publishRecordId && <ScheduleActions id={item.id} at={item.scheduledAt} onChanged={load}/>}{onNavigate && <Button size="sm" variant="outline" onClick={() => onNavigate("queue", { taskId: item.taskId })}>查看记录<ArrowRight className="ml-1 size-3"/></Button>}</div>
                          </li>)}</ul>
                        </details>
                      </td></tr>}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
          {onNavigate && (
            <div className="pt-3">
              <Button variant="ghost" size="sm" onClick={() => onNavigate("queue")}>
                去发布台账看全部记录
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      </div>
      {consentMode && cfg && consentChannel && (
        <ConsentDialog
          channel={consentChannel}
          mode={consentMode}
          // 回看时把签署时间填进落款。存的是 ISO 字符串,落款要的是毫秒
          consentedAt={consentMode === "view" ? (cfg.riskConsentByChannel[consentChannel]?.at ?? null) : null}
          freqPerDay={cfg.freqPerDay}
          humanizeMin={cfg.humanizeMin}
          humanizeMax={cfg.humanizeMax}
          onConfirm={() => {
            setConsentMode(null);
            // 只有 consent 模式才会走到这里(view 模式没有确认按钮),再挡一道
            if (consentMode === "consent") void saveToggle(consentChannel, true);
          }}
          onCancel={() => setConsentMode(null)}
        />
      )}
    </div>
  );
}
