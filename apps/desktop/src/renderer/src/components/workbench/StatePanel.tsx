import { useEffect, useRef, useState } from "react";
import type { Diagnosis, Line, PersonalProfile, ProductProfile, Profile, Strategy } from "@gravity/core";
import { channelLabel } from "@gravity/core";
import { ArrowRight, ChevronDown, Pencil, RotateCcw, Target, CalendarDays, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { hasRealProfile } from "@gravity/core";

export type RecomputeStatusView =
  | { kind: "strategy" | "plan"; status: "running" }
  | { kind: "strategy" | "plan"; status: "error"; error: string };

export interface WbState {
  line: Line | null;
  profile: Profile | null;
  diagnosis: Diagnosis | null;
  strategy: Strategy | null;
  providerName: "proxy" | "deepseek" | "mock";
  /** 评审 #XXX:重算进度(running / error);null = 无任务 */
  recomputeStatus: RecomputeStatusView | null;
}

/**
 * 这条赛道推荐是不是**用户已经选定**的那一个。
 *
 * 判据是 B 线策略(定位方案)上的 `trackId` —— 选定赛道的动作就是让 agent 生成定位方案。
 * LLM 偶尔不返回 `trackId`(推荐项里它是可选的),那时退化为按名称比对:名称来自同一个
 * 赛道库,重名概率可忽略。
 *
 * 为什么要有这个判定:卡片原先**无条件**摆一个「选定」按钮,用户点过之后还催他选,
 * 看起来像没生效(2026-09-21 反馈)。
 */
export function isSelectedTrack(
  rec: { trackId?: string; trackName: string },
  strategy: Strategy | null,
): boolean {
  if (!strategy || strategy.kind !== "personal") return false;
  if (rec.trackId && strategy.trackId) return rec.trackId === strategy.trackId;
  return rec.trackName === strategy.trackName;
}

interface StatePanelProps {
  state: WbState;
  busy?: boolean;
  onPreset: (text: string) => void;
  onUpdateProfile: (fields: Record<string, unknown>) => Promise<void>;
  onConfirmStrategy: () => Promise<void>;
  onReset: () => void;
  /** 详情页入口(诊断/策略的完整视图已收敛到对应页面,§3.11) */
  onNavigate: (page: "diagnosis" | "strategy" | "calendar") => void;
  /** 在工作台内核对方向；缺省回退到跳转定位与规划。 */
  onReviewStrategy?: () => void;
  /** 在工作台内创建/定制计划；缺省回退到旧的聊天预设。 */
  onCreatePlan?: () => void;
  planBusy?: boolean;
  planError?: string;
  /**
   * 诊断跳转过来的目标 ProductProfile 字段。设置后 ProfileCard 自动进入编辑态
   * 并滚到该字段 + 给该字段加 ring 高亮。
   * Dogfooding 反馈(2026-09-10):pricing / positioning issue 跳工作台时,
   * 用户期望直接看到「自己在哪个字段上能改」,而不是看到档案概览 + 自己找。 */
  editField?: keyof ProductProfile | null;
  /**
   * 用户在 ProfileCard 退出编辑(保存 / 取消 / 字段高亮显示完后)清掉 App 顶层
   * highlightedIssue,避免下次手动进工作台还残留自动开编辑态。
   * 不传则自动开编辑但不通知外面(老行为,保留兼容)。 */
  onClearEditField?: () => void;
}

const PRODUCT_FIELDS: { key: keyof ProductProfile; label: string; multiline?: boolean }[] = [
  { key: "name", label: "产品名" },
  { key: "url", label: "网址" },
  { key: "problem", label: "解决什么问题", multiline: true },
  { key: "targetUsers", label: "目标用户", multiline: true },
  { key: "scenarios", label: "核心场景", multiline: true },
  { key: "differentiation", label: "差异化", multiline: true },
  { key: "pricing", label: "定价与商业模式" },
  { key: "notes", label: "备注", multiline: true },
];

const PERSONAL_FIELDS: { key: keyof PersonalProfile; label: string; multiline?: boolean; number?: boolean }[] = [
  { key: "name", label: "称呼" },
  { key: "background", label: "职业与背景", multiline: true },
  { key: "strengths", label: "擅长与优势", multiline: true },
  { key: "interests", label: "兴趣方向", multiline: true },
  { key: "timeBudgetHoursPerWeek", label: "每周可投入(小时)", number: true },
  { key: "resources", label: "可用资源", multiline: true },
  { key: "monetizationGoal", label: "变现目标" },
  { key: "notes", label: "备注", multiline: true },
];

function KV({ label, value }: { label: string; value?: string | number | null }) {
  if (value === undefined || value === null || value === "") return null;
  return (
    <div className="text-sm">
      <span className="text-muted-foreground">{label}:</span>
      <span className="selectable">{String(value)}</span>
    </div>
  );
}

function ProfileCard({
  profile,
  onUpdate,
  editField,
  onClearEditField,
}: {
  profile: Profile;
  onUpdate: (fields: Record<string, unknown>) => Promise<void>;
  /**
   * 诊断跳转带来的目标字段。
   * - 设置且当前 profile 包含此字段 → 自动 beginEdit + scrollIntoView + 加 ring
   * - 字段不在当前 profile(如 B 线或个人档案)→ 不动,跟普通进入一致
   * - 字段变化(如再来一条新 issue)→ 重新 beginEdit 滚到新字段 */
  editField?: keyof ProductProfile | null;
  /** 用户完成一次编辑意图后清掉 App 顶层 highlightedIssue,避免下次手动进工作台残留自动开编辑 */
  onClearEditField?: () => void;
}) {
  const [editing, setEditing] = useState(editField != null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  /** 自动保存态机: idle(无未保存变更) | pending(用户改了字段,debounce 中) | saving | saved | error */
  const [saveStatus, setSaveStatus] = useState<"idle" | "pending" | "saving" | "saved" | "error">("idle");
  const fields = profile.kind === "product" ? PRODUCT_FIELDS : PERSONAL_FIELDS;
  const debounceRef = useRef<number | null>(null);
  const savedTimerRef = useRef<number | null>(null);

  function beginEdit() {
    const d: Record<string, string> = {};
    for (const f of fields)
      d[f.key as string] = String((profile as unknown as Record<string, unknown>)[f.key as string] ?? "");
    setDraft(d);
    setEditing(true);
  }

  /** 把当前 draft 序列化(数字字段转 number),用于 debounce 与显式保存 */
  function serialize(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      const v = draft[f.key as string] ?? "";
      out[f.key as string] = "number" in f && f.number ? Number(v) || 0 : v;
    }
    return out;
  }

  /** debounce 自动保存:1s 内无输入触发写入;切换 profile / 卸载时 flush */
  useEffect(() => {
    if (!editing) return;
    const currentDraft = JSON.stringify(serialize());
    // 与上次草稿完全一致 → 不触发保存
    if (currentDraft === lastDraftSnapshotRef.current) return;
    lastDraftSnapshotRef.current = currentDraft;
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    setSaveStatus("pending");
    debounceRef.current = window.setTimeout(() => {
      void flushSave();
    }, 1000);
    return () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    };
  }, [draft, editing]);

  const lastDraftSnapshotRef = useRef<string>("");

  async function flushSave() {
    setSaveStatus("saving");
    try {
      await onUpdate(serialize());
      setSaveStatus("saved");
      // 2s 后回到 idle(给用户看「已保存」反馈)
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
      savedTimerRef.current = window.setTimeout(() => setSaveStatus("idle"), 2000);
    } catch {
      setSaveStatus("error");
    }
  }

  async function save() {
    // 显式点保存:立刻 flush,取消 debounce
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    await flushSave();
    setEditing(false);
    onClearEditField?.();
  }

  function cancelEdit() {
    // 取消时若有 pending 保存,撤销(回滚 profile 是 Workbench 触发 state-changed,
    // 这里不主动拉 —— 用户点「取消」即丢失草稿,这是原版行为)
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    setDraft({});
    setEditing(false);
    onClearEditField?.();
  }

  /**
   * Dogfooding 反馈(2026-09-10):诊断跳转过来要直接看到目标字段高亮 + 编辑态打开。
   * 时序:
   * 1. editField 变化(新 issue / 切档案)→ beginEdit() 把 draft 从当前 profile 初始化
   * 2. 等下一帧 DOM 渲染完(输入框已挂载)→ scrollIntoView 让字段出现在视野中
   * 3. 字段 DOM 上加 ring-2 高亮 —— 编辑态里 Input / Textarea 上 ring 会跟随聚焦自然消失,
   *    所以额外用一个 div 包一层用 ring 包围整个字段组
   *
   * 仅当 profile 是 product 且 editField 在当前 fields 里才生效 —— 否则不该误触编辑。
   * 字段 ring 高亮 2s 后淡出:用 React state(highlightedField)驱动,不用 dataset
   * 黑魔法 —— 评审 #273 §3 指出 dataset.highlight = "false" 是死代码,isTarget
   * 完全由 props 驱动,DOM data-attr 改了不影响 render。改用 state 后:
   * - useEffect setTimeout 2s 后 setHighlightedField(null) → 渲染层 showRing 变 false → ring 消失
   * - cleanup / 组件卸载时清 timer,避免 setState 在卸载组件上报错 */
  const lastEditFieldRef = useRef<keyof ProductProfile | null>(null);
  /** 当前正在高亮显示的字段(2s 内 ring 在,2s 后被 effect 设为 null)。 */
  const [highlightedField, setHighlightedField] = useState<keyof ProductProfile | null>(null);
  useEffect(() => {
    // 评审 #273 §2:editField 变 null 必须重置 lastEditFieldRef,否则下次同 area 跳转
    // (诊断页 → 跳 → 工作台编辑保存 → 高亮清掉 → 再点「去调定价」)会在 ref 早退,不重新触发
    // beginEdit / scroll / ring。新一次 navigateWithIssue 应该视为「新一轮」。 */
    if (!editField) {
      lastEditFieldRef.current = null;
      setHighlightedField(null);
      return;
    }
    if (profile.kind !== "product") return;
    if (!fields.some((f) => f.key === editField)) return;
    // 同一字段重复触发不重复 beginEdit(避免覆盖用户已开始编辑的 draft)
    if (lastEditFieldRef.current === editField) return;
    lastEditFieldRef.current = editField;
    beginEdit();
    // 等下一帧(否则 DOM 上还没有 #profile-field-<key>)
    const raf = requestAnimationFrame(() => {
      const el = document.getElementById(`profile-field-${String(editField)}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    // 字段 ring 高亮:立即置上,2s 后 React state 翻转,渲染层自然淡出
    setHighlightedField(editField);
    const ringTimer = window.setTimeout(() => {
      setHighlightedField((current) => (current === editField ? null : current));
    }, 2000);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(ringTimer);
    };
  }, [editField, profile, fields]);

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle className="text-sm">
          {profile.kind === "product" ? "产品档案" : "个人档案"}
        </CardTitle>
        {!editing && (
          <Button variant="ghost" size="sm" onClick={beginEdit}>
            <Pencil /> 编辑
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-2">
        {editing ? (
          <div className="space-y-2.5">
            {fields.map((f) => {
              /** Dogfooding 反馈:跳转过来时,目标字段额外 ring 2s 让用户一眼看出「这字段就是要改的」。
               *  isTarget 用于 autoFocus(整个编辑期都聚焦);showRing 用于 ring 高亮(2s 后淡出,
               *  不干扰后续编辑)。评审 #273 §3:showRing 由 highlightedField state 驱动,
               *  不是 dataset DOM 黑魔法(react 不读 data-attr)。 */
              const isTarget = editField === f.key && profile.kind === "product";
              const showRing = isTarget && highlightedField === f.key;
              return (
                <div
                  key={f.key as string}
                  id={`profile-field-${String(f.key)}`}
                  className={cn(
                    "space-y-1 rounded-md p-1 transition-all",
                    showRing && "ring-2 ring-violet-400 ring-offset-1 ring-offset-background",
                  )}
                >
                  <Label className="text-xs text-muted-foreground">{f.label}</Label>
                  {f.multiline ? (
                    <Textarea
                      rows={2}
                      value={draft[f.key as string] ?? ""}
                      onChange={(e) => setDraft((d) => ({ ...d, [f.key as string]: e.target.value }))}
                      autoFocus={isTarget}
                    />
                  ) : (
                    <Input
                      type={"number" in f && f.number ? "number" : "text"}
                      value={draft[f.key as string] ?? ""}
                      onChange={(e) => setDraft((d) => ({ ...d, [f.key as string]: e.target.value }))}
                      autoFocus={isTarget}
                    />
                  )}
                </div>
              );
            })}
            <div className="flex items-center gap-2 pt-1">
              <Button size="sm" loading={saveStatus === "saving"} onClick={() => void save()}>
                {saveStatus === "saving" ? "保存中…" : "立即保存"}
              </Button>
              <Button size="sm" variant="ghost" onClick={cancelEdit}>
                取消
              </Button>
              {/* 自动保存状态:pending / saving / saved / error 实时反馈;idle 不显示 */}
              {saveStatus !== "idle" && (
                <span
                  className={cn(
                    "ml-auto text-[11px]",
                    saveStatus === "pending" && "text-muted-foreground",
                    saveStatus === "saving" && "text-muted-foreground",
                    saveStatus === "saved" && "text-emerald-600",
                    saveStatus === "error" && "text-destructive",
                  )}
                >
                  {saveStatus === "pending" && "1 秒后自动保存…"}
                  {saveStatus === "saving" && "保存中…"}
                  {saveStatus === "saved" && "已保存 ✓"}
                  {saveStatus === "error" && "保存失败"}
                </span>
              )}
            </div>
          </div>
        ) : (
          fields.map((f) => (
            <KV
              key={f.key as string}
              label={f.label}
              value={(profile as unknown as Record<string, string | number | undefined>)[f.key as string]}
            />
          ))
        )}
      </CardContent>
    </Card>
  );
}

const READINESS_META: Record<string, { label: string; variant: "success" | "warning" | "destructive" }> = {
  ready: { label: "可以开推", variant: "success" },
  risky: { label: "有隐患,可边推边改", variant: "warning" },
  not_ready: { label: "建议先整改", variant: "destructive" },
};

function NavLink({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      className="flex shrink-0 items-center gap-0.5 text-xs text-[#6d28d9] hover:underline"
      onClick={onClick}
    >
      {children} <ArrowRight className="size-3" />
    </button>
  );
}

/** 状态摘要卡:诊断 / 赛道 / 策略的状态 badge 与详情页入口(§3.11 收敛后的形态) */
function SummaryCard({
  profile,
  diagnosis,
  strategy,
  onPreset,
  onConfirmStrategy,
  onNavigate,
  onReviewStrategy,
  onCreatePlan,
  planBusy,
  planError,
  busy,
}: {
  profile: Profile;
  diagnosis: Diagnosis | null;
  strategy: Strategy | null;
  onPreset: (t: string) => void;
  onConfirmStrategy: () => Promise<void>;
  onNavigate: (page: "diagnosis" | "strategy" | "calendar") => void;
  onReviewStrategy: () => void;
  onCreatePlan: () => void;
  planBusy: boolean;
  planError: string;
  busy: boolean;
}) {
  const recs = diagnosis?.trackRecommendations ?? [];
  /** 策略已确认后诊断块折叠(避免重复展示已完成的旧信息,
   * 释放右侧 408px 空间给渠道 / 策略 / 操作);默认收起,
   * 用户可点开看回历史诊断 */
  const [diagnosisOpen, setDiagnosisOpen] = useState(Boolean(!strategy?.confirmedAt && diagnosis));
  // 评审 §3 M2 dogfooding:诊断与策略独立 timeline,strategy 实体不存 diagnosisId,
  // 没有自动同步机制。诊断后策略可能过时(诊断.createdAt > 策略.createdAt),banner
  // 提示用户让 agent 重调 draft_product_strategy 同步。
  const diagnosisNewer =
    diagnosis !== null &&
    strategy !== null &&
    diagnosis.createdAt > strategy.createdAt;
  return (
    <Card>
      <CardContent className="space-y-2.5">
        {diagnosisNewer && (
          <div
            className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800"
            data-testid="state-mismatch-banner"
          >
            <strong>诊断已更新，推广方向可能过时</strong>。
            请让合伙人重新整理推广方向；或在「定位与规划」里核对后确认。
          </div>
        )}
        {/* 诊断 / 赛道推荐 —— 已确认策略后默认折叠 */}
        {profile.kind === "product" ? (
          diagnosis ? (
            <div className="rounded-md border border-border">
              <button
                type="button"
                onClick={() => setDiagnosisOpen((v) => !v)}
                aria-expanded={diagnosisOpen}
                className="gravity-context-diagnosis-summary flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/40"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Badge className="shrink-0 whitespace-nowrap" variant={READINESS_META[diagnosis.readiness]?.variant ?? "warning"}>
                    {READINESS_META[diagnosis.readiness]?.label ?? diagnosis.readiness}
                  </Badge>
                  <span className="line-clamp-1 text-xs text-muted-foreground">{diagnosis.summary}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <NavLink onClick={() => onNavigate("diagnosis")}>查看</NavLink>
                  <ChevronDown
                    className={cn(
                      "size-3.5 text-muted-foreground/60 transition-transform",
                      diagnosisOpen ? "rotate-180" : "-rotate-90",
                    )}
                  />
                </div>
              </button>
              {diagnosisOpen && (
                <div className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
                  {diagnosis.issues.length > 0 ? (
                    <ul className="list-disc space-y-0.5 pl-4">
                      {diagnosis.issues.map((i, idx) => (
                        <li key={idx}>
                          <span className="text-foreground/80">{i.area} · {i.severity}</span>:{i.detail}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>无问题</p>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-center text-xs text-muted-foreground">档案已建，尚未完成诊断。</p>
              <Button size="sm" variant="outline" className="w-full" disabled={busy} onClick={() => onPreset("请根据我的产品档案生成推广诊断")}>
                {busy ? "正在处理…" : "生成推广诊断"}
              </Button>
            </div>
          )
        ) : recs.length > 0 ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">赛道推荐({recs.length})</span>
              <NavLink onClick={() => onNavigate("strategy")}>查看全部</NavLink>
            </div>
            {recs.map((rec, i) => {
              const selected = isSelectedTrack(rec, strategy);
              return (
                <div
                  key={i}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-md border px-3 py-2",
                    selected ? "border-primary/40 bg-primary/5" : "border-border",
                  )}
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{rec.trackName}</div>
                    <div className="text-xs text-muted-foreground">
                      匹配 {rec.fitScore}
                      {selected ? " · 当前" : ""}
                    </div>
                  </div>
                  {selected ? (
                    <Badge variant="success">已选定</Badge>
                  ) : (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        onPreset(
                          `我选定赛道「${rec.trackName}」${rec.trackId ? `(id:${rec.trackId})` : ""},请生成账号定位方案`,
                        )
                      }
                    >
                      选定
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        ) : strategy?.kind === "personal" ? (
          <p className="text-center text-xs text-muted-foreground">已选定赛道：{strategy.trackName}</p>
        ) : (
          <div className="space-y-2">
            <p className="text-center text-xs text-muted-foreground">档案已建，尚未生成可选赛道。</p>
            <Button size="sm" variant="outline" className="w-full" disabled={busy} onClick={() => onPreset("请根据我的个人档案生成赛道推荐，让我选择赛道")}>
              {busy ? "正在处理…" : "生成赛道推荐"}
            </Button>
          </div>
        )}
        {/* 注:这里原先还有一份「诊断 / 赛道推荐」块(旧版一行式诊断 + 同一份赛道推荐列表)。
            d2bbb48(#127 对话区 Polish)插入上面那份带折叠诊断的新块时忘了删旧块,导致 B 线
            档案的赛道推荐在同一面板渲染两遍、内容完全一致(2026-09-18 反馈)。 */}

        {/* 策略 / 定位方案 */}
        {strategy ? (
          <div className="gravity-context-strategy-summary flex flex-wrap items-center justify-between gap-3 rounded-md border border-border px-3 py-3">
            <Badge className="shrink-0 whitespace-nowrap" variant={strategy.confirmedAt ? "success" : "warning"}>
              {strategy.confirmedAt ? "策略已确认" : "策略待确认"}
            </Badge>
            <div className="flex items-center gap-2">
              {!strategy.confirmedAt && (
                <Button size="sm" disabled={busy} onClick={() => void onConfirmStrategy()}>
                  确认
                </Button>
              )}
              <NavLink onClick={onReviewStrategy}>查看策略</NavLink>
            </div>
          </div>
        ) : (
          profile.kind === "product" && diagnosis && (
            <Button
              size="sm"
              variant="outline"
              className="w-full"
              disabled={busy}
              onClick={() =>
                onPreset(
                  profile.kind === "product"
                    ? "诊断结论我看过了,请基于它生成推广策略卡"
                    : "请根据我的档案和赛道生成账号定位方案",
                )
              }
            >
              生成{profile.kind === "product" ? "推广策略卡" : "账号定位方案"}
            </Button>
          )
        )}

        {strategy?.confirmedAt && (
          <>
            <Button size="sm" variant="outline" className="w-full" disabled={busy || planBusy} onClick={onCreatePlan}>
              {planBusy ? "正在整理已聊定的安排…" : "创建/定制计划"}
            </Button>
            {planError && <p role="alert" className="text-xs text-destructive">{planError}</p>}
          </>
        )}

        {/* 渠道速览(策略已生成时) */}
        {strategy && (
          <p className="text-center text-xs text-muted-foreground">
            渠道:{strategy.channelPriority.map((c) => channelLabel(c)).join(" > ")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export default function StatePanel({
  state,
  busy = false,
  onPreset,
  onUpdateProfile,
  onConfirmStrategy,
  onReset,
  onNavigate,
  onReviewStrategy,
  onCreatePlan,
  planBusy = false,
  planError = "",
  editField,
  onClearEditField,
}: StatePanelProps) {
  /**
   * ⚠️ `profile` 可能是个**空壳** `{}`(truthy!)—— 服务端租户迁移种的 default 档案,
   * 或本地选完轨道还没建档时的占位。直接当档案用,下面 `profile.id.slice(-8)` 就是
   * 一次**白屏**(2026-09-28 真机跑出来的:新账号选完「推广我的产品」整页空白)。
   * 判据与主进程同一个(core 的 `hasRealProfile`),别在这儿另写。
   */
  const { diagnosis, strategy } = state;
  const profile = hasRealProfile(state.profile) ? state.profile : null;
  const reviewStrategy = onReviewStrategy ?? (() => onNavigate("strategy"));
  const openDirection = () => strategy ? reviewStrategy() : onPreset("请先帮我确定创作方向，一次只问一个必要的问题。");
  const createPlan = onCreatePlan ?? (() => onPreset("请安排接下来 7 天"));

  return (
    <div className="gravity-live-context flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <span className="text-sm font-semibold">这次对话的背景</span>
        <Button variant="ghost" size="sm" onClick={onReset} title="重新选择轨道(数据保留在库中)">
          <RotateCcw /> 重新开始
        </Button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {!profile && (
          <div className="pt-8 text-center text-sm text-muted-foreground">
            <p>
              {state.profile?.setupStatus === "pending" ? "工作空间已保存，资料待完善。" : "还没有档案。"}
              <br />
              {state.profile?.setupStatus === "pending" ? "可以继续聊天补充资料，也可以随时切换回来继续。" : "在左侧对话中告诉我你的信息,档案会出现在这里。"}
            </p>
            <Button size="sm" variant="outline" className="mt-3" onClick={() => onPreset("请从一个具体场景带我开始，一次只问我一个必要的问题。")}>开始和合伙人聊聊</Button>
          </div>
        )}
        {profile && <section className="gravity-context-map"><button onClick={openDirection}><Target size={22}/><span><strong>创作方向</strong><small>{strategy ? (strategy.kind === "personal" ? strategy.trackName || profile.name : strategy.positioning || profile.name) : "还没确定，先一起定方向"}</small></span><ArrowRight size={15}/></button><button onClick={()=>onNavigate("calendar")}><CalendarDays size={22}/><span><strong>当前计划</strong><small>{strategy?.confirmedAt ? "围绕已确认的策略继续执行" : "先确认方向，再安排创作"}</small></span><ArrowRight size={15}/></button><div className="gravity-context-merge" aria-hidden="true"><i/><i/><i/></div><button className="gravity-context-preset" onClick={()=>onPreset("结合当前工作空间，给我今天最值得推进的一项创作建议。 ")}><Sparkles size={23}/><span><strong>让建议贴合当前工作空间</strong><small>和合伙人推敲今天的下一步</small></span><ArrowRight size={15}/></button></section>}
        {profile && (
          <details open={Boolean(editField) || undefined} className="rounded-xl border border-border/70 bg-card/40 px-3 py-2">
            <summary className="cursor-pointer select-none text-xs font-medium text-muted-foreground hover:text-foreground">
              展开档案与策略详情
            </summary>
            <div className="mt-3 space-y-3">
              <ProfileCard
                profile={profile}
                onUpdate={onUpdateProfile}
                editField={editField ?? null}
                onClearEditField={onClearEditField}
              />
              <SummaryCard
                busy={busy}
                profile={profile}
                diagnosis={diagnosis}
                strategy={strategy}
                onPreset={onPreset}
                onConfirmStrategy={onConfirmStrategy}
                onNavigate={onNavigate}
                onReviewStrategy={reviewStrategy}
                onCreatePlan={createPlan}
                planBusy={planBusy}
                planError={planError}
              />
            </div>
          </details>
        )}
      </div>
    </div>
  );
}
