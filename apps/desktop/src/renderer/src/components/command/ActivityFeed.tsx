import { useCallback, useEffect, useState } from "react";
import { buildActivityFeed, describeActivityTime, type ActivityItem, type ActivityKind } from "@gravity/core";
import { AlertTriangle, BarChart3, CalendarCheck, FileText, PenLine, RefreshCw, Send } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * 「最近发生」——(docs/45)工作台上唯一一处按**时间**讲事情的地方。
 *
 * 它不是事件日志:内容全部从已落库的数据推导(见 core 的 `buildActivityFeed`),
 * 所以**打开就有历史**,而不是装完一片空白。代价是过程性的事(工具跑了多久、
 * 重试了几次)进不来 —— 那些没落库。
 *
 * 实时性走现有事件:`plan:event` / `publish:event` 一来就重拉一次,不另起轮询。
 */
const PAGE_SIZE = 6;

const ICON: Record<ActivityKind, typeof Send> = {
  "plan-created": CalendarCheck,
  "content-generated": PenLine,
  published: Send,
  "publish-failed": AlertTriangle,
  "metrics-captured": BarChart3,
  "account-synced": RefreshCw,
  "weekly-review": FileText,
};

/** 只有「失败」需要在一排灰字里被一眼看到;其余不抢注意力 */
const TONE: Partial<Record<ActivityKind, string>> = {
  "publish-failed": "text-destructive",
};

export default function ActivityFeed({ onNavigate }: { onNavigate: (page: string) => void }) {
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  /** 渲染时取一次「现在」:每条各自 Date.now() 会让同一屏出现不一致的相对时间 */
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const [plan, contents, overview, jobs, accounts, reviews] = await Promise.all([
        window.gravity.plan.get(),
        window.gravity.content.list(),
        window.gravity.publish.overview(),
        window.gravity.publish.listJobs(),
        window.gravity.accounts.list(),
        window.gravity.review.list(),
      ]);
      setItems(buildActivityFeed({
        plan: plan as never,
        contents: contents as never,
        overview: overview as never,
        jobs: jobs as never,
        accounts: accounts as never,
        reviews: reviews as never,
      }, Number.MAX_SAFE_INTEGER));
      setNow(Date.now());
      setError(null);
    } catch (e) {
      // 区分「没有动态」与「读不出来」——后者要说出来,不然用户以为自己什么都没干过
      setError(e instanceof Error ? e.message : "读取失败");
    }
  }, []);

  useEffect(() => {
    void load();
    const offPlan = window.gravity.plan.onEvent(() => void load());
    const offPublish = window.gravity.publish.subscribe(() => void load());
    return () => { offPlan(); offPublish(); };
  }, [load]);

  const pageCount = Math.max(1, Math.ceil((items?.length ?? 0) / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageItems = items?.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE) ?? [];

  return (
    <section className="gravity-activity-panel" data-testid="activity-feed">
      <div className="gravity-panel-heading">
        <div><span className="gravity-page-eyebrow">ACTIVITY</span><h2>最近发生</h2><p>按时间回看已保存的创作与发布进展</p></div>
        <button type="button" onClick={() => void load()} className="gravity-panel-action">
          刷新
        </button>
      </div>

      {error && <p role="alert" className="text-xs text-destructive">读不出最近动态:{error}</p>}

      {!error && items === null && <p className="text-xs text-muted-foreground">加载中…</p>}

      {!error && items?.length === 0 && (
        /* 空态不写「暂无动态」—— 那是一句废话。直接说下一步该干什么 */
        <p className="text-xs text-muted-foreground">
          还没有可记录的动作。先在「工作台」里聊清楚想法,安排接下来 7 天之后,这里会按时间列出你做过的事。
        </p>
      )}

      {!error && items && items.length > 0 && (
        <ul className="gravity-activity-list">
          {pageItems.map((item) => {
            const Icon = ICON[item.kind];
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => item.target && onNavigate(item.target.page)}
                  disabled={!item.target}
                  className={cn(
                    "gravity-activity-row",
                    item.target ? "hover:bg-muted/50" : "cursor-default",
                  )}
                >
                  <Icon className={cn("mt-0.5 size-5 shrink-0 text-muted-foreground", TONE[item.kind])} />
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-sm", TONE[item.kind] ?? "text-foreground")}>{item.title}</span>
                    {item.detail && <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{describeActivityTime(item.at, now)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {!error && items && items.length > 0 && <nav className="gravity-activity-pagination" aria-label="最近发生分页">
        <span aria-live="polite">共 {items.length} 条 · 第 {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, items.length)} 条</span>
        <div><button type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>上一页</button><label className="gravity-activity-page-select"><span className="sr-only">选择页码</span><select value={currentPage} onChange={(event) => setPage(Number(event.target.value))}>{Array.from({ length: pageCount }, (_, index) => <option key={index + 1} value={index + 1}>第 {index + 1} 页</option>)}</select><span>/ {pageCount} 页</span></label><button type="button" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>下一页</button></div>
      </nav>}
    </section>
  );
}
