import LoadErrorBar from '@/components/LoadErrorBar';
import ChannelIcon from "@/components/layout/ChannelIcon";
import PlanBoard from "./PlanBoard";
import { useEffect, useState } from "react";
import { channelLabel, STRATEGY_CONFIRMED_CONTINUATION } from "@gravity/core";
import type {
  Channel,
  Goal30d,
  PersonalStrategy,
  ProductStrategy,
  Strategy,
} from "@gravity/core";
import { ChevronDown, CheckCircle2, GripVertical, Loader2, Pencil, RefreshCw, Save, Sparkles, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import StaleBanner from "@/components/workbench/StaleBanner";
import type { WbState } from "@/components/workbench/StatePanel";
import { useWorkbenchState } from "@/components/workbench/useWorkbenchState";

import { useStrategyConfirmation } from "@/components/workbench/useStrategyConfirmation";

interface GrowthStrategyProps {
  embedded?: boolean;
  sessionId?: string | null;
  onNavigate: (page: "chat") => void;
  onStart?: (message: string) => void;
  chatBusy?: boolean;
}

/** 推广方向:策略卡 / 定位方案(数据与对话工作台右侧面板同源) */
export default function GrowthStrategy({ onNavigate, onStart, chatBusy=false, sessionId, embedded=false }: GrowthStrategyProps) {
  const { state, apply, error, refresh } = useWorkbenchState();
  const [busy, setBusy] = useState(false);
  const [planExpanded, setPlanExpanded] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(!embedded);
  const [message, setMessage] = useState<string | null>(null);
  // 评审 #XXX:stale banner 状态(档案/诊断比 strategy 新时显示)
  const [stale, setStale] = useState<{ stale: boolean; reasons: string[] }>({
    stale: false,
    reasons: [],
  });
  // 评审 §3 段"策略可改":编辑模式 + 编辑副本
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Strategy | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const info = (await window.gravity.workbench.staleInfo()) as {
          strategy: { stale: boolean; reasons: string[] };
        };
        if (!cancelled) setStale(info.strategy);
      } catch {
        // 静默失败:banner 是 best-effort,不阻塞页面
      }
    }
    void load();
    // 跟 workbench 状态一起刷新(档案改了 → state-changed → 重查 stale)
    const off = window.gravity.chat.onEvent((e) => {
      if (e.type === "state-changed") void load();
    });
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const confirmation = useStrategyConfirmation({
    profileId: state?.profile?.id ?? state?.strategy?.profileId,
    sessionId, busy: chatBusy || busy, apply,
    onConfirmed: () => {
      setMessage("推广方向已确认");
      onStart?.(STRATEGY_CONFIRMED_CONTINUATION);
      onNavigate("chat");
    },
  });

  if (!state) return error
    ? <div className="p-6"><LoadErrorBar message={error} onRetry={()=>void refresh()}/></div>
    : <p className="p-6" role="status">正在读取推广方向…</p>;
  const strategy = state.strategy;

  /** 进入编辑模式:拷贝当前 strategy 到 draft,所有修改走 draft */
  function startEdit() {
    if (!strategy) return;
    setDraft(structuredClone(strategy));
    setEditing(true);
    setMessage(null);
  }
  /** 取消编辑:丢弃 draft,回到 read 模式 */
  function cancelEdit() {
    setDraft(null);
    setEditing(false);
    setMessage(null);
  }
  /** 保存编辑:把 draft 整对象传回服务端(覆盖式) */
  async function saveEdit() {
    if (!draft) return;
    setBusy(true);
    setMessage(null);
    try {
      const newState = (await window.gravity.workbench.updateStrategy(
        draft.id,
        draft,
      )) as WbState;
      apply(newState);
      setEditing(false);
      setDraft(null);
      setMessage("策略已保存");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }
  /** 重生成:让 LLM 重新出一份策略(基于档案 + 现有策略上下文)。
   *  fire-and-forget — 后台跑,通过 state-changed 事件拉新 state。 */
  async function regenerate() {
    setBusy(true);
    setMessage(null);
    try {
      await window.gravity.workbench.recomputeStrategy();
      setMessage("重生成已启动,完成后会自动刷新");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!strategy) {
    // B 线:策略(定位方案)未生成前,先展示赛道推荐(选定动作在对话工作台右侧面板)
    const recs = state.diagnosis?.trackRecommendations ?? [];
    if (state.profile?.kind === "personal" && recs.length > 0) {
      return (
        <div className={embedded ? "gravity-planning-report space-y-4" : "gravity-content-page mx-auto max-w-[1540px] space-y-4 px-8 py-8"}>
          {error&&<LoadErrorBar message={error} onRetry={()=>void refresh()}/>}
          <div>
            {embedded ? <h2 className="text-xl font-bold">完整定位方向</h2> : <h1 className="text-xl font-bold">推广方向</h1>}
            <p className="mt-1 text-sm text-muted-foreground">赛道推荐 · 选定后生成账号定位方案</p>
          </div>
          <div className="space-y-3">
            {recs.map((rec, i) => (
              <Card key={i}>
                <CardHeader className="flex-row items-center justify-between space-y-0">
                  <CardTitle>{rec.trackName}</CardTitle>
                  <Badge variant="secondary">匹配 {rec.fitScore}</Badge>
                </CardHeader>
                <CardContent className="space-y-1.5">
                  <p className="selectable text-sm">{rec.reason}</p>
                  {rec.risks && <p className="selectable text-xs text-muted-foreground">风险:{rec.risks}</p>}
                </CardContent>
              </Card>
            ))}
          </div>
          <p className="text-center text-xs text-muted-foreground">
            选定赛道请回「工作台 · 对话」右侧面板操作。
          </p>
        </div>
      );
    }
    return (
      <div className="gravity-content-page mx-auto max-w-[1540px] px-8 py-16">
        <Card className="border-dashed">
          <CardContent className="py-10 text-center">
            <Sparkles className="mx-auto size-8 text-muted-foreground" />
            <h1 className="mt-4 text-lg font-semibold">还没有策略 / 定位方案</h1>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-7 text-muted-foreground">{!state.profile?'先在对话中建立档案，保存产品或个人信息后，再生成适合你的推广方向。':state.profile.kind==='personal'?'你的个人档案已保存。接下来一起选定赛道，再生成定位方案供你核对。':'你的产品档案已保存。可以根据现有资料生成推广方向；需要补充的信息会在对话中继续确认。'}</p>
            <p className="mt-2 text-xs text-muted-foreground">已有作品草稿保留在原对话中，生成方向不会替换草稿，也不会自动确认或发布。</p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <Button disabled={chatBusy} onClick={()=>{
                if(!state.profile||!onStart){onNavigate('chat');return;}
                onStart(state.profile.kind==='personal'?'请根据当前个人档案推荐赛道并让我选择，选定后生成定位方案。已有作品草稿保持原样，定位方案生成后交给我核对确认。':'请根据当前产品档案生成推广策略。请先补齐所需产品诊断，需要补充信息时请问我。保留已有作品草稿，策略生成后交给我核对确认，发布留待后续操作。');
              }}>{!state.profile?'去建立档案':state.profile.kind==='personal'?'继续梳理定位':'生成推广方向'}</Button>
              {state.profile&&<Button variant="outline" onClick={()=>onNavigate('chat')}>返回原对话</Button>}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // 编辑中:渲染 draft;否则:渲染 strategy(只读)
  const view = editing && draft ? draft : strategy;

  return (
    <div className={embedded ? "gravity-planning-report space-y-4" : "gravity-content-page mx-auto max-w-[1540px] space-y-4 px-8 py-8"}>
          {error&&<LoadErrorBar message={error} onRetry={()=>void refresh()}/>}
      <StaleBanner
        kind="strategy"
        stale={stale}
        onRecompute={async () => {
          // 调 IPC 触发 LLM 重算 + 落库 + emit state-changed
          // useWorkbenchState 的订阅会自动刷新 state → banner 因 stale=false 消失
          await window.gravity.workbench.recomputeStrategy();
        }}
      />
      <div className="flex items-center justify-between">
        <div>
          {embedded ? <h2 className="text-xl font-bold">完整定位方向</h2> : <h1 className="text-xl font-bold">推广方向</h1>}
          <p className="mt-1 text-sm text-muted-foreground">
            {strategy.kind === "product" ? "推广策略卡" : "账号定位方案"}
            {strategy.kind === "personal" && strategy.trackName ? ` · 赛道:${strategy.trackName}` : ""}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {strategy.confirmedAt && !editing && (
            <Badge variant="success">
              <CheckCircle2 className="size-3.5" /> 已确认
            </Badge>
          )}
          {!editing && !strategy.confirmedAt && (
            <Button onClick={() => { setMessage(null); void confirmation.confirm(strategy.id); }} disabled={busy || chatBusy || confirmation.pending}>
              {confirmation.pending && <Loader2 className="animate-spin" />} 确认策略
            </Button>
          )}
          {!editing && (
            <>
              <Button variant="outline" onClick={() => void regenerate()} disabled={busy || chatBusy || confirmation.pending}>
                {busy ? <Loader2 className="animate-spin" /> : <RefreshCw className="size-3.5" />}
                重生成
              </Button>
              <Button variant="outline" onClick={startEdit} disabled={busy || chatBusy || confirmation.pending}>
                <Pencil className="size-3.5" /> 编辑
              </Button>
            </>
          )}
          {editing && (
            <>
              <Button variant="outline" onClick={cancelEdit} disabled={busy || chatBusy || confirmation.pending}>
                取消
              </Button>
              <Button onClick={() => void saveEdit()} disabled={busy || chatBusy || confirmation.pending}>
                {busy ? <Loader2 className="animate-spin" /> : <Save className="size-3.5" />} 保存
              </Button>
            </>
          )}
        </div>
      </div>

      {confirmation.error && <p role="alert" className="text-sm text-destructive">{confirmation.error}</p>}
      {message && (
        <div
          className={
            message === "推广方向已确认" || message === "策略已保存"
              ? "rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-[#5b21b6]"
              : "rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
          }
        >
          {message}
        </div>
      )}

      <section className="gravity-strategy-direction"><span className="gravity-page-eyebrow">GROWTH DIRECTION</span><h2>{strategy.kind === "product" ? strategy.positioning || "当前推广方向" : strategy.trackName || "当前账号方向"}</h2><p>每周 {strategy.cadence.reduce((total, item) => total + item.perWeek, 0)} 条计划内容 · {strategy.confirmedAt ? "策略已确认" : "策略待确认"}</p><div>{strategy.channelPriority.map(channel => <Badge key={channel} variant="secondary">{channelLabel(channel)}</Badge>)}</div></section>
      <details className="gravity-strategy-details" open={editing || detailsExpanded} onToggle={event=>setDetailsExpanded(event.currentTarget.open)}><summary><span>策略详情与调整<small>定位、目标、渠道与节奏 · 将方向落实到每一步</small></span><span className="gravity-detail-toggle">展开 / 收起</span></summary><div className="gravity-section-stack gravity-strategy-detail-body">
      {strategy.kind === "product" && (
        <Card className="gravity-strategy-section" data-tone="blue">
          <CardHeader>
            <CardTitle>策略要点</CardTitle>
          </CardHeader>
          <CardContent className={`space-y-2 text-sm ${editing ? "" : "gravity-strategy-brief"}`}>
            {editing ? (
              <ProductStrategyFields draft={draft as ProductStrategy} setDraft={setDraft as (s: Strategy) => void} />
            ) : (
              <>
                {strategy.positioning && (
                  <p data-tone="blue">
                    <span className="text-muted-foreground">一句话定位:</span>
                    <span className="selectable ml-1">{strategy.positioning}</span>
                  </p>
                )}
                {strategy.personas.length > 0 && (
                  <p className="selectable" data-tone="violet">
                    <span className="text-muted-foreground">目标画像:</span> {strategy.personas.join("、")}
                  </p>
                )}
                {strategy.sellingPoints.length > 0 && (
                  <p className="selectable" data-tone="teal">
                    <span className="text-muted-foreground">核心卖点:</span> {strategy.sellingPoints.join("、")}
                  </p>
                )}
                {strategy.topicDirections.length > 0 && (
                  <p className="selectable" data-tone="amber">
                    <span className="text-muted-foreground">选题方向:</span> {strategy.topicDirections.join("、")}
                  </p>
                )}
                {/* 评论证据:让用户看出选题方向是从哪儿来的(没有评论的档案不显示) */}
                {strategy.commentEvidence && (
                  <p className="text-xs text-muted-foreground">
                    本次生成参考了 {strategy.commentEvidence.commentCount} 条读者评论
                    {strategy.commentEvidence.topics.length > 0 &&
                      `,读者反复提到:${strategy.commentEvidence.topics.join(" / ")}`}
                  </p>
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}

      {strategy.kind === "personal" && (
        <Card className="gravity-strategy-section" data-tone="blue">
          <CardHeader>
            <CardTitle>定位要点</CardTitle>
          </CardHeader>
          <CardContent className={`space-y-2 text-sm ${editing ? "" : "gravity-strategy-brief"}`}>
            {editing ? (
              <PersonalStrategyFields draft={draft as PersonalStrategy} setDraft={setDraft as (s: Strategy) => void} />
            ) : (
              <>
                {strategy.persona && (
                  <p data-tone="blue">
                    <span className="text-muted-foreground">人设:</span>
                    <span className="selectable ml-1">{strategy.persona}</span>
                  </p>
                )}
                {strategy.differentiation && (
                  <p data-tone="teal">
                    <span className="text-muted-foreground">差异点:</span>
                    <span className="selectable ml-1">{strategy.differentiation}</span>
                  </p>
                )}
                {strategy.benchmarks.length > 0 && (
                  <p className="selectable" data-tone="violet">
                    <span className="text-muted-foreground">对标方向:</span> {strategy.benchmarks.join("、")}
                  </p>
                )}
                {strategy.contentPillars.length > 0 && (
                  <p className="selectable" data-tone="amber">
                    <span className="text-muted-foreground">内容支柱:</span> {strategy.contentPillars.join("、")}
                  </p>
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}

      <div className="gravity-strategy-detail-columns">
        <Card className="gravity-strategy-section" data-tone="teal">
          <CardHeader>
            <CardTitle>渠道优先级</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {!editing && strategy.channelPriority.length === 0 && (
              <p className="text-sm text-muted-foreground">未设置渠道优先级。</p>
            )}
            {editing && draft ? (
              <ChannelPriorityEditor
                channels={draft.channelPriority}
                onChange={(next) => updateDraft(setDraft, draft, { channelPriority: next })}
              />
            ) : (
              strategy.channelPriority.map((c, i) => (
                <div key={c} className="gravity-strategy-channel" data-channel={c}>
                  <span className="gravity-channel-rank">
                    {i + 1}
                  </span>
                  <ChannelIcon channel={c} size={32}/><strong>{channelLabel(c)}</strong><small>{i === 0 ? "优先投入" : "协同拓展"}</small>
                </div>
              ))
            )}
            {editing && (
              <p className="text-[11px] text-muted-foreground">
                拖动右侧手柄调整渠道顺序，也可使用键盘。每周发布数量请通过「重生成」调整。
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="gravity-strategy-section" data-tone="amber">
          <CardHeader>
            <CardTitle>30 天目标</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {!editing && strategy.goals30d.length === 0 && (
              <p className="text-sm text-muted-foreground">未设置量化目标。</p>
            )}
            {!editing &&
              strategy.goals30d.map((g, i) => (
                <div key={i} className="gravity-strategy-goal" data-tone={["blue", "violet", "teal", "amber"][i % 4]}>
                  <span className="text-muted-foreground">{g.metric}:</span>
                  <span className="selectable ml-1 font-medium">{g.target}</span>
                </div>
              ))}
            {editing && (
              <GoalEditor
                goals={(view as ProductStrategy | PersonalStrategy).goals30d}
                onChange={(goals) => updateDraft(setDraft, draft, { goals30d: goals })}
              />
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="gravity-strategy-section" data-tone="violet">
        <CardHeader>
          <CardTitle>内容节奏</CardTitle>
        </CardHeader>
        <CardContent>
          {strategy.cadence.length === 0 ? (
            <p className="text-sm text-muted-foreground">未设置节奏。</p>
          ) : (
            <div className="gravity-cadence-grid">
              {strategy.cadence.map((c) => (
                <div key={c.channel} className="gravity-cadence-item" data-channel={c.channel}>
                  <ChannelIcon channel={c.channel} size={36}/><span className="font-medium">{channelLabel(c.channel)}</span>
                  <strong>{c.perWeek}<small> 条 / 周</small></strong>
                </div>
              ))}
            </div>
          )}
          {editing && (
            <p className="mt-2 text-[11px] text-muted-foreground">
              内容节奏涉及结构改动,请用「重生成」。
            </p>
          )}
        </CardContent>
      </Card>

      </div></details>
      {!embedded && <section className="gravity-strategy-plan-section">
        <button type="button" className="gravity-strategy-plan-toggle" aria-expanded={planExpanded} aria-controls="growth-strategy-plan" onClick={() => setPlanExpanded((expanded) => !expanded)}>
          <span><strong>每周执行安排</strong><small>{planExpanded ? "查看任务与执行安排" : "先核对上方策略，确认后再安排创作任务"}</small></span>
          <span className="gravity-strategy-plan-toggle-label">{planExpanded ? "收起计划" : "展开计划"}<ChevronDown size={18} style={{ transform: planExpanded ? "rotate(180deg)" : undefined }}/></span>
        </button>
        <div id="growth-strategy-plan" className="gravity-strategy-board" hidden={!planExpanded}><PlanBoard embedded /></div>
      </section>}

      {!strategy.confirmedAt && !editing && (
        <p className="text-xs text-muted-foreground">
          确认策略后,可回到
          <button className="text-[#6d28d9] underline underline-offset-2" onClick={() => onNavigate("chat")}>
            对话
          </button>
          安排接下来 7 天。
        </p>
      )}
    </div>
  );
}

// ====== 编辑子组件 ======

/** 通用:数组字符串 tag 编辑器(增删) */
function TagArrayEditor({
  label,
  items,
  onChange,
  placeholder,
}: {
  label: string;
  items: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState("");
  return (
    <div className="space-y-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {items.map((it, i) => (
          <span
            key={i}
            className="flex items-center gap-1 rounded-md bg-violet-50 px-2 py-1 text-xs text-[#5b21b6]"
          >
            {it}
            <button
              type="button"
              className="text-[#5b21b6] hover:text-red-600"
              onClick={() => onChange(items.filter((_, j) => j !== i))}
              aria-label={`删除 ${it}`}
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && draft.trim()) {
              e.preventDefault();
              onChange([...items, draft.trim()]);
              setDraft("");
            }
          }}
          placeholder={placeholder ?? "输入后回车"}
          className="rounded-md border border-border px-2 py-1 text-xs outline-none focus:border-[#6d28d9]"
        />
      </div>
    </div>
  );
}

/** 30 天目标编辑器(metric + target 两列,行可删可加) */
function GoalEditor({
  goals,
  onChange,
}: {
  goals: Goal30d[];
  onChange: (next: Goal30d[]) => void;
}) {
  return (
    <div className="space-y-1.5">
      {goals.map((g, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <input
            value={g.metric}
            onChange={(e) => {
              const next = [...goals];
              next[i] = { ...g, metric: e.target.value };
              onChange(next);
            }}
            placeholder="指标(如 笔记数)"
            className="flex-1 rounded-md border border-border px-2 py-1 text-sm outline-none focus:border-[#6d28d9]"
          />
          <span className="text-muted-foreground">=</span>
          <input
            value={g.target}
            onChange={(e) => {
              const next = [...goals];
              next[i] = { ...g, target: e.target.value };
              onChange(next);
            }}
            placeholder="目标(如 30)"
            className="flex-1 rounded-md border border-border px-2 py-1 text-sm outline-none focus:border-[#6d28d9]"
          />
          <button
            type="button"
            className="text-muted-foreground hover:text-red-600"
            onClick={() => onChange(goals.filter((_, j) => j !== i))}
            aria-label="删除目标"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...goals, { metric: "", target: "" }])}
        className="mt-1 text-xs text-[#6d28d9] hover:underline"
      >
        + 添加目标
      </button>
    </div>
  );
}

/** 合并更新 draft(类似 React useReducer 的 dispatch 简化版) */
function updateDraft(
  setDraft: (s: Strategy | null) => void,
  draft: Strategy | null,
  patch: Partial<Strategy>,
) {
  if (!draft) return;
  setDraft({ ...draft, ...patch } as Strategy);
}

/** A 线(产品)编辑字段 */
function ProductStrategyFields({
  draft,
  setDraft,
}: {
  draft: ProductStrategy;
  setDraft: (s: Strategy) => void;
}) {
  return (
    <div className="space-y-3">
      <Field label="一句话定位" value={draft.positioning} onChange={(v) => setDraft({ ...draft, positioning: v })} />
      <TagArrayEditor
        label="目标画像"
        items={draft.personas}
        onChange={(v) => setDraft({ ...draft, personas: v })}
      />
      <TagArrayEditor
        label="核心卖点"
        items={draft.sellingPoints}
        onChange={(v) => setDraft({ ...draft, sellingPoints: v })}
      />
      <TagArrayEditor
        label="选题方向"
        items={draft.topicDirections}
        onChange={(v) => setDraft({ ...draft, topicDirections: v })}
      />
    </div>
  );
}

/** B 线(个人)编辑字段 */
function PersonalStrategyFields({
  draft,
  setDraft,
}: {
  draft: PersonalStrategy;
  setDraft: (s: Strategy) => void;
}) {
  return (
    <div className="space-y-3">
      <Field label="人设" value={draft.persona} onChange={(v) => setDraft({ ...draft, persona: v })} />
      <Field label="差异点" value={draft.differentiation} onChange={(v) => setDraft({ ...draft, differentiation: v })} />
      <TagArrayEditor
        label="对标方向"
        items={draft.benchmarks}
        onChange={(v) => setDraft({ ...draft, benchmarks: v })}
      />
      <TagArrayEditor
        label="内容支柱"
        items={draft.contentPillars}
        onChange={(v) => setDraft({ ...draft, contentPillars: v })}
      />
    </div>
  );
}

/** 单行文本字段(textarea,1~3 行) */
function Field({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={2}
        className="w-full rounded-md border border-border px-2 py-1.5 text-sm leading-relaxed outline-none focus:border-[#6d28d9]"
      />
    </div>
  );
}

function moveChannel(list: Channel[], from: number, to: number): Channel[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** 渠道优先级拖拽编辑器（零三方依赖：支持鼠标拖拽与键盘方向键/Space 排序）。 */
function ChannelPriorityEditor({
  channels,
  onChange,
}: {
  channels: Channel[];
  onChange: (next: Channel[]) => void;
}) {
  const [dragging, setDragging] = useState<Channel | null>(null);
  const [dragOver, setDragOver] = useState<Channel | null>(null);
  const [grabbed, setGrabbed] = useState<Channel | null>(null);

  return (
    <div className="space-y-1.5" role="list" aria-label="渠道优先级列表">
      {channels.map((channel, index) => {
        const isDragging = dragging === channel;
        const isOver = dragOver === channel && dragging !== null && dragging !== channel;
        const isGrabbed = grabbed === channel;
        return (
          <div
            key={channel}
            role="listitem"
            draggable
            onDragStart={(e) => {
              setDragging(channel);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", channel);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dragOver !== channel) setDragOver(channel);
            }}
            onDrop={(e) => {
              e.preventDefault();
              const source = dragging ?? (e.dataTransfer.getData("text/plain") as Channel);
              const from = channels.indexOf(source);
              const to = channels.indexOf(channel);
              if (from >= 0 && to >= 0 && from !== to) {
                onChange(moveChannel(channels, from, to));
              }
              setDragging(null);
              setDragOver(null);
            }}
            onDragEnd={() => {
              setDragging(null);
              setDragOver(null);
            }}
            className={`gravity-sortable-channel flex items-center gap-3 rounded-md border bg-card px-3 py-3 text-sm transition-colors ${
              isOver || isGrabbed ? "border-primary ring-1 ring-primary/40" : "border-border"
            } ${isDragging ? "opacity-50" : ""}`}
          >
            <span className="grid size-5 place-items-center rounded-full bg-violet-100 text-[11px] font-semibold text-[#6d28d9]">
              {index + 1}
            </span>
            <ChannelIcon channel={channel} size={42} />
            <span className="flex-1 font-medium">{channelLabel(channel)}</span>
            <button
              type="button"
              className="cursor-grab touch-none rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing"
              title="拖拽调整顺序(也可键盘方向键或 Space + 方向键)"
              aria-label={`调整${channelLabel(channel)}优先级，当前第${index + 1}位`}
              aria-pressed={isGrabbed}
              onClick={() => setGrabbed((cur) => (cur === channel ? null : channel))}
              onBlur={() => setGrabbed((cur) => (cur === channel ? null : cur))}
              onKeyDown={(e) => {
                if (e.key === " " || e.key === "Enter") {
                  e.preventDefault();
                  setGrabbed((cur) => (cur === channel ? null : channel));
                } else if (e.key === "Escape") {
                  setGrabbed(null);
                } else if (e.key === "ArrowUp" && index > 0) {
                  e.preventDefault();
                  onChange(moveChannel(channels, index, index - 1));
                } else if (e.key === "ArrowDown" && index < channels.length - 1) {
                  e.preventDefault();
                  onChange(moveChannel(channels, index, index + 1));
                }
              }}
            >
              <GripVertical className="size-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
