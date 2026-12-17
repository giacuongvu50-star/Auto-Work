import CollectionIssueGuide from '@/components/data/CollectionIssueGuide';
import type { ScheduledWork } from '../../../shared/collectionSchedule';
import AutoCollectionPanel from '@/components/data/AutoCollectionPanel';
import ChannelIcon from "@/components/layout/ChannelIcon";
import AccountOverviewPanel from "@/components/data/AccountOverviewPanel";
import CollectionPanel from "@/components/data/CollectionPanel";
import WorkPerformanceDialog from "@/components/data/WorkPerformanceDialog";
import ExternalWorksImport from "@/components/data/ExternalWorksImport";
import { useReportSelection } from "@/components/chat/ViewContextProvider";
import ChannelBars from "@/components/charts/ChannelBars";
import WorkTrendCard from "@/components/charts/WorkTrendCard";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Channel, MediaAccount, MetricEntry, PublishRecord } from "@gravity/core";
import { CHANNELS, CHANNEL_LABELS, currentItem } from "@gravity/core";
import { ArrowRight, BarChart3, Download, Eye, FileText, MessageCircle, RefreshCw, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyStateCard } from "@/components/ui/EmptyStateCard";
import { Segmented } from "@/components/ui/segmented";
import { Button } from "@/components/ui/button";
import { buildDataCenterCsv, buildDataCenterCsvFilename } from "@/lib/formatDataCenterCsv";
import type { OverviewItem } from "@/components/data/MetricRow";

export function summarizeMetrics(items: OverviewItem[], selectedRecordId: string) {
  const selectedWork = items.find((item) => item.record.id === selectedRecordId);
  const scope = selectedWork ? [selectedWork] : items;
  const summarize = (pick: (m: MetricEntry) => number | undefined, key?: "views" | "likes" | "comments" | "favorites") =>
    scope.reduce((result, item) => {
      const value = item.latestMetric && pick(item.latestMetric);
      if (typeof value === "number" && Number.isFinite(value)) {
        result.value += value;
        result.known += 1;
        if (key && (item.latestMetric?.collection?.metrics[key]?.precision === "approximate" || item.latestMetric?.retainedMetrics?.[key]?.precision === "approximate")) result.approximate = true;
      }
      return result;
    }, { value: 0, known: 0, approximate: false });
  const metrics = {
    views: summarize((m) => m.views, "views"),
    likes: summarize((m) => m.likes, "likes"),
    comments: summarize((m) => m.comments, "comments"),
    favorites: summarize((m) => m.favorites, "favorites"),
    clicks: summarize((m) => m.clicks),
    signups: summarize((m) => m.signups),
  };
  return {
    selectedWork,
    count: scope.length,
    coverage: metrics,
    views: metrics.views.value,
    likes: metrics.likes.value,
    comments: metrics.comments.value,
    favorites: metrics.favorites.value,
    clicks: metrics.clicks.value,
    signups: metrics.signups.value,
  };
}

/**
 * 按任务收敛:一个任务只出一条(取当前那条),没有任务的记录各自成行。
 *
 * 一个任务会有多条发布记录(删了重发、被新的顶掉,历史是有意保留的)。原先这里把 7 条全
 * 铺出去:选择栏 7 个选项、渠道计数写 7、指标合计把它们全算上,而发布台账只有 5 行 ——
 * 同一批数据两个数,用户对着多出来的几条**无从判断哪条已经失效**(2026-09-24 实机反馈)。
 *
 * 判「哪条是当前」的口径在 core(`currentItem`),这里不另写一份 —— 台账与数据中心
 * 各写各的正是这次漂移的成因。
 *
 * ⚠️ **评论归属不走这份数据**(见下面 `recordChannel` 的注释):评论挂在被收敛掉的历史记录
 * 上时,一起筛掉会让「待回复」少算 —— 少算比多算危险。
 */
export function convergeByTask(items: OverviewItem[]): OverviewItem[] {
  // 按发布时间倒序回排:收敛只改变「哪些留下」,不该顺手把展示顺序也换了
  return groupByTask(items)
    .map((group) => currentItem(group))
    .filter((item): item is OverviewItem => item !== null)
    .sort((a, b) => b.record.publishedAt - a.record.publishedAt);
}

/**
 * 同一批数据按任务分组,用于收敛当前作品。
 *
 * **分组键是 `record.taskId`,不是 `item.task?.id`** —— 两条理由:
 *
 * 1. 台账用的就是这个键(`PublishQueue.tsx` 的 `ensure(item.record.taskId, …)`),口径必须
 *    与它一致,否则「几行 vs 几个选项」这个差会从别处再长出来;
 * 2. `item.task` 为 null 只说明**任务行被删了**,记录仍然属于那个任务 —— 按 `task?.id` 分组会
 *    把同一任务的历史记录拆成各自独立的行,那是在编造「它们不是一回事」。
 */
export function groupByTask(items: OverviewItem[]): OverviewItem[][] {
  const byTask = new Map<string, OverviewItem[]>();
  for (const item of items) {
    const group = byTask.get(item.record.taskId);
    if (group) group.push(item);
    else byTask.set(item.record.taskId, [item]);
  }
  return [...byTask.values()];
}

/** 数据中心:真实指标聚合(总览 / 渠道贡献 / Top 内容 / 评论概览)。
 * 不伪造粉丝等无源数据。评论概览(评审 §3):只显示 LLM 真实处理过的数据(高意向 / 待回复),
 * 避免「拿全量 200 条评论的简单计数假装这是『评论健康度』」。 */
export default function DataCenter({ onOpenSettings, taskRequest, onOpenTask }: { onOpenSettings?: () => void; taskRequest?: { taskId: string; nonce: number } | null; onOpenTask?: (taskId: string) => void }) {
  const [issue, setIssue] = useState<ScheduledWork | null>(null);
  const [issueNonce, setIssueNonce] = useState(0);
  const collectionRef = useRef<HTMLElement>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshedAt, setRefreshedAt] = useState<number | null>(null);
  const [loadError, setLoadError] = useState("");
  const [items, setItems] = useState<OverviewItem[]>([]);
  /**
   * 页面级**渠道筛选**(2026-09-22)。作用范围:统计卡 / 渠道贡献 / Top 内容 / 待回复评论 /
   * 采集面板的作品选项 —— 这些都按当前渠道或账号展示。
   *
   * 四个主渠道是产品指定的;再补上「实际有其它渠道数据」的项,否则那些作品的指标在本页
   * 没有任何一个视图能看到。
   */
  const [channel, setChannel] = useState<string>("all");
  const [accounts, setAccounts] = useState<MediaAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [selectedRecordId, setSelectedRecordId] = useState("");
  const [detailRecordId, setDetailRecordId] = useState<string | null>(null);
  /** 数据回填区:哪些任务的历史记录被展开(taskId → 展开)。默认全收起,见 convergeByTask */
  const [dataTab, setDataTab] = useState("performance");
  const [readCompleted, setReadCompleted] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const [works, mediaAccounts] = await Promise.all([window.gravity.publish.overview(), window.gravity.accounts.list()]);
      setItems(works as OverviewItem[]);
      setAccounts((mediaAccounts as MediaAccount[]).filter(a => !a.autoDisabled));
      setRefreshedAt(Date.now());
      setLoadError("");
    }
    catch (error) { setLoadError(error instanceof Error ? error.message : "数据读取失败"); }
    finally { setRefreshing(false); }
  }, []);

  useEffect(() => {
    void load();
    const refreshOnFocus = () => { void load(); };
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, [load]);

  const selectAccount = (id: string) => {
    setDetailRecordId(null);
    setSelectedAccountId(id);
    setSelectedRecordId("");
  };
  const selectChannel = (next: string) => {
    setDetailRecordId(null);
    setChannel(next);
    setSelectedAccountId("");
    setSelectedRecordId("");
  };

  // 账号总览：全部渠道默认合计；单渠道默认选第一个有效账号。
  useEffect(() => {
    if (dataTab !== "accounts" || channel === "all") return;
    const available = accounts.filter(a => a.channel === channel);
    if (!available.some(a => a.id === selectedAccountId)) setSelectedAccountId(available[0]?.id ?? "");
  }, [dataTab, channel, accounts, selectedAccountId]);

  const PRIMARY_CHANNELS: readonly Channel[] = CHANNELS;
  /** 展示用的作品范围:一个任务一条。选择栏、渠道计数、统计范围都走它(见 convergeByTask) */
  const currentItems = convergeByTask(items);
  const requestedItem = taskRequest ? currentItems.find(item => item.record.taskId === taskRequest.taskId) : undefined;
  // 从作品工作区点「读取这篇数据」：直接落到它的当前作品和采集区，不让用户再选一遍。
  useEffect(() => {
    if (!taskRequest || !requestedItem) return;
    setChannel(requestedItem.record.channel);
    setSelectedAccountId(requestedItem.record.accountId ?? "");
    setSelectedRecordId(requestedItem.record.id);
    setDataTab("collection");
  }, [taskRequest?.nonce, requestedItem?.record.id]);
  useEffect(() => { setReadCompleted(false); }, [taskRequest?.nonce, taskRequest?.taskId]);
  useEffect(() => {
    if (dataTab !== "collection" || (!taskRequest && !issue)) return;
    const frame = requestAnimationFrame(() => collectionRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" }));
    return () => cancelAnimationFrame(frame);
  }, [dataTab, taskRequest?.nonce, issueNonce]);
  const selectedAccount = accounts.find((a) => a.id === selectedAccountId);
  const inSelectedScope = (record: PublishRecord) =>
    (channel === "all" || record.channel === channel) &&
    (!selectedAccount || (record.channel === selectedAccount.channel &&
      record.accountId === selectedAccount.id));
  // 所选作品被收敛掉时清掉选择(标了失效、或它不再是该任务的当前那条)。不清的话统计范围会
  // 静默退回「全部作品合计」,而选择栏里那个下拉还显示着一篇已经被拿掉的作品。
  useEffect(() => {
    if (selectedRecordId && !currentItems.some((it) => it.record.id === selectedRecordId)) setSelectedRecordId("");
  }, [currentItems, selectedRecordId]);
  const itemChannels = Array.from(new Set(currentItems.map((it) => it.record.channel)));
  const filterChannels = [...PRIMARY_CHANNELS, ...itemChannels.filter((c) => !PRIMARY_CHANNELS.includes(c))];
  const scopedItems = currentItems.filter((it) => inSelectedScope(it.record));
  const detailWork = scopedItems.find(item => item.record.id === detailRecordId);
  const countOf = (c: string) => currentItems.filter((it) => it.record.channel === c).length;

  const summary = summarizeMetrics(scopedItems, selectedRecordId);
  const selectedWork = summary.selectedWork;
  const summaryCards = ([
    ["曝光/播放", "views"],
    ["点赞", "likes"],
    ["评论", "comments"],
    ["收藏", "favorites"],
    ["链接点击", "clicks"],
    ["注册/转化", "signups"],
  ] as const).map(([label, key]) => {
    const { value, known, approximate } = summary.coverage[key];
    return {
      label,
      value: known === 0 ? "—" : `${approximate ? "约" : ""}${value.toLocaleString("zh-CN")}${known < summary.count ? "+" : ""}`,
      coverage: known < summary.count ? `已记录 ${known}/${summary.count} 条` : "",
    };
  });
  /**
   * 把选中的这条作品报给就地对话(docs/43 §2.4)—— 抽屉里问「为什么它掉了」时,
   * 合伙人才知道「它」是哪一条。没选中就报 null(那时问的是整页,不是某一条)。
   */
  useReportSelection(
    selectedWork
      ? { kind: "record", id: selectedWork.record.id, label: selectedWork.task?.topic ?? selectedWork.record.url }
      : null,
  );

  const viewsByChannel = new Map<string, { value: number; known: number; count: number; approximate: boolean }>();
  for (const it of scopedItems) {
    const totals = viewsByChannel.get(it.record.channel) ?? { value: 0, known: 0, count: 0, approximate: false };
    totals.count += 1;
    const views = it.latestMetric?.views;
    if (typeof views === "number" && Number.isFinite(views)) {
      totals.value += views;
      totals.known += 1;
      if (it.latestMetric?.retainedMetrics?.views?.precision === "approximate" || it.latestMetric?.collection?.metrics.views?.precision === "approximate") totals.approximate = true;
    }
    viewsByChannel.set(it.record.channel, totals);
  }

  const top = [...scopedItems]
    .filter((it) => (it.latestMetric?.views ?? 0) > 0)
    .sort((a, b) => (b.latestMetric?.views ?? 0) - (a.latestMetric?.views ?? 0))
    .slice(0, 3);

  const trendWork = selectedWork ?? top[0];
  const channelViews = summarizeMetrics(scopedItems, "").coverage.views;

  return (
    <div className="gravity-content-page gravity-insights-page mx-auto max-w-[1540px] space-y-4 px-8 py-8">
      <div className="gravity-insights-heading"><div>
        <h1 className="text-xl font-bold">数据中心</h1><p className="mt-1 text-sm text-muted-foreground">连接账号、作品与表现，看见内容带来的变化。</p></div><div className="flex flex-wrap items-center gap-3"><span className="text-xs text-muted-foreground" role="status">{refreshedAt ? `页面刷新于 ${new Date(refreshedAt).toLocaleTimeString("zh-CN")}` : "正在读取已保存数据"}</span>{taskRequest && onOpenTask && <Button variant="outline" onClick={() => onOpenTask(taskRequest.taskId)}>返回这篇作品</Button>}<Button variant="outline" disabled={refreshing} onClick={() => { void load(); }}><RefreshCw className={refreshing ? "animate-spin" : ""} />{refreshing ? "刷新中…" : "刷新已保存数据"}</Button><Button onClick={() => setDataTab("collection")}>采集平台数据</Button></div></div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          ariaLabel="渠道筛选"
          value={channel}
          onChange={selectChannel}
          options={[
            { key: "all", label: "全部", count: currentItems.length },
            ...filterChannels.map((c) => ({ key: c, label: CHANNEL_LABELS[c] ?? c, icon: <ChannelIcon channel={c} size={22}/>, count: countOf(c) })),
          ]}
        />
        <div className="gravity-data-scope"><label>账号范围 <select className="gravity-channel-choice" data-channel={selectedAccount?.channel} value={selectedAccountId} onChange={event => selectAccount(event.target.value)}><option value="" disabled={dataTab === "accounts" && channel !== "all"}>全部账号</option>{accounts.filter(account => channel === "all" || account.channel === channel).map(account => <option data-channel={account.channel} key={account.id} value={account.id}>{account.displayName} · {CHANNEL_LABELS[account.channel]}</option>)}</select></label><label hidden={dataTab === "accounts"}>作品范围 <select className="gravity-channel-choice" data-channel={scopedItems.find(item => item.record.id === selectedRecordId)?.record.channel} value={selectedRecordId} onChange={event => setSelectedRecordId(event.target.value)}><option value="">全部作品</option>{scopedItems.map(item => <option data-channel={item.record.channel} key={item.record.id} value={item.record.id}>{CHANNEL_LABELS[item.record.channel]} · {item.task?.topic ?? item.record.title ?? item.record.url}</option>)}</select></label></div>
      </div>

      {loadError && <p role="alert" className="text-red-600">作品列表读取失败：{loadError}</p>}

      <nav className="gravity-page-tabs" aria-label="数据分类">{[{id:"performance",label:"作品表现"},{id:"accounts",label:"账号总体数据"},{id:"collection",label:"浏览器采集"}].map(tab => <button type="button" key={tab.id} aria-current={dataTab === tab.id ? "page" : undefined} onClick={() => setDataTab(tab.id)}>{tab.label}</button>)}</nav>
      {detailWork && <WorkPerformanceDialog item={detailWork} onClose={() => setDetailRecordId(null)} />}
      <section hidden={dataTab !== "performance"} className="gravity-section-stack">
      {scopedItems.some(item => typeof item.latestMetric?.views !== "number") && <div className="gravity-metric-coverage-note"><strong>全部范围已包含所选账号的作品，触达数据尚未齐全</strong><p>{Array.from(new Set(scopedItems.filter(item => typeof item.latestMetric?.views !== "number").map(item => CHANNEL_LABELS[item.record.channel]))).join("、")}的部分作品尚未获取阅读／播放量，所以不会计入触达合计；已获取的点赞、评论、收藏仍分别统计。账号粉丝等数据请查看「账号总体数据」。</p></div>}
      <div className="space-y-2" data-testid="metric-summary">
        <p className="text-sm font-medium">
          统计范围：{selectedWork ? `当前作品「${selectedWork.task?.topic ?? selectedWork.record.title ?? selectedWork.record.url}」` : selectedAccount ? `${selectedAccount.displayName}作品合计` : channel === "all" ? "全部作品合计" : `${CHANNEL_LABELS[channel] ?? channel}作品合计`}
        </p>
        <p className="text-xs text-muted-foreground">汇总各项最近有效指标；“沿用”表示本次未获取、保留上次值；+ 表示有作品缺数，— 表示暂无数据，“约”表示平台只显示约数。手动回填值未经平台核对，数据并非实时同步。</p>
      <div className="gravity-insight-metrics">
        {(() => {
          const fields = ["likes", "comments", "favorites"] as const;
          const scope = selectedWork ? [selectedWork] : scopedItems;
          const interactions = fields.reduce((sum, key) => sum + summary.coverage[key].value, 0);
          const known = fields.reduce((sum, key) => sum + summary.coverage[key].known, 0);
          const complete = known === scope.length * fields.length && scope.length > 0;
          const approximate = fields.some(key => summary.coverage[key].approximate);
          const ratioReady = !scope.some(item => Object.keys(item.latestMetric?.retainedMetrics ?? {}).some(key => ["views", "likes", "comments", "favorites"].includes(key))) && complete && summary.coverage.views.known === scope.length && !approximate && !summary.coverage.views.approximate && summary.views > 0;
          const cards = [
            {label:"内容触达", value:summaryCards[0].value, hint:scope.some(item => item.latestMetric?.retainedMetrics?.views) ? "阅读 / 播放累计 · 包含沿用数据" : summaryCards[0].coverage || "阅读 / 播放累计", tone:"purple", Icon:Eye},
            {label:"互动总量", value:known ? `${approximate ? "约" : ""}${interactions.toLocaleString("zh-CN")}${complete ? "" : "+"}` : "—", hint:"点赞、评论与收藏合计", tone:"rose", Icon:MessageCircle},
            {label:"互动 / 触达", value:ratioReady ? `${(interactions / summary.views * 100).toFixed(1)}%` : "—", hint:ratioReady ? "当前所选作品汇总" : scope.some(item => Object.keys(item.latestMetric?.retainedMetrics ?? {}).length) ? "部分指标沿用旧值，暂不计算比率" : "完整、精确且有触达数据时计算", tone:"green", Icon:BarChart3},
            {label:"已统计作品", value:String(scope.filter(item => item.latestMetric).length), hint:`当前范围 ${scope.length} 条作品`, tone:"blue", Icon:FileText},
          ];
          return cards.map(({label,value,hint,tone,Icon}) => <Card key={label} className={`gravity-insight-metric ${tone}`}><CardContent><div><Icon size={20} /><span>{label}</span></div><strong>{value}</strong><p>{hint}</p></CardContent></Card>);
        })()}
      </div>
      <details className="gravity-insight-detail-metrics"><summary>查看各项互动与转化指标</summary><div>{summaryCards.slice(1).map(metric => <div key={metric.label}><span>{metric.label}</span><strong>{metric.value}</strong><small>{metric.coverage}</small></div>)}</div></details>
      </div>
      <AutoCollectionPanel onSaved={load} onResolve={work => {
        const item = items.find(item => item.record.id === work.id);
        setChannel(item?.record.channel || work.channel || 'all');
        setSelectedAccountId(item?.record.accountId || work.accountId || '');
        setSelectedRecordId(work.id);
        setReadCompleted(false);
        setIssue(work);
        setIssueNonce(value => value + 1);
        setDataTab('collection');
      }} />
      <p className="text-xs text-muted-foreground">指标卡随作品范围切换；渠道分布和作品明细展示当前渠道 / 账号下的全部作品。趋势显示所选作品，未选择时展示触达最高作品。</p>
      <div className="gravity-insight-grid">
        <div className="gravity-insight-trend">
          {trendWork ? (
            <WorkTrendCard
              refreshKey={trendWork.latestMetric?.capturedAt ?? 0}
              recordId={trendWork.record.id}
              title={trendWork.task?.topic ?? trendWork.record.title ?? "未命名作品"}
              channel={trendWork.record.channel}
              onCollect={() => { setSelectedRecordId(trendWork.record.id); setDataTab("collection"); }}
            />
          ) : scopedItems.length === 0 ? (
            <EmptyStateCard
              compact
              className="flex h-full items-center justify-center"
              icon={<BarChart3 className="size-5" />}
              eyebrow="PERFORMANCE INSIGHTS"
              title="还没有可分析的作品数据"
              description="连接平台账号或通过浏览器采集导入已有作品后，这里会自动沉淀每篇内容的触达趋势与互动复盘。"
              hints={["浏览器一键采集历史作品", "按账号与渠道独立归因", "持续追踪单篇增长曲线"]}
              primaryAction={{
                label: "前往浏览器采集",
                onClick: () => setDataTab("collection"),
                icon: <ArrowRight className="size-4" />,
              }}
            />
          ) : (
            <Card>
              <CardHeader>
                <CardTitle>内容触达趋势</CardTitle>
                <p className="text-sm text-muted-foreground">回到一条具体作品，观察保存记录中的变化。</p>
              </CardHeader>
              <CardContent>
                <div className="gravity-insight-empty">
                  <BarChart3 size={32} />
                  <h3>选择一条作品，查看真实趋势</h3>
                  <p>作品累计指标不能直接当作每天的新增触达。选择上方的作品范围，查看这条作品的历史采集记录。</p>
                  {top[0] && (
                    <Button variant="outline" onClick={() => setDetailRecordId(top[0].record.id)}>
                      查看触达最高的作品 <ArrowRight />
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
        <Card className="gravity-insight-channels"><CardHeader><CardTitle>各渠道累计触达</CardTitle><p className="text-sm text-muted-foreground">各渠道口径可能不同</p></CardHeader><CardContent className="space-y-5"><div className="gravity-channel-total"><span>当前渠道 / 账号的作品累计触达</span><strong>合计 {channelViews.known ? `${channelViews.approximate ? "约" : ""}${channelViews.value.toLocaleString("zh-CN")}${channelViews.known < scopedItems.length ? "+" : ""}` : "—"}</strong></div><ChannelBars data={CHANNELS.filter(c => viewsByChannel.has(c)).map(c => ({channel:c,...viewsByChannel.get(c)!}))} />{scopedItems.length === 0 ? <p className="text-sm text-muted-foreground">暂无作品。</p> : [...viewsByChannel.values()].every(({known}) => known === 0) ? <p className="text-xs text-muted-foreground">尚无已记录曝光/播放数据。</p> : <p className="text-xs text-muted-foreground">+ 表示部分作品缺数；— 表示尚未记录。各平台原始指标分别保留。</p>}</CardContent></Card>
      </div>
      <div className="gravity-insight-bottom">
        <Card><CardContent className="gravity-standout-content">{top[0] ? <><ChannelIcon channel={top[0].record.channel} size={52} /><div><span className="text-xs text-muted-foreground">当前渠道 / 账号 · 值得回看的作品</span><h2>{top[0].task?.topic ?? top[0].record.title ?? "已登记作品"}</h2><p>{CHANNEL_LABELS[top[0].record.channel]} · 已保存触达 {(top[0].latestMetric?.retainedMetrics?.views?.precision === "approximate" || top[0].latestMetric?.collection?.metrics.views?.precision === "approximate") ? "约" : ""}{(top[0].latestMetric?.views ?? 0).toLocaleString("zh-CN")}</p><Button variant="ghost" onClick={() => setDetailRecordId(top[0].record.id)}>查看作品趋势 <ArrowRight /></Button></div></> : <div><h2>下一次读取，让内容的表现更清楚。</h2><p>保存作品指标后，这里会展示值得回看的内容。</p><Button variant="outline" onClick={() => setDataTab("collection")}>去采集作品数据 <ArrowRight /></Button></div>}</CardContent></Card>
        <Card><CardContent className="gravity-data-source-content"><ShieldCheck size={30} /><div><h3>每个数字，都保留来处。</h3><p>只汇总已保存的数据，缺失项显示为 —。不同账号与作品保持独立归属，手动回填值未经平台核对。</p></div></CardContent></Card>
      </div>
      <Card className="gravity-data-works"><CardHeader><div className="flex flex-wrap items-center justify-between gap-2"><div><CardTitle>作品表现明细</CardTitle><p className="text-sm text-muted-foreground">把趋势放回每一条具体内容</p></div><Button type="button" size="sm" variant="outline" disabled={exportingCsv || scopedItems.length === 0} onClick={async () => {
        if (exportingCsv || scopedItems.length === 0) return;
        const fn = window.gravity?.metrics?.exportCsv;
        if (!fn) return;
        setExportingCsv(true);
        setExportNotice(null);
        try {
          const scopeLabel = selectedAccount?.displayName ?? (channel === "all" ? "全部" : (CHANNEL_LABELS[channel] ?? channel));
          const res = await fn({
            defaultName: buildDataCenterCsvFilename(scopeLabel),
            content: buildDataCenterCsv(scopedItems, accounts),
          });
          if (!res.canceled && res.savedPath) {
            setExportNotice(`已导出 ${scopedItems.length} 条作品数据：${res.savedPath}`);
          }
        } catch (err) {
          setExportNotice(err instanceof Error ? err.message : "导出 CSV 失败，请稍后重试。");
        } finally {
          setExportingCsv(false);
        }
      }}><Download className="size-3.5" />{exportingCsv ? "正在导出…" : "导出 CSV"}</Button></div>{exportNotice && <p role="status" className="text-xs text-muted-foreground">{exportNotice}</p>}</CardHeader><CardContent><div className="gravity-insight-table-wrap"><table><thead><tr><th>作品</th><th>渠道</th><th>阅读 / 播放</th><th>点赞</th><th>评论</th><th>收藏</th><th></th></tr></thead><tbody>{scopedItems.map(item => <tr key={item.record.id}><td>{item.task?.topic ?? item.record.title ?? "已登记作品"}<small>{accounts.find(account => account.id === item.record.accountId)?.displayName ?? "未记录账号归属"}</small></td><td><ChannelIcon channel={item.record.channel} size={22} />{CHANNEL_LABELS[item.record.channel]}</td>{(["views","likes","comments","favorites"] as const).map(key => <td key={key}>{typeof item.latestMetric?.[key] === "number" ? `${(item.latestMetric.retainedMetrics?.[key]?.precision === "approximate" || item.latestMetric.collection?.metrics[key]?.precision === "approximate") ? "约" : ""}${item.latestMetric[key]!.toLocaleString("zh-CN")}` : "—"}{item.latestMetric?.retainedMetrics?.[key] && <small>沿用 {new Date(item.latestMetric.retainedMetrics[key]!.capturedAt).toLocaleString("zh-CN")}</small>}</td>)}<td><Button size="sm" variant="ghost" aria-label={`查看作品：${item.task?.topic ?? item.record.title ?? item.record.url}`} onClick={() => setDetailRecordId(item.record.id)}>查看 <ArrowRight size={14} /></Button></td></tr>)}{scopedItems.length === 0 && <tr><td colSpan={7}>当前范围暂无作品，请先导入或登记作品。</td></tr>}</tbody></table></div></CardContent></Card>

      </section><section hidden={dataTab !== "accounts"} className="gravity-section-stack">
      <div className="gravity-data-section-heading"><div><span>CONNECTED ACCOUNTS</span><h2>账号与数据采集</h2></div><p>读取、导入和作品归属分别管理</p></div>
      <AccountOverviewPanel refreshKey={refreshedAt ?? 0} onSaved={load} channel={channel} selectedAccountId={selectedAccountId} onSelectedAccountChange={selectAccount} />
      </section><section ref={collectionRef} hidden={dataTab !== "collection"} className="gravity-section-stack">
      {issue && <CollectionIssueGuide work={issue} completed={readCompleted} onClose={() => setIssue(null)} />}
      {readCompleted && taskRequest && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-950/40 dark:text-emerald-200">
        <strong>这篇作品的数据已更新</strong>
        <p className="mt-1 text-xs">已保存这次读取的结果。可以回到作品继续安排下一篇，或直接看这篇的复盘。</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {onOpenTask && <Button size="sm" onClick={() => onOpenTask(taskRequest.taskId)}>回到这篇作品</Button>}
          <Button size="sm" variant="outline" disabled={!selectedRecordId} onClick={() => setDetailRecordId(selectedRecordId || null)}>看这篇复盘</Button>
        </div>
      </div>}
      <div className="gravity-data-operations">
        <ExternalWorksImport key={channel} accounts={accounts} channel={channel} onImported={load} />
        <CollectionPanel items={scopedItems} channel={channel} selectedAccountId={selectedAccountId} onSelectedAccountChange={selectAccount} onSaved={load} onReadComplete={() => setReadCompleted(true)} onOpenSettings={onOpenSettings} onOpenAccounts={() => setDataTab("accounts")} onSelectedWorkChange={setSelectedRecordId} initialRecordId={issue?.id || (taskRequest ? selectedRecordId : undefined)} />
      </div>

      </section>
    </div>
  );
}
