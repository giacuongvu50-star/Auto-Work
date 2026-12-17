import GravityField from "@/components/layout/GravityField";
import { fileUrl, PLACEHOLDER_TAG } from "@/lib/fileUrl";
import ChannelIcon from "@/components/layout/ChannelIcon";
import { useCallback, useEffect, useState } from "react";
import LoadErrorBar from "@/components/LoadErrorBar";
import type { Asset, GeneratedContent, Plan, PlanTask } from "@gravity/core";
import { CHANNEL_LABELS } from "@gravity/core";
import { ArrowRight, CheckCircle2, ShieldCheck, Sparkles, Folder, Pencil, CalendarDays, BarChart3, Send, Orbit, Image } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useWorkbenchState } from "@/components/workbench/useWorkbenchState";
import ActivityFeed from "@/components/command/ActivityFeed";

interface CommandCenterProps {
  onNavigate: (page: "chat" | "review" | "calendar" | "strategy" | "weekly" | "workshop" | "assets" | "data", taskId?: string) => void;
}

interface TodoItem {
  label: string;
  detail: string;
  count: number;
  target: "review" | "calendar" | "strategy" | "weekly";
}

/** 增长健康度:就绪度 + 策略确认 + 计划 + 发布(客户端纯计算,不伪装有数据) */
function healthScore(
  readiness: string | undefined,
  strategyConfirmed: boolean,
  hasPlan: boolean,
  publishedCount: number,
): { total: number; breakdown: { label: string; earned: number; max: number }[] } {
  const breakdown: { label: string; earned: number; max: number }[] = [
    { label: "基础分", earned: 20, max: 20 },
    {
      label: readiness === "ready" ? "诊断就绪(ready)" : readiness === "risky" ? "诊断就绪(risky)" : readiness === "not_ready" ? "诊断就绪(not_ready)" : "诊断就绪",
      earned: readiness === "ready" ? 40 : readiness === "risky" ? 28 : readiness === "not_ready" ? 16 : 0,
      max: 40,
    },
    { label: "策略已确认", earned: strategyConfirmed ? 15 : 0, max: 15 },
    { label: "执行计划已生成", earned: hasPlan ? 10 : 0, max: 10 },
    { label: "已有发布记录", earned: publishedCount > 0 ? 15 : 0, max: 15 },
  ];
  const total = Math.min(100, breakdown.reduce((s, b) => s + b.earned, 0));
  return { total, breakdown };
}

export default function CommandCenter({ onNavigate }: CommandCenterProps) {
  const [loadError, setLoadError] = useState<string | null>(null);
  /** 加载态:首屏未拉完 → 数字显示 "—";拉到后按真实数据;失败 → 标 "加载失败"(issue #56) */
  const [loadState, setLoadState] = useState<"loading" | "loaded" | "error">("loading");
  const { state } = useWorkbenchState();
  const [bundle, setBundle] = useState<{ plan: Plan; tasks: PlanTask[] } | null>(null);
  const [contents, setContents] = useState<GeneratedContent[]>([]);
  const [publishedCount, setPublishedCount] = useState(0);
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [coverFailed, setCoverFailed] = useState(false);
  useEffect(() => { let active = true; void window.gravity.assets.list().then(rows => { if(active) setAssets(rows as Asset[]); }).catch(() => { if(active) setAssets(null); }); return () => { active = false; }; }, []);
  const recent = contents.filter(content => content.variants?.[0]).slice().sort((a,b) => b.createdAt-a.createdAt)[0];
  useEffect(() => setCoverFailed(false), [recent?.id]);

  const refresh = useCallback(async () => {
    try {
      const [planBundle, contentList, overview] = await Promise.all([
        window.gravity.plan.get() as Promise<{ plan: Plan; tasks: PlanTask[] } | null>,
        window.gravity.content.list() as Promise<GeneratedContent[]>,
        window.gravity.publish.overview() as Promise<unknown[]>,
      ]);
      setBundle(planBundle);
      setContents(contentList);
      setPublishedCount(overview.length);
      setLoadError(null);
      setLoadState("loaded");
    } catch (err) {
      // 区分「加载失败」与「数据为空」:失败时给出提示与重试,不静默展示空列表(issue #56)
      setLoadError(err instanceof Error ? err.message : String(err));
      setLoadState("error");
    }
  }, []);

  useEffect(() => {
    void refresh();
    const off = window.gravity.plan.onEvent(() => void refresh());
    return off;
  }, [refresh]);

  if (!state) return null;

  const tasks = bundle?.tasks ?? [];
  const reviewCount = tasks.filter((t) => t.status === "review").length;
  const readyCount = tasks.filter((t) => t.status === "ready").length;
  const todoCount = tasks.filter((t) => t.status === "todo" || t.status === "generating").length;
  /** 数字显示助手:loaded 真实值;loading 中"——";error "加载失败" 红色提示(避免 0 误读) */
  const num = (v: number): React.ReactNode => {
    if (loadState === "loading") return <span className="text-muted-foreground/40">——</span>;
    if (loadState === "error") return <span className="text-destructive/80">!</span>;
    return v;
  };

  const todos: TodoItem[] = [];
  if (reviewCount > 0) todos.push({ label: "内容待审核", detail: "内容审核中心 · 生成后需你确认", count: reviewCount, target: "review" });
  if (readyCount > 0) todos.push({ label: "内容待发布", detail: "发布日历 · 已确认,等待发布", count: readyCount, target: "calendar" });
  if (todoCount > 0) todos.push({ label: "任务待生成", detail: "发布日历 · 可逐条生成内容", count: todoCount, target: "calendar" });
  if (state.strategy && !state.strategy.confirmedAt)
    todos.push({ label: "方向待确认", detail: "定位与规划 · 确认后安排内容", count: 1, target: "strategy" });
  if (publishedCount > 0 && todos.length === 0)
    todos.push({ label: "本周复盘待做", detail: "AI 周报 · 数据已就绪", count: 1, target: "weekly" });

  const { total: score, breakdown: scoreBreakdown } = healthScore(
    state.diagnosis?.readiness,
    Boolean(state.strategy?.confirmedAt),
    Boolean(bundle),
    publishedCount,
  );

  /** health score 显示:同 num 助手逻辑;无档案时直接 0 但加个 "去建档" 引导 */
  const scoreDisplay = (): React.ReactNode => {
    if (loadState === "loading") return <span className="text-muted-foreground/40">——</span>;
    if (loadState === "error") return <span className="text-destructive/80">!</span>;
    return score;
  };

  /** 健康分明细:鼠标悬停圆环显示(纯 HTML title,无依赖) */
  const scoreTitle = `健康分 ${score} / 100 分项:\n` + scoreBreakdown.map((b) => `  ${b.label} ${b.earned}/${b.max}`).join("\n");

  /** error 状态视觉:卡片描边变红 + 顶部 1px 红线(issue #56 进一步强化) */
  const errored = loadState === "error";
  const errorCardCls = errored ? "border-destructive" : "";

  const variant = recent?.variants[0];
  const inlineIds = new Set(variant?.materialImages?.assetIds ?? []);
  const cover = assets?.find(asset => asset.filePath && asset.type === 'image' && !asset.deletedAt && !(asset.tags ?? []).includes(PLACEHOLDER_TAG) && (variant?.coverAssetId ? asset.id === variant.coverAssetId : recent?.usedAssetIds.includes(asset.id) && !inlineIds.has(asset.id)));
  const recentTask = tasks.find(task => task.id === recent?.taskId || task.contentId === recent?.id);
  const statusLabels: Record<string,string> = {todo:'待生成',generating:'生成中',review:'待审核',ready:'待发布',published:'已发布',skipped:'已跳过'};
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
  const todayTasks = tasks.filter(task => task.date === todayKey);
  const schedule = (todayTasks.length ? todayTasks : tasks.filter(task => task.date >= todayKey && task.status !== 'skipped')).slice().sort((a,b) => a.date.localeCompare(b.date)).slice(0,3);
  const draftTarget = recentTask?.status === 'review' ? 'review' : 'workshop';
  const assetCount = assets?.filter(asset => !asset.deletedAt).length;

  return (
    <div className="gravity-content-page gravity-command-redesign space-y-5">
      {loadError && <LoadErrorBar message={loadError} onRetry={() => void refresh()} />}
      <section className="gravity-command-cover">
        <div className="gravity-command-cover-top"><div className="gravity-command-cover-copy"><p className="gravity-command-date">{today.toLocaleDateString('zh-CN',{weekday:'long',month:'2-digit',day:'2-digit'})} · {state.profile?.name || '你的工作空间'}</p><h1>让每个想法，<br/>都有一个去处。</h1><p>今天，把一篇内容打磨好。剩下的，我们一起安排。</p></div>
          <div className="gravity-field-scene"><GravityField/><div className="gravity-blackhole" aria-hidden="true"><i/><i/><span/></div><button className="gravity-field-node node-ideas" onClick={()=>onNavigate('assets')}><Sparkles size={19}/><span>灵感与素材<small>{assetCount === undefined ? '素材暂未读取' : `${assetCount} 份素材`}</small></span></button><button className="gravity-field-node node-create" onClick={()=>onNavigate('workshop')}><Pencil size={19}/><span>正在创作<small>让想法成为作品</small></span><ArrowRight size={17}/></button><button className="gravity-field-node node-publish" onClick={()=>onNavigate('calendar')}><Send size={19}/><span>等待出发<small>{loadState === 'loaded' ? `${readyCount} 项待发布` : '暂未读取'}</small></span></button><span className="gravity-field-caption">GRAVITY — IDEAS IN MOTION</span></div>
        </div>
        <div className="gravity-command-cover-metrics">{[{label:'增长健康度',value:scoreDisplay(),note:'按诊断、策略、计划和发布计算'},{label:'等待你的审核',value:num(reviewCount),note:'确认后可安排发布'},{label:'计划中的选题',value:num(tasks.length),note:'当前 执行计划'},{label:'已发布作品',value:num(publishedCount),note:'当前工作空间发布记录'}].map(metric => <div key={metric.label}><span>{metric.label}</span><strong>{metric.value}</strong><small>{metric.note}</small></div>)}</div>
      </section>
      <nav className="gravity-creation-orbit" aria-label="创作轨道"><span><Orbit className="gravity-spinning-orbit" size={28}/>你的创作轨道</span>{[{title:'收集灵感',detail:assetCount === undefined ? '查看创作素材' : `${assetCount} 份素材`,target:'assets' as const,Icon:Folder},{title:'打磨作品',detail:loadState === 'loaded' ? `${todoCount} 项待推进` : '查看创作计划',target:'workshop' as const,Icon:Pencil},{title:'确认表达',detail:loadState === 'loaded' ? `${reviewCount} 篇待审核` : '查看审核内容',target:'review' as const,Icon:ShieldCheck},{title:'发布与回响',detail:'查看发布安排',target:'calendar' as const,Icon:Send}].map(item => <button key={item.title} onClick={()=>onNavigate(item.target)}><item.Icon size={21}/><span><strong>{item.title}</strong><small>{item.detail}</small></span></button>)}</nav>
      <nav className="gravity-command-action-row" aria-label="下一步">{[{title:'先处理审核',detail:'逐项确认草稿与素材',target:'review' as const,Icon:ShieldCheck},{title:'回到执行计划',detail:'看板与月历对应同一批任务',target:'calendar' as const,Icon:CalendarDays},{title:'查看数据依据',detail:'作品、账号、采集分别管理',target:'data' as const,Icon:BarChart3}].map(item=><button key={item.title} onClick={()=>onNavigate(item.target)}><item.Icon size={22}/><span><strong>{item.title}</strong><small>{item.detail}</small></span><ArrowRight size={17}/></button>)}</nav>
      <div className="gravity-command-feature-grid"><section className="gravity-command-resume"><header><h2>接着上次的灵感</h2>{recent && <small>最近创作 · {new Date(recent.createdAt).toLocaleDateString('zh-CN')}</small>}</header>{recent && variant ? <div className="gravity-command-draft-layout"><div className="gravity-command-draft-cover">{cover?.filePath && !coverFailed ? <img src={fileUrl(cover.filePath)} alt={cover.title} onError={()=>setCoverFailed(true)}/> : <div><Image size={36}/><strong>{coverFailed ? '封面暂时无法读取' : '尚未关联封面'}</strong><p>{variant.coverIdea || '添加素材，让表达更完整。'}</p></div>}</div><div className="gravity-command-draft-copy"><span className="gravity-command-channel"><ChannelIcon channel={recent.channel} size={38}/>{CHANNEL_LABELS[recent.channel]} · {recentTask ? statusLabels[recentTask.status] : '已有文案'}</span><h3>{variant.title || '尚未填写标题'}</h3><p>{variant.body}</p><div className="gravity-draft-progress" aria-label={`当前状态：${recentTask ? statusLabels[recentTask.status] : '已有文案'}`}>{[0,1,2,3].map(step=><i key={step} className={step <= (recentTask?.status === 'published' ? 3 : recentTask?.status === 'ready' ? 2 : 1) ? 'done' : ''}/>)}</div><small>选题确认 → 内容编辑 → 审核与发布</small><button className="gravity-ui-button" onClick={()=>onNavigate(draftTarget, recentTask?.id)}>{recentTask ? "继续打磨" : "打开内容工坊"} <Pencil size={17}/></button></div></div> : <div className="gravity-command-no-draft"><Folder size={36}/><h3>从一个想法开始</h3><p>生成文案后，最近的创作会留在这里。</p><button className="gravity-ui-button" onClick={()=>onNavigate('workshop')}>开始创作 <ArrowRight size={17}/></button></div>}</section>
      <section className="gravity-command-schedule"><header><div><h2>{todayTasks.length ? '今天的安排' : '近期的安排'}</h2><p>专注当前，再推进一步</p></div><button className="gravity-ui-button" onClick={()=>onNavigate('calendar')}>日历 <ArrowRight size={17}/></button></header><div>{schedule.map(task=><button className="gravity-command-schedule-row" key={task.id} onClick={()=>onNavigate(task.status === 'review' ? 'review' : 'workshop', task.id)}><time>{task.date.slice(5).replace('-','/')}</time><ChannelIcon channel={task.channel} size={46}/><span><strong>{task.topic}</strong><small>{CHANNEL_LABELS[task.channel]} · {statusLabels[task.status]}</small></span><span className="gravity-schedule-action">{task.status === 'review' ? '前往审核' : task.status === 'todo' ? '开始创作' : '查看内容'} <ArrowRight size={17}/></span></button>)}{!schedule.length && <p className="gravity-command-schedule-empty">{loadState === 'loaded' ? '暂时没有近期排期，可以到日历安排下一篇内容。' : '安排暂未读取，请稍后重试。'}</p>}</div></section></div>
      <div className="gravity-command-panels">
        <section className={`gravity-command-health ${errorCardCls}`}>
          <div className="gravity-panel-heading"><div><span className="gravity-page-eyebrow">GROWTH CHECK</span><h2>让每一步，都有准备</h2><p>从基础诊断到持续发布，查看当前执行条件</p></div><div className="gravity-health-score" title={scoreTitle}>{scoreDisplay()}<small>/ 100</small></div></div>
          <div className="gravity-health-stages">
            {[
              { title: "产品诊断", done: Boolean(state.diagnosis), detail: state.diagnosis ? state.diagnosis.readiness === "ready" ? "就绪度良好，可以开始推广" : state.diagnosis.readiness === "risky" ? "存在隐患，建议边执行边改进" : "建议先整改再扩大推广" : "完成建档，明确当前的起点", target: "chat" as const },
              { title: "策略确认", done: Boolean(state.strategy?.confirmedAt), detail: state.strategy?.confirmedAt ? "方向已确认，进入执行阶段" : "确认定位、目标与渠道优先级", target: "strategy" as const },
              { title: "创作计划", done: Boolean(bundle), detail: bundle ? `执行计划 · ${tasks.length} 条任务` : "把策略拆成可执行的内容任务", target: "calendar" as const },
              { title: "发布积累", done: publishedCount > 0, detail: publishedCount ? `已积累 ${publishedCount} 条发布记录` : "完成审核，发布第一条作品", target: "calendar" as const },
            ].map((item, index) => <button className="gravity-health-stage" key={item.title} onClick={() => onNavigate(item.target)}><span className={item.done ? "gravity-stage-number complete" : "gravity-stage-number"}>{item.done ? <CheckCircle2 size={20}/> : `0${index + 1}`}</span><span><strong>{item.title}</strong><small>{loadState === "loaded" ? item.detail : "等待数据读取"}</small></span><ArrowRight size={16}/></button>)}
          </div>
          <p className="gravity-panel-footnote">健康度由诊断、策略、计划与发布记录计算，不代表实际增长效果。</p>
        </section>
        <section className={`gravity-command-todos ${errorCardCls}`}>
          <div className="gravity-panel-heading"><div><span className="gravity-page-eyebrow">NEXT ACTION</span><h2>接下来，推进这些事</h2><p>点击事项，进入对应工作区继续处理</p></div><ShieldCheck size={24}/></div>
          <div className="gravity-todo-list">
          {errored ? <p className="text-destructive">数据加载失败，请使用上方横幅重试。</p> : loadState === "loading" ? <p>正在读取待办…</p> : todos.length === 0 ? <div className="gravity-todo-empty"><CheckCircle2 size={32}/><strong>当前事项已处理完毕</strong><p>继续创作，或回顾这一轮的表现。</p><button onClick={() => onNavigate("workshop")}>开始下一篇 <ArrowRight size={16}/></button></div> : todos.map((t, index) => <button key={t.label} onClick={() => onNavigate(t.target)} className="gravity-todo-row"><span className="gravity-todo-index">0{index + 1}</span><span><strong>{t.label}</strong><small>{t.detail}</small></span><Badge variant="secondary">{t.count}</Badge><ArrowRight size={17}/></button>)}
          </div>
        </section>
      </div>

      <Card className="gravity-cycle-overview">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-[#7c3aed]" /> 周期概况
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          {state.profile ? (
            <p>
              {state.profile.kind === "product" ? "推广产品" : "个人起号"}:
              <span className="selectable ml-1 font-medium text-foreground">
                {state.profile.name}
              </span>
              {state.strategy?.kind === "personal" && state.strategy.trackName
                ? ` · 赛道:${state.strategy.trackName}`
                : ""}
            </p>
          ) : (
            <p>
              还没有档案,
              <button className="text-[#6d28d9] underline underline-offset-2" onClick={() => onNavigate("chat")}>
                去对话
              </button>
              里完成建档。
            </p>
          )}
          {bundle && (
            <p className="flex items-center gap-1.5">
              <CheckCircle2 className="size-4 text-emerald-600" />
              执行计划进行中:{tasks.filter((t) => t.status === "published").length}/{tasks.length} 条发布记录
              {readyCount > 0 && <span className="text-muted-foreground">· {readyCount} 条待发布</span>}
            </p>
          )}
        </CardContent>
      </Card>

      {/* 最近发生(docs/45):工作台上唯一一处按时间讲事情的地方。
          放在周期概况之后 —— 上面回答「现在怎么样」,它回答「这几天干了什么」 */}
      <ActivityFeed onNavigate={(page) => onNavigate(page as Parameters<typeof onNavigate>[0])} />

      {state.providerName === "mock" && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          当前为 Mock 模式(未配置 DeepSeek Key):本页数字来自占位数据,不代表真实运营表现。
          到「产品与团队设置」填入 Key 后即为真实模式。
        </div>
      )}
    </div>
  );
}
