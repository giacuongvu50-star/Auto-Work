import { useEffect, useMemo, useState } from "react";
import { ArrowRight, BarChart3, CheckCircle2, Clock, Link2, ShieldAlert, Sparkles } from "lucide-react";
import type { MediaAccount, PlanTask, PublishOverviewItem } from "@gravity/core";
import { findUnhealthyAccounts } from "@/components/layout/AccountHealthBanner";

interface TodayOverviewCardProps {
  profileId: string;
  tasks: PlanTask[];
  onNavigate: (page: "calendar" | "review" | "data" | "accounts" | "canvas") => void;
}

function localTodayIso(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function summarizeRecentPerformance(items: PublishOverviewItem[]) {
  const publishedCount = items.length;
  let totalViews = 0;
  let totalInteractions = 0;
  let topWork: { title: string; views: number } | null = null;

  for (const item of items) {
    const m = item.latestMetric;
    if (!m) continue;
    const views = Number(m.views) || 0;
    const savesOrCollects = Number((m as { saves?: number; collects?: number }).saves ?? (m as { collects?: number }).collects) || 0;
    const interactions = (Number(m.likes) || 0) + (Number(m.comments) || 0) + (Number(m.shares) || 0) + savesOrCollects;
    totalViews += views;
    totalInteractions += interactions;
    if (!topWork || views > topWork.views) {
      topWork = { title: item.task?.topic || item.record.url || "已发布作品", views };
    }
  }

  return { publishedCount, totalViews, totalInteractions, topWork };
}

export default function TodayOverviewCard({ profileId, tasks, onNavigate }: TodayOverviewCardProps) {
  const [overviewItems, setOverviewItems] = useState<PublishOverviewItem[]>([]);
  const [accounts, setAccounts] = useState<MediaAccount[]>([]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const [ov, acc] = await Promise.allSettled([
        window.gravity?.publish?.overview?.() ?? Promise.resolve([]),
        window.gravity?.accounts?.list?.("profile") ?? Promise.resolve([]),
      ]);
      if (!alive) return;
      if (ov.status === "fulfilled" && Array.isArray(ov.value)) {
        setOverviewItems(ov.value as PublishOverviewItem[]);
      }
      if (acc.status === "fulfilled" && Array.isArray(acc.value)) {
        setAccounts(acc.value as MediaAccount[]);
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [profileId]);

  const todayIso = useMemo(() => localTodayIso(), []);
  const planned = useMemo(() => tasks.filter((t) => t.status !== "skipped"), [tasks]);
  const todayTasks = useMemo(() => planned.filter((t) => t.date === todayIso), [planned, todayIso]);
  const reviewCount = useMemo(() => planned.filter((t) => t.status === "review").length, [planned]);
  const publishedTasksCount = useMemo(() => planned.filter((t) => t.status === "published").length, [planned]);
  const progressBase = todayTasks.length > 0 ? todayTasks : planned;
  const progressDone = progressBase.filter((t) => t.status === "published" || t.status === "ready").length;
  const progressPct = progressBase.length > 0 ? Math.round((progressDone / progressBase.length) * 100) : 0;

  const perf = useMemo(() => summarizeRecentPerformance(overviewItems), [overviewItems]);
  const linkedAccounts = useMemo(() => accounts.filter((a) => a.linkedToProfile !== false), [accounts]);
  const unhealthyCount = useMemo(() => findUnhealthyAccounts(linkedAccounts).length, [linkedAccounts]);

  return (
    <section
      aria-label="今日一屏运营总览"
      className="wb-glass mb-5 grid grid-cols-1 gap-3 rounded-2xl border border-border/80 p-4 md:grid-cols-3"
    >
      {/* 1. 今日待办进度 */}
      <div className="flex flex-col justify-between gap-2.5 rounded-xl bg-background/55 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Clock className="size-3.5 text-primary" />
            {todayTasks.length > 0 ? `今日排期进度（${todayIso.slice(5)}）` : "本轮任务进度"}
          </span>
          <span className="text-xs font-semibold tabular-nums text-primary">{progressPct}%</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {todayTasks.length > 0
              ? `今日 ${todayTasks.length} 条 · 待审 ${reviewCount} 条`
              : `共 ${planned.length} 条 · 已发 ${publishedTasksCount} · 待审 ${reviewCount}`}
          </span>
          <button
            type="button"
            onClick={() => onNavigate(reviewCount > 0 ? "review" : "calendar")}
            className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
          >
            {reviewCount > 0 ? `去审 ${reviewCount} 篇` : "看日历"}
            <ArrowRight className="size-3" />
          </button>
        </div>
      </div>

      {/* 2. 近期数据速报 */}
      <div className="flex flex-col justify-between gap-2 rounded-xl bg-background/55 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <BarChart3 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
            近期数据速报
          </span>
          <span className="text-[11px] text-muted-foreground tabular-nums">已入账 {perf.publishedCount} 篇</span>
        </div>
        {perf.publishedCount > 0 ? (
          <div className="flex items-baseline gap-4">
            <div>
              <div className="text-lg font-bold tabular-nums text-foreground">{perf.totalViews.toLocaleString()}</div>
              <div className="text-[11px] text-muted-foreground">累计阅读 / 播放</div>
            </div>
            <div>
              <div className="text-lg font-bold tabular-nums text-foreground">{perf.totalInteractions.toLocaleString()}</div>
              <div className="text-[11px] text-muted-foreground">赞 · 藏 · 评</div>
            </div>
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-muted-foreground">
            发布作品并登记链接后，这里自动汇总曝光与互动速报。
          </p>
        )}
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="truncate text-[11px] text-muted-foreground">
            {perf.topWork ? `最佳：${perf.topWork.title}` : "支持审核页贴链接快速入账"}
          </span>
          <button
            type="button"
            onClick={() => onNavigate("data")}
            className="inline-flex shrink-0 items-center gap-1 font-medium text-primary hover:underline"
          >
            数据中心
            <ArrowRight className="size-3" />
          </button>
        </div>
      </div>

      {/* 3. 账号连接 & 创作直达 */}
      <div className="flex flex-col justify-between gap-2 rounded-xl bg-background/55 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
            {unhealthyCount > 0 ? (
              <ShieldAlert className="size-3.5 text-amber-600 dark:text-amber-400" />
            ) : (
              <Link2 className="size-3.5 text-sky-600 dark:text-sky-400" />
            )}
            账号连接状态
          </span>
          {unhealthyCount > 0 ? (
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
              {unhealthyCount} 个需续签
            </span>
          ) : linkedAccounts.length > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="size-3" /> {linkedAccounts.length} 个正常
            </span>
          ) : (
            <span className="text-[11px] text-muted-foreground">尚未绑定</span>
          )}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {unhealthyCount > 0
            ? "检测到部分渠道登录态失效或连续失败，建议先续签再发稿。"
            : "可直接进创作画布做 3:4 封面加字套图、AI 一鱼多吃配文或视频成片。"}
        </p>
        <div className="flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            onClick={() => onNavigate("accounts")}
            className="inline-flex items-center gap-1 font-medium text-muted-foreground hover:text-foreground"
          >
            {unhealthyCount > 0 ? "立即续签账号" : "管理发布账号"}
          </button>
          <button
            type="button"
            onClick={() => onNavigate("canvas")}
            className="inline-flex items-center gap-1 rounded-full bg-primary/12 px-2.5 py-1 font-medium text-primary hover:bg-primary/20"
          >
            <Sparkles className="size-3" />
            进入创作画布
          </button>
        </div>
      </div>
    </section>
  );
}
