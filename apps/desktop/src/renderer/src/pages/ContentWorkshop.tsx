import ReferenceCreativePanel from '@/components/content/workspace/conversation/AssistedCreativePanel';
import { confirmDialog } from '@/lib/uiDialog';
import { useWorkshopMemory } from "@/components/content/workspace/tasks/useWorkshopMemory";
import type { MediaFormat } from "@/components/content/generation/MediaFormatChoice";
import type { Channel } from "@gravity/core";
import WorkshopDraft from "@/components/content/workspace/drafts/WorkshopDraft";
import RetainedView from "@/components/layout/RetainedView";
import MaterialImageCreation, { type MaterialImageRequest } from "@/components/content/images/MaterialImageCreation";
import { useCallback, useEffect, useRef, useState } from "react";
import LoadErrorBar from "@/components/LoadErrorBar";
import StudioPanel from "@/components/content/video/studio/StudioPanel";
import MarketingVideoPanel from "@/components/content/video/studio/MarketingVideoPanel";
import ExplainerPanel from "@/components/content/video/studio/ExplainerPanel";
import type { ContentFormat, GeneratedContent, Plan, PlanTask, PublishJobPayload } from "@gravity/core";
import { CHANNEL_DEFAULT_FORMAT, CHANNEL_LABELS, CHANNEL_SELECTABLE_FORMATS, FORMAT_LABELS } from "@gravity/core";
import { hasCapability } from "@gravity/core/platforms/registry";
import { ExternalLink, Globe, FileText, Image as ImageIcon, PenLine, Trash2, Video } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface ContentWorkshopProps {
  profileKind?: 'personal' | 'product';
  mediaTaskRequest?: {taskId:string;kind:'image'|'video';nonce:number}|null;
  taskRequest?: {taskId:string;nonce:number} | null;
  externalMaterialRequest?: MaterialImageRequest | null;
  onMaterialReturn?: () => void;
  onOpenTask?: (taskId: string) => void;
  onNavigate: (page: "review" | "calendar" | "assets") => void;
}

const TASK_STATUS_LABEL: Record<string, string> = {
  todo: "待生成",
  generating: "生成中",
  review: "待审核",
  ready: "待发布",
  published: "已发布",
  skipped: "已跳过",
};

function fmtDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** 内容工坊:三类创作入口 + 最近生成(图片/视频 M2 开放,走 mock 链路) */
export default function ContentWorkshop({ onNavigate, onOpenTask, externalMaterialRequest, onMaterialReturn, taskRequest, mediaTaskRequest, profileKind }: ContentWorkshopProps) {
  const [loadError, setLoadError] = useState<string | null>(null);
  const [contents, setContents] = useState<GeneratedContent[]>([]);
  const [recentPage, setRecentPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(contents.length / 8));
  const currentPage = Math.min(recentPage, pageCount);
  useEffect(() => { setRecentPage(p => Math.min(p, pageCount)); }, [pageCount]);
  const [bundle, setBundle] = useState<{ plan: Plan; tasks: PlanTask[] } | null>(null);
  // 点「图片创作 / 视频脚本」卡片 → 展开 StudioPanel(选 task 自动生成 prompt + 真实 image/video 生成)
  const [studioMemory, rememberStudio] = useWorkshopMemory("mode", "draft", ["draft", "image", "video", "marketing"]);
  const productMode = profileKind === 'product';
  const openStudio = studioMemory === "image" || studioMemory === "video" || productMode && studioMemory === "marketing" ? studioMemory : null;
  useEffect(() => { if (profileKind === 'personal' && studioMemory === 'marketing') rememberStudio('draft'); }, [profileKind, studioMemory, rememberStudio]);
  const setOpenStudio = (kind: "image" | "video" | "marketing" | null) => rememberStudio(kind ?? "draft");
  const [, rememberImageTask] = useWorkshopMemory("task:image");
  const [, rememberVideoTask] = useWorkshopMemory("task:video");
  const [materialRequest, setMaterialRequest] = useState<MaterialImageRequest | null>(null);
  const [formatRequest, setFormatRequest] = useState<{ channel: Channel; format: MediaFormat; nonce: number } | null>(null);
  function chooseCreation(channel: Channel, format: MediaFormat) {
    setFormatRequest({ channel, format, nonce: Date.now() });
    setMaterialRequest(null); setOpenStudio(null);
  }
  useEffect(() => {
    if (externalMaterialRequest) { setMaterialRequest(externalMaterialRequest); setOpenStudio("image"); }
  }, [externalMaterialRequest]);
  useEffect(() => { if(taskRequest) {setMaterialRequest(null);setOpenStudio(null);} }, [taskRequest]);
  function returnToDraft() {
    setMaterialRequest(null); setOpenStudio(null);
    if (externalMaterialRequest && materialRequest === externalMaterialRequest) onMaterialReturn?.();
  }
  // 评审 M2 段:辅助发布预填 —— 行级 inline 状态(per-contentId busy + 结果)
  const [prefillBusy, setPrefillBusy] = useState<string | null>(null);
  const [prefillMsg, setPrefillMsg] = useState<{ id: string; text: string; ok: boolean } | null>(null);
  const handledMediaTask=useRef<number|null>(null);
  // Apply the destination only after the refreshed task list contains it; retained panels may still hold the old list.
  useEffect(()=>{
    if(!mediaTaskRequest||handledMediaTask.current===mediaTaskRequest.nonce||!bundle?.tasks.some(t=>t.id===mediaTaskRequest.taskId))return;
    handledMediaTask.current=mediaTaskRequest.nonce;
    (mediaTaskRequest.kind==='image'?rememberImageTask:rememberVideoTask)(mediaTaskRequest.taskId);
    setMaterialRequest(null);setOpenStudio(mediaTaskRequest.kind);
  },[mediaTaskRequest,bundle,rememberImageTask,rememberVideoTask]);
  /**
   * 用户在预填前改选的**内容形态**(按 contentId 记)。
   *
   * 没选时用 `CHANNEL_DEFAULT_FORMAT[channel]` —— **不是** `content.format`:
   * 后者是生成计划时写死的,可能是旧口径留下的值(知乎以前默认是「回答」),
   * 拿它当默认会让选择器一上来就停在发不出去的那一项上。
   */
  const [formats, setFormats] = useState<Record<string, ContentFormat>>({});
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [contentList, planBundle] = await Promise.all([
        window.gravity.content.list() as Promise<GeneratedContent[]>,
        window.gravity.plan.get() as Promise<{ plan: Plan; tasks: PlanTask[] } | null>,
      ]);
      setContents(contentList);
      setBundle(planBundle ? { ...planBundle, tasks: planBundle.tasks.map(task => { const content = contentList.find(item => item.id === task.contentId && item.taskId === task.id && item.channel === task.channel); return content ? { ...task, format: content.format } : task; }) } : null);
      setLoadError(null);
    } catch (err) {
      // 区分「加载失败」与「数据为空」:失败时给出提示与重试,不静默展示空列表(issue #56)
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(()=>{if(mediaTaskRequest)void refresh();},[mediaTaskRequest,refresh]);

  useEffect(() => {
    void refresh();
    const off = window.gravity.plan.onEvent(() => void refresh());
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => { off(); window.removeEventListener("focus", onFocus); };
  }, [refresh]);

  /**
   * 评审 M2 段:辅助发布预填 —— 点「打开小红书预填」按钮。
   * - 找到内容首个 variant 拿 title/body/hashtags
   * - accounts.list 找 xhs 账号(本期只 xhs 真实现)
   * - publish.prefill({ accountId, content }) → 在账号对应的内置页面填写，再交给用户复核
   * - 返 OK 时 toast「已填好,请到小红书窗口复核」
   * - 返 needsUserAction 时 toast 引导扫码
   */
  const handlePrefill = useCallback(async (content: GeneratedContent) => {
    if (prefillBusy) return;
    const firstVariant = content.variants[0];
    if (!firstVariant) {
      setPrefillMsg({ id: content.id, text: "内容没有 variant", ok: false });
      return;
    }
    setPrefillBusy(content.id);
    setPrefillMsg(null);
    try {
      const accounts = (await window.gravity.accounts.list()) as Array<{
        id: string;
        channel: string;
      }>;
      // 按**这条内容自己的渠道**找账号 —— 原先写死小红书,其他渠道的内容根本没有预填入口
      const account = accounts.find((a) => a.channel === content.channel);
      if (!account) {
        const label = CHANNEL_LABELS[content.channel] ?? content.channel;
        setPrefillMsg({
          id: content.id,
          text: `还没绑定${label}账号,先去「媒体账号中心」绑`,
          ok: false,
        });
        return;
      }
      const jobPayload: PublishJobPayload = {
        variantId: firstVariant.id,
        title: firstVariant.title,
        body: firstVariant.body ?? "",
        hashtags: firstVariant.hashtags ?? [],
        coverPaths: [], // 本期 0 张图(图片模型 M2 接入后再带)
        // 带上形态:知乎一个渠道有好几种(文章 / 回答),adapter 要按它选入口。
        // 取**用户在界面上选的**(没改过就是该渠道的默认形态),不再直接沿用
        // `content.format` —— 那是生成计划时写死的,可能是旧口径的值。
        format: formats[content.id] ?? CHANNEL_DEFAULT_FORMAT[content.channel],
      };
      const r = (await window.gravity.publish.prefill({
        accountId: account.id,
        content: jobPayload,
      })) as { ok: boolean; error?: string; needsUserAction?: string };
      if (r.ok) {
        const label = CHANNEL_LABELS[content.channel] ?? content.channel;
        setPrefillMsg({
          id: content.id,
          text: `已在 Gravity 内置浏览器填好${label}草稿，请复核后发布`,
          ok: true,
        });
      } else {
        setPrefillMsg({
          id: content.id,
          text: r.needsUserAction ?? r.error ?? "预填失败",
          ok: false,
        });
      }
    } catch (err) {
      setPrefillMsg({
        id: content.id,
        text: err instanceof Error ? err.message : String(err),
        ok: false,
      });
    } finally {
      setPrefillBusy(null);
    }
    // formats 必须在依赖里:它进 payload,漏了会闭包捕获旧值 ——
    // 用户改了形态再点预填,发出去的还是上一次的形态
  }, [prefillBusy, formats]);

  const handleDelete = useCallback(async (content: GeneratedContent) => {
    const title = content.variants[0]?.title ?? "未命名内容";
    if (!(await confirmDialog(`删除“${title}”？此操作不会删除已发布的平台作品。`))) return;
    setDeletingId(content.id);
    try {
      await window.gravity.content.remove(content.id);
      setContents((prev) => prev.filter((item) => item.id !== content.id));
      if (prefillMsg?.id === content.id) setPrefillMsg(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingId(null);
    }
  }, [prefillMsg]);


  return (
    <div className="gravity-content-page mx-auto max-w-[1540px] space-y-4 px-8 py-8">
      {loadError && <LoadErrorBar message={loadError} onRetry={() => void refresh()} />}
      <div>
        <h1 className="text-xl font-bold">内容工坊</h1>
        <p className="mt-1 text-sm text-muted-foreground">内容方案 · 图片 · 视频 三类创作入口</p>
      </div>

      <div className="mb-4"><Button variant="outline" onClick={()=>onNavigate("assets")}>我的素材 · 上传与管理</Button></div>
      <div className="gravity-creative-toolbar" role="group" aria-label="创作方式"><button aria-pressed={openStudio === null} onClick={() => setOpenStudio(null)}><PenLine size={18}/>文案创作</button><button aria-pressed={openStudio === "image"} onClick={() => setOpenStudio("image")}><ImageIcon size={18}/>图片创作</button><button aria-pressed={openStudio === "video"} onClick={() => setOpenStudio("video")}><Video size={18}/>视频创作</button>{productMode && <button aria-pressed={openStudio === "marketing"} onClick={() => setOpenStudio("marketing")}><Globe size={18}/>产品网址创作</button>}<span>文案、素材与作品，在同一条创作流程中</span></div>
      <div hidden={openStudio !== null}><WorkshopDraft onOpenTask={onOpenTask} formatRequest={formatRequest} onCreateTaskMedia={(task, kind) => { (kind === "video" ? rememberVideoTask : rememberImageTask)(task.id); setMaterialRequest(null); setOpenStudio(kind); }} taskRequest={taskRequest} contents={contents} tasks={bundle?.tasks ?? []} onSaved={refresh} onNavigate={onNavigate} onCreateMaterialImage={request => { setMaterialRequest(request); setOpenStudio("image"); }} /></div>

      {productMode && <RetainedView active={openStudio === "marketing"}><MarketingVideoPanel onOpenTask={onOpenTask} initialKind="copy" tasks={bundle?.tasks ?? []} onChooseCreation={chooseCreation} onNavigate={onNavigate} onGenerated={() => { setRecentPage(1); void refresh(); }}/></RetainedView>}
      <RetainedView active={openStudio === "video"}><ReferenceCreativePanel kind="video" tasks={bundle?.tasks ?? []} onGenerated={refresh} onOpenTask={onOpenTask}/><details className="mt-6"><summary>其他视频工具</summary><ExplainerPanel onChooseCreation={chooseCreation} onNavigate={onNavigate} tasks={bundle?.tasks ?? []} onClose={() => setOpenStudio(null)} onGenerated={() => { setRecentPage(1); void refresh(); }} /></details></RetainedView>
      {materialRequest && <div hidden={openStudio !== "image"}><MaterialImageCreation key={`${materialRequest.task.id}:${materialRequest.variant.id}:${materialRequest.purpose ?? "illustration"}:${materialRequest.label}`} purpose={materialRequest.purpose} task={materialRequest.task} variant={materialRequest.variant} label={materialRequest.label} onCancel={returnToDraft} onReturn={async asset => { await materialRequest.onReturn(asset); returnToDraft(); void refresh(); }} /></div>}
      <RetainedView active={openStudio === "image" && !materialRequest}>
        <StudioPanel
          guidedImage
          onOpenAssets={() => onNavigate('assets')}
          onChooseCreation={chooseCreation}
          kind="image"
          onNavigate={onNavigate}
          tasks={bundle?.tasks ?? []}
          onClose={() => setOpenStudio(null)}
          onGenerated={() => {
            setRecentPage(1);
            // 写真实 + 写库完成后,刷一次「最近生成」让用户看到新行
            void refresh();
          }}
        />
        <details className="mt-6"><summary>用参考作品和自己的素材制作图片</summary><ReferenceCreativePanel kind="image" tasks={bundle?.tasks ?? []} onGenerated={refresh} onOpenTask={onOpenTask}/></details>
      </RetainedView>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="size-4 text-[#7c3aed]" /> 最近生成
          </CardTitle>
        </CardHeader>
        <CardContent>
          {contents.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">还没有生成内容,去发布日历选一条任务开始。</p>
          ) : (
            <div className="space-y-2">
              {contents.slice((currentPage - 1) * 8, currentPage * 8).map((c) => {
                // 一次查表拿原始状态,标签单独派生:导航与配色都不再依赖中文串
                // (审查 #62),也去掉了每行多次线性扫描(审查 #65)
                const rawStatus = bundle?.tasks.find((t) => t.id === c.taskId)?.status;
                const status = rawStatus ? TASK_STATUS_LABEL[rawStatus] ?? rawStatus : "—";
                // 预填发布走的是桌面端 playwright 适配器,所以判的是 **adapter** 能力。
                // 别用 collection —— 抖音/B站能采集,但它们的发布链路还没实现
                const canPrefill = hasCapability(c.channel, "adapter");
                const busy = prefillBusy === c.id;
                const msg = prefillMsg?.id === c.id ? prefillMsg : null;
                return (
                  <div
                    key={c.id}
                    className="flex w-full flex-col gap-2 rounded-lg border border-border px-3 py-2.5 transition-colors hover:bg-violet-50/60"
                  >
                    <div className="flex w-full items-center gap-3">
                      <button
                        type="button"
                        // 按状态跳转:待审核 → 审核中心;其他状态 → 发布日历(任务所在地)
                        onClick={() => onNavigate(rawStatus === "review" ? "review" : "calendar")}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium">{c.variants[0]?.title ?? "未命名内容"}</div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {CHANNEL_LABELS[c.channel]} · {fmtDate(c.createdAt)}
                          </div>
                        </div>
                      </button>
                      <Badge variant={rawStatus === "review" ? "warning" : "secondary"}>{status}</Badge>
                      {canPrefill && (
                        <>
                          {/* 形态选择器:**只在多形态渠道上出现**(当前只有知乎)。
                              单形态渠道不显示额外选择器。

                              默认取 `CHANNEL_DEFAULT_FORMAT[channel]` 而不是 `content.format` ——
                              后者是生成计划时写死的,可能是旧口径留下的值(知乎以前默认「回答」),
                              拿它当默认会让选择器一上来就停在发不出去的那一项上,见 formats 的注释。 */}
                          {CHANNEL_SELECTABLE_FORMATS[c.channel].length > 1 && (
                            <select
                              aria-label={`${CHANNEL_LABELS[c.channel]}发布形态`}
                              className="rounded-md border border-border bg-background px-2 py-1 text-xs"
                              value={formats[c.id] ?? CHANNEL_DEFAULT_FORMAT[c.channel]}
                              onChange={(e) =>
                                setFormats((f) => ({ ...f, [c.id]: e.target.value as ContentFormat }))
                              }
                              disabled={busy}
                            >
                              {CHANNEL_SELECTABLE_FORMATS[c.channel].map((f) => (
                                <option key={f} value={f}>
                                  {/* 「回答」目前选中也发不出去(缺「目标问题」这个字段,
                                      见 docs/27)。**在选项上就说清**,而不是等用户点了
                                      预填再报错 —— 报错离这一步隔了一次点击,更容易让人
                                      以为是别的毛病。等「问题从哪来」定了,这个后缀删掉即可。 */}
                                  {FORMAT_LABELS[f]}
                                  {f === "answer" ? "(需手动完成)" : ""}
                                </option>
                              ))}
                            </select>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void handlePrefill(c)}
                            data-testid={`prefill-${c.id}`}
                          >
                            {busy ? (
                              "打开中..."
                            ) : (
                              <>
                                <ExternalLink className="size-3" />
                                打开预填
                              </>
                            )}
                          </Button>
                        </>
                      )}
                      <Button
                        size="icon"
                        variant="ghost"
                        disabled={deletingId === c.id}
                        onClick={() => void handleDelete(c)}
                        aria-label={`删除 ${c.variants[0]?.title ?? "未命名内容"}`}
                        title="删除生成记录"
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                    {msg && (
                      <p
                        className={`text-xs ${msg.ok ? "text-emerald-700" : "text-red-700"}`}
                        data-testid={`prefill-msg-${c.id}`}
                      >
                        {msg.text}
                      </p>
                    )}
                  </div>
                );
              })}
              {pageCount > 1 && <nav aria-label="最近生成分页" className="flex flex-wrap items-center justify-center gap-1 pt-3">
                {Array.from({ length: pageCount }, (_, i) => i + 1).map(page => <Button key={page} size="sm" variant={page === currentPage ? "default" : "outline"} aria-label={`第 ${page} 页`} aria-current={page === currentPage ? "page" : undefined} onClick={() => setRecentPage(page)}>{page}</Button>)}
              </nav>}
            </div>
          )}
        </CardContent>
      </Card>


    </div>
  );
}
