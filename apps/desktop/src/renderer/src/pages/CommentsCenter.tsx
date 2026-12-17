// 引力场 Gravity · 评论与互动中心(评审 §3 段:roadmap §7)
//
// ⚠️ 2026-09-21 起**从导航下架**(代码与数据全部保留,原因见文末「下架记录」)。
//    页面本身没坏 —— 手动录入 / 聚类 / 洞察回流都还能用,下架的只是入口。
//
// M1 §5.3 ②段渲染层:评论列表 + 聚类展示 + 高意向识别 + AI 回复草稿。
//
// 流程:
//   1. 拉发布总览,选一条已发布 record
//   2. 拉该 record 的评论 + 已有聚类
//   3. 「聚类」按钮 → 后端调 deepseek pro 跑 LLM 聚类 + 高意向识别
//   4. 按 topic 分组展示;高意向评论置顶 + 单条「生成回复」按钮
//   5. 「生成回复」按钮 → deepseek pro 跑单条 AI 草稿 → 写回 note_comments.ai_reply
//
// 设计取舍:
//   - 聚类 / 回复草稿均走 deepseek pro tier,与 review.ts draftWeeklyReview 一致
//   - LLM 调用是 fire-and-forget 异步;错误显示,不阻塞主流程
//   - UI 文案中文,error 可读;不显示堆栈
//
// 下架记录(2026-09-21,真机实测):
//   点「读评论」→ 浏览器导航成功、笔记都渲染出来了 → 页面被小红书**安全验证**页替换
//   (「为了你的账号安全…」)→ 适配器 5 秒内点不到评论入口 → 走 xiaohongshu.ts:482
//   的空页分支返回 0 条 → 界面只说「没读到评论 —— 可能…也可能页面结构变了」。
//   浏览器随后被 finally 关掉,用户连手动过验证的机会都没有。
//   **结论:平台风控拦截,而程序把它伪装成了「这条笔记可能没评论」** —— 这才是下架的
//   直接原因,不是页面本身有问题。
//
//   特意留下这段:下一个人最可能先读这个文件,而现象长得很像「selector 过期」——
//   照那个方向修是白费功夫。
//
//   重新接回导航之前必须做到两件事:
//     ① 适配器能识别风控页并**明确报错**(把当时的页面 URL 带出来),不再静默返空;
//     ② 想清楚「让用户手动过验证」的交互 —— 现在无论成败都会关窗口。
//   未下架、仍可用的部分:手动录入(目前唯一真机验证过、可用的录入路径)、聚类、洞察回流。

import { useCallback, useEffect, useState } from "react";
import { ClipboardPaste, Download, Loader2, MessageCircle, Sparkles, Wand2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { channelLabel, parseManualComments } from "@gravity/core";
import type { Channel } from "@gravity/core";
import { cn } from "@/lib/utils";

interface CommentRow {
  id: string;
  recordId: string;
  authorName: string;
  authorFollowers?: number;
  content: string;
  publishedAt: number;
  likes: number;
  source: "auto" | "manual";
  isHighIntent: boolean;
  aiReply?: string;
}

interface ClusterRow {
  id: string;
  recordId: string;
  topic: string;
  count: number;
  sampleIds: string[];
  sentiment: { positive: number; neutral: number; negative: number };
  highIntentCount: number;
  generatedAt: number;
}

interface PublishRecordSummary {
  record: { id: string; channel: string; url: string; publishedAt: number };
  task?: { id: string; topic: string } | null;
}

/** 渠道中文名(未知渠道回落成原值)。实现已提到 core,各页面统一从那里取 ——
 *  本页再导出一次是给本页与既有测试沿用同一个 import 点。
 *  手抄的 switch 在渠道增减时会静默过期(2026-09-18 移除三条渠道时就撞上了)。 */
export { channelLabel };

export function fmtDate(ts: number): string {
  return new Date(ts).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function sentimentColor(s: { positive: number; neutral: number; negative: number }): string {
  const total = s.positive + s.neutral + s.negative;
  if (total === 0) return "text-muted-foreground";
  const posRatio = s.positive / total;
  if (posRatio > 0.6) return "text-emerald-600";
  if (posRatio < 0.3) return "text-red-600";
  return "text-amber-600";
}

export default function CommentsCenter() {
  const [records, setRecords] = useState<PublishRecordSummary[]>([]);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [clusters, setClusters] = useState<ClusterRow[]>([]);
  const [loading, setLoading] = useState<"loading" | "ready" | "error">("loading");
  const [busy, setBusy] = useState<"cluster" | "draft" | "collect" | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 读评论的结果提示(成功条数 / 空页提示)—— 与 error 分开:空页不是错误 */
  const [collectMsg, setCollectMsg] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [draftFor, setDraftFor] = useState<string | null>(null); // commentId
  const [draftText, setDraftText] = useState("");

  // 1. 拉发布总览
  useEffect(() => {
    void (async () => {
      try {
        const overview = (await window.gravity.publish.overview()) as PublishRecordSummary[];
        const published = overview.filter((o) => Boolean(o.record?.url));
        setRecords(published);
        setLoading("ready");
        if (published.length > 0 && published[0]) setSelectedRecordId(published[0].record.id);
      } catch (err) {
        setLoading("error");
        setError(err instanceof Error ? err.message : String(err));
      }
    })();
  }, []);

  const loadRecordData = useCallback(
    async (recordId: string) => {
      // 评审 PR-B caveat 1:Promise.all 改 allSettled —— 评论或聚类任一 reject,
      // 另一成功数据仍展示,不全部丢
      const [csRes, clsRes] = await Promise.allSettled([
        window.gravity.comments.list(recordId) as Promise<CommentRow[]>,
        window.gravity.comments.listClusters(recordId) as Promise<ClusterRow[]>,
      ]);
      if (csRes.status === "fulfilled") setComments(csRes.value);
      if (clsRes.status === "fulfilled") setClusters(clsRes.value);
      const csErr = csRes.status === "rejected" ? csRes.reason : null;
      const clsErr = clsRes.status === "rejected" ? clsRes.reason : null;
      if (csErr || clsErr) {
        const reason = csErr ?? clsErr;
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    },
    [],
  );

  // 2. record 切换 → 清旧草稿状态 + 拉评论 + 已有聚类
  // 评审 PR-B caveat 2:draftFor / draftText 是上一条 record 的草稿残留,
  // 切 record 时必须清空(否则旧 draftText 卡片闪现)
  useEffect(() => {
    setDraftFor(null);
    setDraftText("");
    if (selectedRecordId) void loadRecordData(selectedRecordId);
  }, [selectedRecordId, loadRecordData]);

  // 3. 聚类 + 高意向
  async function runCluster() {
    if (!selectedRecordId) return;
    const rec = records.find((r) => r.record.id === selectedRecordId);
    if (!rec) return;
    setBusy("cluster");
    setError(null);
    try {
      await window.gravity.comments.cluster({
        recordId: selectedRecordId,
        channel: rec.record.channel as Channel,
      });
      // 刷新
      await loadRecordData(selectedRecordId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  // 3.5 读回评论(浏览器自动化;会弹一次 Chrome 窗口)
  async function runCollect() {
    if (!selectedRecordId) return;
    setBusy("collect");
    setError(null);
    setCollectMsg(null);
    try {
      const r = await window.gravity.comments.collect(selectedRecordId);
      if (!r.ok) {
        setError(r.error ?? "读评论失败");
      } else if (r.fetched === 0) {
        // 空页不等于没有评论:适配器点不开评论面板时也返空数组,所以不写成
        // 「这条笔记没有评论」这种断言
        setCollectMsg(r.emptyHint ?? "没读到评论");
      } else {
        setCollectMsg(
          `读到 ${r.fetched} 条(新增 ${r.inserted} / 更新 ${r.updated})${r.truncated ? " · 评论较多只读了前一部分" : ""}`,
        );
      }
      await loadRecordData(selectedRecordId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  // 3.6 手动录入(过渡入口):一行一条,`昵称|内容` 可标昵称
  async function submitPaste() {
    if (!selectedRecordId) return;
    const items = parseManualComments(pasteText);
    if (items.length === 0) {
      setError("没有可录入的内容");
      return;
    }
    setBusy("collect");
    setError(null);
    try {
      const r = await window.gravity.comments.add({ recordId: selectedRecordId, items });
      if (!r.ok) {
        setError(r.error ?? "录入失败");
      } else {
        setCollectMsg(`已录入 ${r.added} 条`);
        setPasteText("");
        setPasteOpen(false);
      }
      await loadRecordData(selectedRecordId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  // 4. 单条 AI 回复草稿
  async function draftOne(commentId: string) {
    if (!selectedRecordId) return;
    const rec = records.find((r) => r.record.id === selectedRecordId);
    if (!rec) return;
    setBusy("draft");
    setDraftFor(commentId);
    setDraftText("");
    setError(null);
    try {
      const r = (await window.gravity.comments.draftReply({
        commentId,
        channel: rec.record.channel as Channel,
      })) as { ok: boolean; draft: string; disclaimer: string };
      if (r.ok) {
        setDraftText(r.draft);
        // 刷新评论列表,显示新的 aiReply
        await loadRecordData(selectedRecordId);
      } else {
        setError("草稿生成失败,请检查 DeepSeek Key 配置");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  if (loading === "loading") {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" />
        加载发布记录中…
      </div>
    );
  }

  if (records.length === 0) {
    return (
      <div className="m-6 rounded-lg border border-dashed border-border bg-muted/20 p-8 text-center">
        <MessageCircle className="mx-auto size-8 text-muted-foreground/60" />
        <p className="mt-3 text-sm text-muted-foreground">
          还没有已发布的内容,先去「发布队列」发布一条吧。
        </p>
      </div>
    );
  }

  const selectedRecord = records.find((r) => r.record.id === selectedRecordId);
  const highIntentComments = comments.filter((c) => c.isHighIntent);

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-6">
      <div>
        <h1 className="text-xl font-bold">评论与互动</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          读回评论 · 聚类 · 识别高意向(回复请在平台 App 里进行 —— 这里只帮你把评论读明白)
        </p>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* 选 record */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle>选择已发布内容</CardTitle>
        </CardHeader>
        <CardContent>
          <select
            value={selectedRecordId ?? ""}
            onChange={(e) => setSelectedRecordId(e.target.value || null)}
            className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          >
            {records.map((r) => (
              <option key={r.record.id} value={r.record.id}>
                [{channelLabel(r.record.channel)}] {r.task?.topic ?? r.record.url} · {fmtDate(r.record.publishedAt)}
              </option>
            ))}
          </select>
        </CardContent>
      </Card>

      {/* 操作栏 */}
      {selectedRecord && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => void runCollect()}
            title="打开该笔记的评论区把评论读回来(会弹出一个 Chrome 窗口,复用已绑定账号的登录态)"
          >
            {busy === "collect" ? <Loader2 className="animate-spin" /> : <Download />}
            读评论
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => setPasteOpen((v) => !v)}
            title="从平台复制评论粘贴进来(读评论暂不可用时的过渡入口)"
          >
            <ClipboardPaste />
            手动录入
          </Button>
          <Button
            size="sm"
            disabled={busy === "cluster" || comments.length === 0}
            onClick={() => void runCluster()}
            title="聚类评论 + 识别高意向(走 deepseek pro 档)"
          >
            {busy === "cluster" ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {clusters.length > 0 ? "重新聚类" : "聚类评论 + 识别高意向"}
          </Button>
          <span className="text-xs text-muted-foreground">
            评论 {comments.length} 条 · 聚类 {clusters.length} 个 · 高意向 {highIntentComments.length} 条
          </span>
        </div>
      )}

      {collectMsg && (
        <div className="rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
          {collectMsg}
        </div>
      )}

      {/* 手动录入面板 */}
      {pasteOpen && selectedRecord && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>手动录入评论</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-xs text-muted-foreground">
              一行一条。想标昵称就写成 <code>昵称|内容</code>;不标就整行当正文(正文里带冒号不会被误拆)。
            </p>
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={6}
              placeholder={"小王|这个多少钱\n用了两周,确实好用"}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
            <div className="flex items-center gap-2">
              <Button size="sm" disabled={busy !== null || !pasteText.trim()} onClick={() => void submitPaste()}>
                {busy === "collect" ? <Loader2 className="animate-spin" /> : null}
                录入
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setPasteOpen(false);
                  setPasteText("");
                }}
              >
                取消
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 草稿展示 */}
      {draftFor && draftText && (
        <Card className="border-primary/40 bg-primary/5">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-primary">
              <Wand2 className="size-4" />
              AI 回复草稿(请人工复核后发出)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="whitespace-pre-wrap text-sm">{draftText}</p>
          </CardContent>
        </Card>
      )}

      {/* 高意向评论(置顶) */}
      {highIntentComments.length > 0 && (
        <div>
          <h2 className="mb-2 text-sm font-semibold text-orange-700">
            高意向评论({highIntentComments.length})
          </h2>
          <div className="space-y-2">
            {highIntentComments.map((c) => (
              <CommentCard
                key={c.id}
                comment={c}
                isDrafting={busy === "draft" && draftFor === c.id}
                onDraft={() => void draftOne(c.id)}
              />
            ))}
          </div>
        </div>
      )}

      {/* 聚类(按 topic) */}
      {clusters.length > 0 && (
        <div className="space-y-3">
          {clusters.map((cl) => (
            <Card key={cl.id}>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2">
                  <span>{cl.topic}</span>
                  <Badge variant="outline">{cl.count}</Badge>
                  <span className={cn("text-xs", sentimentColor(cl.sentiment))}>
                    情绪 +{cl.sentiment.positive} ={cl.sentiment.neutral} -{cl.sentiment.negative}
                  </span>
                  {cl.highIntentCount > 0 && (
                    <Badge variant="destructive">高意向 {cl.highIntentCount}</Badge>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {cl.sampleIds
                  .map((id) => comments.find((c) => c.id === id))
                  .filter((c): c is CommentRow => Boolean(c))
                  .map((c) => (
                    <CommentCard
                      key={c.id}
                      comment={c}
                      isDrafting={busy === "draft" && draftFor === c.id}
                      onDraft={() => void draftOne(c.id)}
                      compact
                    />
                  ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* 没有聚类时给提示 */}
      {selectedRecord && clusters.length === 0 && comments.length > 0 && (
        <div className="rounded-md border border-dashed border-border bg-muted/20 p-6 text-center text-sm text-muted-foreground">
          还没有聚类数据,点上方「聚类评论」按钮跑 LLM 一次。
        </div>
      )}

      {/* 其他评论(非高意向、不在 cluster sampleIds 里) */}
      {selectedRecord && clusters.length > 0 && (
        <OtherComments
          comments={comments}
          clusterSampleIds={new Set(clusters.flatMap((c) => c.sampleIds))}
          isDrafting={busy === "draft"}
          draftFor={draftFor}
          onDraft={(id) => void draftOne(id)}
        />
      )}
    </div>
  );
}

function CommentCard({
  comment,
  isDrafting,
  onDraft,
  compact = false,
}: {
  comment: CommentRow;
  isDrafting: boolean;
  onDraft: () => void;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-md border bg-card p-3 text-sm",
        compact && "bg-muted/30",
        comment.isHighIntent && "border-orange-300",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <span className="font-medium">{comment.authorName}</span>
            {typeof comment.authorFollowers === "number" && comment.authorFollowers > 0 && (
              <span className="text-xs text-muted-foreground">
                粉丝 {comment.authorFollowers}
              </span>
            )}
            {comment.isHighIntent && (
              <Badge variant="destructive" className="text-[10px]">
                高意向
              </Badge>
            )}
            {comment.aiReply && (
              <Badge variant="secondary" className="text-[10px]">
                已生成草稿
              </Badge>
            )}
            <span className="text-xs text-muted-foreground">{fmtDate(comment.publishedAt)}</span>
          </div>
          <p className="mt-1 whitespace-pre-wrap text-foreground">{comment.content}</p>
          {comment.aiReply && (
            <div className="mt-2 rounded-md border border-dashed border-border bg-muted/30 p-2 text-xs">
              <p className="text-muted-foreground">📝 AI 草稿:</p>
              <p className="mt-0.5 text-foreground">{comment.aiReply}</p>
            </div>
          )}
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={isDrafting}
          onClick={onDraft}
          title="生成 AI 回复草稿(deepseek pro)"
        >
          {isDrafting ? <Loader2 className="animate-spin" /> : <Wand2 />}
          {comment.aiReply ? "重新生成" : "草稿"}
        </Button>
      </div>
    </div>
  );
}

function OtherComments({
  comments,
  clusterSampleIds,
  isDrafting,
  draftFor,
  onDraft,
}: {
  comments: CommentRow[];
  clusterSampleIds: Set<string>;
  isDrafting: boolean;
  draftFor: string | null;
  onDraft: (id: string) => void;
}) {
  const others = comments.filter(
    (c) => !c.isHighIntent && !clusterSampleIds.has(c.id),
  );
  if (others.length === 0) return null;
  return (
    <div>
      <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
        其他评论({others.length})
      </h2>
      <div className="space-y-2">
        {others.map((c) => (
          <CommentCard
            key={c.id}
            comment={c}
            isDrafting={isDrafting && draftFor === c.id}
            onDraft={() => onDraft(c.id)}
            compact
          />
        ))}
      </div>
    </div>
  );
}