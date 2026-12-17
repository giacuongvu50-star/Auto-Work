import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Check, CheckCircle2, ClipboardPaste, Copy, ExternalLink, FolderDown, Link2, Loader2, ShieldCheck } from "lucide-react";
import type { Asset, Channel, GeneratedContent, Plan, PlanTask } from "@gravity/core";
import { BLOCKING_COMPLIANCE_KINDS, CHANNEL_LABELS, buildComplianceReport } from "@gravity/core";
import ChannelIcon from "@/components/layout/ChannelIcon";
import ContentDocument from "@/components/content/workspace/drafts/ContentDocument";
import LoadErrorBar from "@/components/LoadErrorBar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyStateCard } from "@/components/ui/EmptyStateCard";
import { useReportSelection } from "@/components/chat/ViewContextProvider";
import { isCanvasContentApproved, markCanvasContentApproved } from "@/lib/canvasReviewState";
import { copyTextToClipboard, formatPublishCopy } from "@/lib/formatPublishCopy";

const CREATOR_PUBLISH_URLS: Record<Channel, { label: string; url: string }> = {
  xiaohongshu: { label: "小红书创作服务平台", url: "https://creator.xiaohongshu.com/publish/publish" },
  douyin: { label: "抖音创作者中心", url: "https://creator.douyin.com/creator-micro/content/publish" },
  bilibili: { label: "B 站创作中心", url: "https://member.bilibili.com/platform/upload/text/apply" },
  zhihu: { label: "知乎创作中心", url: "https://zhuanlan.zhihu.com/write" },
};

interface ReviewCenterProps {
  initialTaskId?: string;
  onNavigate: (page: "workshop" | "calendar" | "queue" | "accounts" | "canvas" | "data") => void;
  /** 单篇执行统一回到作品工作区(docs/50 Phase 2)；不在这里内联编辑或发布。 */
  onOpenTask?: (taskId: string) => void;
  /** 自由画布送审（尚未绑定计划任务时）可直接回到原画布精修或导出。 */
  onOpenCanvas?: (canvasId: string) => void;
}

interface PendingItem {
  task: PlanTask;
  content: GeneratedContent;
}

const COMPLIANCE_KIND_LABEL: Record<string, string> = {
  banned_word: "极限词",
  risky_claim: "风险表述",
  soft_ad_risk: "软文红线",
  ai_label: "AI 标识",
};

/**
 * 内容审核中心（docs/50 Phase 2 起为聚合页）。
 *
 * 这里只做**找到待审内容、看合规摘要、决定打开哪一篇**；
 * 修改、合规复核、发布和回执全部在作品工作区完成，避免两套入口各改一份内容。
 */
export default function ReviewCenter({ onNavigate, initialTaskId, onOpenTask, onOpenCanvas }: ReviewCenterProps) {
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<{ plan: Plan; tasks: PlanTask[] } | null>(null);
  const [creations, setCreations] = useState<PlanTask[]>([]);
  const [contents, setContents] = useState<GeneratedContent[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [approvedNotice, setApprovedNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [resolvedMedia, setResolvedMedia] = useState<Asset[]>([]);
  const [exportingBundle, setExportingBundle] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualUrl, setManualUrl] = useState("");
  const [manualBusy, setManualBusy] = useState(false);
  const [manualSuccessDataHint, setManualSuccessDataHint] = useState(false);
  const [, setReviewVersion] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const [planBundle, creationList, contentList] = await Promise.all([
        window.gravity.plan.get() as Promise<{ plan: Plan; tasks: PlanTask[] } | null>,
        window.gravity.creations?.list?.().catch(() => []) ?? Promise.resolve([]),
        window.gravity.content.list() as Promise<GeneratedContent[]>,
      ]);
      setBundle(planBundle);
      setCreations(creationList as PlanTask[]);
      setContents(contentList.map(content => ({ ...content, compliance: buildComplianceReport(content.variants, content.channel) })));
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const off = window.gravity.plan.onEvent(() => void refresh());
    return off;
  }, [refresh]);

  const allTasksMap = new Map<string, PlanTask>();
  for (const task of bundle?.tasks ?? []) allTasksMap.set(task.id, task);
  for (const creation of creations) {
    if (!allTasksMap.has(creation.id)) allTasksMap.set(creation.id, creation);
  }
  const taskPending: PendingItem[] = Array.from(allTasksMap.values())
    .filter(task => task.status === "review" && task.contentId)
    .map(task => ({ task, content: contents.find(content => content.id === task.contentId) }))
    .filter((item): item is PendingItem => Boolean(item.content));

  const allBoundContentIds = new Set(
    Array.from(allTasksMap.values())
      .map((t) => t.contentId)
      .filter((id): id is string => Boolean(id)),
  );
  const canvasPending: PendingItem[] = contents
    .filter(content => content.taskId?.startsWith("canvas:") && !allBoundContentIds.has(content.id) && !isCanvasContentApproved(content.id))
    .map(content => ({
      task: {
        id: content.taskId!,
        planId: "canvas",
        date: "",
        channel: content.channel,
        format: content.format,
        topic: content.variants[0]?.title || "创作画布成片",
        goal: "画布成片送审",
        status: "review",
        contentId: content.id,
      },
      content,
    }));

  const pending: PendingItem[] = [...taskPending, ...canvasPending];

  const wantedId = selectedId ?? initialTaskId;
  const selected = pending.find(item => item.task.id === wantedId) ?? pending[0] ?? null;
  const variant = selected?.content.variants[0];

  const handleCopyFullCopy = async () => {
    if (!selected || !variant) return;
    const text = formatPublishCopy({
      title: variant.title || selected.task.topic,
      body: variant.body,
      hashtags: variant.hashtags,
    });
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(selected.content.id);
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === selected.content.id ? null : cur));
      }, 2200);
    }
  };

  const handleExportBundle = async () => {
    if (!selected || !variant || exportingBundle || !window.gravity?.content?.exportBundle) return;
    setExportingBundle(true);
    try {
      const copyText = formatPublishCopy({
        title: variant.title || selected.task.topic,
        body: variant.body,
        hashtags: variant.hashtags,
      });
      const mediaItems = resolvedMedia
        .filter((asset) => Boolean(asset.filePath))
        .map((asset, idx) => ({
          path: asset.filePath!,
          label: idx === 0 && asset.type !== "video" ? "封面" : asset.title || `配图${idx + 1}`,
        }));
      const res = await window.gravity.content.exportBundle({
        title: variant.title || selected.task.topic,
        copyText,
        mediaItems,
      });
      if (!res.canceled) {
        const mediaSummary = res.exportedMediaCount ? `${res.exportedMediaCount} 个媒体文件` : "";
        const copySummary = res.hasCopyFile ? "发布文案.txt" : "";
        const joined = [mediaSummary, copySummary].filter(Boolean).join(" + ") || "作品资料";
        setApprovedNotice(`已打包导出 ${joined} 至「${res.folderPath}」，并已为你打开文件夹。`);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "打包导出失败，请稍后重试。");
    } finally {
      setExportingBundle(false);
    }
  };

  const handleApproveCanvas = async () => {
    if (!selected || !variant || approvingId) return;
    setApprovingId(selected.content.id);
    try {
      if (window.gravity?.content?.approveCanvas) {
        await window.gravity.content.approveCanvas(selected.content.id);
      }
      markCanvasContentApproved(selected.content.id);
      setApprovedNotice(`「${variant.title || selected.task.topic}」已审核通过并持久化存档，可打包导出或前往发布台账继续发布。`);
      setManualSuccessDataHint(false);
      setSelectedId(null);
      setReviewVersion((v) => v + 1);
      await refresh();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "确认审核通过失败，请稍后重试。");
    } finally {
      setApprovingId(null);
    }
  };

  const handlePasteClipboardUrl = async () => {
    try {
      const text = await navigator.clipboard?.readText?.();
      if (text?.trim()) setManualUrl(text.trim());
    } catch {
      // 忽略剪贴板权限限制，用户可直接 Cmd/Ctrl+V
    }
  };

  const handleRecordManualPublish = async () => {
    if (!selected || !variant || manualBusy) return;
    const url = manualUrl.trim();
    if (!url || !/^https?:\/\//i.test(url)) {
      setLoadError("请粘贴以 http:// 或 https:// 开头的已发布作品链接。");
      return;
    }
    if (!window.gravity?.publish?.record) {
      setLoadError("当前环境暂不支持直接入账，请前往发布台账补录。");
      return;
    }
    setManualBusy(true);
    setLoadError(null);
    try {
      let targetTaskId = selected.task.id;
      if (targetTaskId.startsWith("canvas:")) {
        if (!window.gravity?.content?.approveCanvas) {
          throw new Error("请先确认审核通过后再入账。");
        }
        const approved = await window.gravity.content.approveCanvas(selected.content.id);
        if (!approved.ok || !approved.taskId) {
          throw new Error(approved.error || "持久化画布任务失败，无法入账。");
        }
        targetTaskId = approved.taskId;
        markCanvasContentApproved(selected.content.id);
      }
      await window.gravity.publish.record({
        taskId: targetTaskId,
        url,
        variantId: variant.id,
      });
      setManualUrl("");
      setManualOpen(false);
      setManualSuccessDataHint(true);
      setApprovedNotice(`「${variant.title || selected.task.topic}」已登记为已发布并记入发布台账，后续可同步互动数据与周报复盘。`);
      setSelectedId(null);
      setReviewVersion((v) => v + 1);
      await refresh();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "登记手动发布失败，请稍后重试。");
    } finally {
      setManualBusy(false);
    }
  };

  useReportSelection(
    selected ? { kind: "content", id: selected.content.id, label: selected.task.topic } : null,
  );

  return (
    <div className="gravity-content-page mx-auto max-w-[1180px] space-y-4 px-8 py-8">
      {loadError && <LoadErrorBar message={loadError} onRetry={() => void refresh()} />}
      {approvedNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <span className="flex items-center gap-1.5">
            <CheckCircle2 className="size-4 shrink-0" />
            {approvedNotice}
          </span>
          <div className="flex shrink-0 items-center gap-3">
            {manualSuccessDataHint && (
              <button
                type="button"
                className="font-semibold underline underline-offset-2 hover:opacity-100"
                onClick={() => onNavigate("data")}
              >
                去数据中心查看 →
              </button>
            )}
            <button type="button" className="underline opacity-80 hover:opacity-100" onClick={() => setApprovedNotice(null)}>
              知道了
            </button>
          </div>
        </div>
      )}
      <div>
        <h1 className="text-xl font-bold">内容审核中心</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          这里汇总所有待核对的作品。修改、合规复核和发布都在作品工作区完成，避免同一篇内容有两套入口。
        </p>
      </div>

      {pending.length === 0 ? (
        <EmptyStateCard
          icon={<ShieldCheck className="size-5" />}
          eyebrow="REVIEW CENTER"
          title="当前没有待审内容"
          description="所有需要发布前核对的图文与视频作品都会汇总到这里。可以先在创作画布生成成片，或在发布日历起草下一篇内容。"
          hints={["发布前集中检查标题、正文与配图", "内置平台合规风险与敏感词提示", "审核通过后可一键排期或导出套图文案"]}
          primaryAction={{ label: "前往创作画布", onClick: () => onNavigate("canvas") }}
          secondaryAction={{ label: "查看发布日历", onClick: () => onNavigate("calendar") }}
        />
      ) : (
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[0.8fr_1.4fr]">
        <Card>
          <CardHeader>
            <CardTitle>待审列表（{pending.length}）</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {pending.map(item => (
              <button
                key={item.task.id}
                onClick={() => setSelectedId(item.task.id)}
                aria-pressed={selected?.task.id === item.task.id}
                className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors ${
                  selected?.task.id === item.task.id ? "border-primary-border bg-accent" : "border-border hover:bg-accent"
                }`}
              >
                <div className="truncate text-sm font-medium">{variantOf(item)?.title ?? item.task.topic}</div>
                <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <ChannelIcon channel={item.content.channel} size={28} />
                  <span>{CHANNEL_LABELS[item.content.channel]}</span>
                  <time>{new Date(item.content.createdAt).toLocaleString("zh-CN")}</time>
                </div>
              </button>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <CardTitle>逐项核对</CardTitle>
              {selected && <Badge variant="secondary">{CHANNEL_LABELS[selected.task.channel]}</Badge>}
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {!selected || !variant ? (
              <p className="py-10 text-center text-sm text-muted-foreground">从左侧选择一条待审内容。</p>
            ) : (
              <>
                <ContentDocument
                  channel={selected.task.channel}
                  variant={variant}
                  assetIds={selected.content.usedAssetIds}
                  onResolvedMedia={setResolvedMedia}
                />
                <ComplianceSummary content={selected.content} />
                <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                  打开作品工作区后，可以修改文案、重新做合规检查，并选择发布方式。发布前仍需要你本人确认。
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {selected.task.id.startsWith("canvas:") ? (
                    <>
                      <Button
                        disabled={approvingId === selected.content.id}
                        onClick={() => void handleApproveCanvas()}
                      >
                        {approvingId === selected.content.id ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <CheckCircle2 />
                        )}
                        确认审核通过
                      </Button>
                      {onOpenCanvas && (
                        <Button variant="outline" onClick={() => onOpenCanvas(selected.task.id.slice("canvas:".length))}>
                          回到创作画布继续精修 / 导出 <ArrowRight />
                        </Button>
                      )}
                      <Button variant="outline" onClick={() => onNavigate("accounts")}>连接发布账号</Button>
                    </>
                  ) : (
                    <Button onClick={() => onOpenTask ? onOpenTask(selected.task.id) : onNavigate("calendar")}>
                      打开这篇作品，核对并发布 <ArrowRight />
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleCopyFullCopy()}
                    title="按「标题 + 正文 + #话题标签」完整格式复制到剪贴板，方便手动发布"
                  >
                    {copiedId === selected.content.id ? (
                      <>
                        <Check className="size-4 text-emerald-600" /> 已复制完整文案
                      </>
                    ) : (
                      <>
                        <Copy className="size-4" /> 一键复制发帖文案
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={exportingBundle}
                    onClick={() => void handleExportBundle()}
                    title="将当前作品的全部配图/视频与发布文案.txt 打包导出到本地文件夹"
                  >
                    {exportingBundle ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <FolderDown className="size-4" />
                    )}
                    {resolvedMedia.length > 1
                      ? `导出套图与文案 (${resolvedMedia.length} 张)`
                      : "导出套图与文案"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setManualOpen((v) => !v)}
                    title="已在手机 App 或网页端手动发布？直接贴上作品链接一键入账并对接数据中心"
                  >
                    <Link2 className="size-4" /> {manualOpen ? "收起手动入账" : "已手动发布？贴链接入账"}
                  </Button>
                  <Button variant="outline" onClick={() => onNavigate("queue")}>查看发布台账</Button>
                </div>
                {manualOpen && (
                  <div className="space-y-2.5 rounded-xl border border-primary-border bg-accent/40 p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">
                        手动发布快速入账（自动标记已发布并接入数据复盘）
                      </span>
                      <a
                        href={CREATOR_PUBLISH_URLS[selected.task.channel].url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-primary underline underline-offset-2 hover:opacity-90"
                      >
                        打开{CREATOR_PUBLISH_URLS[selected.task.channel].label}
                        <ExternalLink className="size-3" />
                      </a>
                    </div>
                    <p className="text-muted-foreground">
                      推荐流程：先点上方「一键复制发帖文案」或「导出套图与文案」，在创作者平台发布完成后把作品链接贴在下面即可闭环入账。
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="url"
                        value={manualUrl}
                        onChange={(e) => setManualUrl(e.target.value)}
                        placeholder={`粘贴${CHANNEL_LABELS[selected.task.channel]}已发布作品链接（https://...）`}
                        aria-label="已发布作品链接"
                        className="min-w-[240px] flex-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-foreground outline-none focus:border-primary"
                      />
                      <Button type="button" variant="outline" size="sm" onClick={() => void handlePasteClipboardUrl()}>
                        <ClipboardPaste className="size-3.5" /> 粘贴
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={manualBusy || !manualUrl.trim()}
                        onClick={() => void handleRecordManualPublish()}
                      >
                        {manualBusy ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
                        确认入账并标记已发布
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
      )}
    </div>
  );
}

function variantOf(item: PendingItem) {
  return item.content.variants[0];
}

function ComplianceSummary({ content }: { content: GeneratedContent }) {
  const compliance = content.compliance;
  if (!compliance) {
    return (
      <div className="flex items-center gap-1.5 rounded-md border border-violet-200 bg-violet-50 px-2 py-1.5 text-xs text-violet-900 dark:border-violet-400/35 dark:bg-violet-950/40 dark:text-violet-200">
        <ShieldCheck className="size-3.5" /> 尚未做合规检查
      </div>
    );
  }
  const blocking = compliance.issues.filter(issue => BLOCKING_COMPLIANCE_KINDS.has(issue.kind));
  const reminders = compliance.issues.filter(issue => !BLOCKING_COMPLIANCE_KINDS.has(issue.kind));
  return (
    <div className="space-y-1.5">
      {compliance.passed && !compliance.pending && (
        <div className="flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1.5 text-xs text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="size-3.5" /> 合规检查通过（无阻断性问题）
        </div>
      )}
      {blocking.map((issue, index) => (
        <div key={index} className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-950 dark:border-amber-500/35 dark:bg-amber-950/40 dark:text-amber-200">
          <Badge variant="warning">{COMPLIANCE_KIND_LABEL[issue.kind] ?? issue.kind}</Badge>
          <span className="ml-1.5">{issue.detail}</span>
          {issue.suggestion && <span className="mt-0.5 block text-muted-foreground">建议：{issue.suggestion}</span>}
        </div>
      ))}
      {reminders.map((issue, index) => (
        <div key={index} className="rounded-md border border-violet-200 bg-violet-50 px-2 py-1.5 text-xs text-violet-900 dark:border-violet-400/35 dark:bg-violet-950/40 dark:text-violet-200">
          <Badge variant="secondary">{COMPLIANCE_KIND_LABEL[issue.kind] ?? issue.kind}<span className="ml-1 text-[10px] font-normal opacity-70">提醒</span></Badge>
          <span className="ml-1.5">{issue.detail}</span>
        </div>
      ))}
    </div>
  );
}
