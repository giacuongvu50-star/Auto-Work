import { PublishSchedule, readSchedule } from './PublishSchedule';
import VerificationRecovery from "@/components/publish/VerificationRecovery";
import { requiresVerification } from "../../../../main/publish/delivery/publishRecovery";
import PublishReview from "./PublishReview";
import { useWorkshopMemory } from "@/components/content/workspace/tasks/useWorkshopMemory";
import ConfirmSubmittedDeletion from "./ConfirmSubmittedDeletion";
import { adoptedCreativeAssets, isTaskMedia, requiresTaskMedia } from "@gravity/core";
import { useEffect, useRef, useState } from "react";
import { BILIBILI_CATEGORIES, BILIBILI_DECLARATIONS, type BilibiliPublishOptions, CHANNEL_LABELS, PUBLISH_CONSTRAINTS, PUBLISH_LABELS, formatZhihuBody, publishBody, materialSlots, needsConsent, type Asset, type Channel, type ContentFormat, type ContentVariant, type MediaAccount, type PublishJob, type PublishRecord, type PublishedNoteConfirmation } from "@gravity/core";
import { unattendedExecutorOf } from "@gravity/core/platforms/registry";
import { Button } from "@/components/ui/button";

import ZhihuArticle, { type ZhihuImages } from "./ZhihuArticle";
import ZhihuImagePicker from "./ZhihuImagePicker";
import { fileUrl } from "@/lib/fileUrl";
import PublishImagePicker from "./PublishImagePicker";
import { savedArticleImages } from "./useArticleImages";
import { bilibiliDescription, bilibiliCategory as suggestBilibiliCategory, bilibiliDeclaration as suggestBilibiliDeclaration } from "./bilibiliDraft";

const EMPTY_RECORDS: PublishRecord[] = [];

/**
 * 核对链接时该在浏览器打开**哪一页** —— 各渠道不是同一页,不能都写「作品详情页」。
 *
 * 知乎的作品详情页(`zhuanlan.zhihu.com/p/<id>`)被风控挡着(实测 40362,页面上连标题都读不到),
 * 那条链路读的是**创作中心的内容管理列表**。原先这里只有小红书那套说法,知乎用户照着做只会
 * 一直在打不开的详情页上打转(2026-09-23 真机上就卡在这儿)。
 *
 * 这里**不抄 URL**:扩展侧读错页面时会给出准确的那一页(见 `background/published-note.ts` 的
 * `openPageHint`),抄一份过来早晚会漂。
 */
function captureTargetOf(channel: Channel): string {
  return channel === "zhihu" ? "知乎创作中心 → 内容管理（列表页）" : "这篇作品的普通详情页";
}

/**
 * 这条任务在自动发布队列里排着的那一条。
 *
 * 判据是 `status === "queued"` 且**没有** `payload.extension` —— 后者是插件直发建的任务
 * (它也可能短暂处于 queued 之外的中间态),两者混起来会把「已经排着了」误判成「没排」。
 */
function findQueued(jobs: PublishJob[], taskId: string): PublishJob | null {
  return jobs.find(j => j.taskId === taskId && j.status === "queued" && !j.payload.extension) ?? null;
}

export function ExtensionPublishPanel({ productionRequirements,onReviseVideo,mediaHandoff, taskId, channel, format, variant: rawVariant, zhihuImages, records = EMPTY_RECORDS, assetsRevision = 0, beforePublish, onStarted, onRecorded, onLocateDeletionConfirm, onOpenWizard }: {
  productionRequirements?:string; onReviseVideo?:()=>void;
  taskId: string;
  /** 任务的内容形态。知乎必须带出去:插件要据此选编辑器入口，回答与长文不是同一条路。 */
  format?: ContentFormat;
  /** 发布面板不再内置配对说明；连接出问题时交给共享向导。 */
  onOpenWizard?: () => void;
  mediaHandoff?: {paths:string[];kind:"image"|"video";nonce:number};
  assetsRevision?: number;
  /**
   * 发布到哪个渠道。**必填,不是可选** ——
   * 这个面板原先把「小红书」写死在五个地方(账号过滤 + 四处文案),后果是
   * 知乎的 `extensionPublish` 能力位是 true、扩展侧实现也在,界面却只给小红书开。
   * 做成可选的话,漏传就静默退回写死,等于没修。
   */
  channel: Channel;
  zhihuImages?: ZhihuImages;
  variant: ContentVariant; records?: PublishRecord[]; beforePublish?: () => Promise<void>; onStarted?: () => void; onRecorded?: () => void; /** 存在有效作品而禁用时,把用户送到删除确认控件(由 TaskDetail 定位高亮)。 */ onLocateDeletionConfirm?: () => void }) {
  const variant = channel === "zhihu" ? { ...rawVariant, body: formatZhihuBody(rawVariant.body) } : rawVariant;
  const [savedPublishDraft,rememberPublishDraft]=useWorkshopMemory(`publish-draft:${taskId}:${rawVariant.id}`);
  const publishScope=`${taskId}:${rawVariant.id}`;
  const [hydratedPublishScope,setHydratedPublishScope]=useState('');
  const handoffApplied=useRef<number | undefined>(undefined);
  const label = CHANNEL_LABELS[channel] ?? channel;
  const [schedule,setSchedule]=useState<string|null>(null);
  useEffect(()=>setSchedule(null),[taskId,variant.id]);
  const [accounts, setAccounts] = useState<MediaAccount[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [adopted,setAdopted]=useState<Asset[]>([]);
  const [videoAssets, setVideoAssets] = useState<Asset[]>([]);
  const [accountId, setAccountId] = useState("");
  const [articleCover, setArticleCover] = useState<Asset | null>(null);
  const [choosingCover, setChoosingCover] = useState(false);
  const [paths, setPaths] = useState<string[]>([]);
  const [localZhihuImages, setLocalZhihuImages] = useState<ZhihuImages>([]);
  const selectedImages = zhihuImages ?? (localZhihuImages.length ? localZhihuImages : savedArticleImages(rawVariant, assets));
  // 审核中心可直接编辑正文；位置或说明变化后，旧图片不能继续按序号套到新正文上。
  useEffect(() => {
    setLocalZhihuImages([]);
  }, [channel, variant.id, variant.body]);
  const [job, setJob] = useState<PublishJob | null>(null);
  const [jobHistory, setJobHistory] = useState<PublishJob[]>([]);
  /**
   * 这条任务在自动发布队列里**已经排着的**那一条(还没被调度器认领,所以没有 `payload.extension`)。
   *
   * 必须单独记:`jobHistory` 过滤的是 `payload.extension`,排队任务在被认领前没有那一段,
   * 于是它在这个面板里**完全看不见** —— 不查一次就会出现「点两下排了两条,发出两篇」。
   */
  const [queuedJob, setQueuedJob] = useState<PublishJob | null>(null);
  /** 该渠道的自动发布开关开着没有 —— 只用来**说清**排进去会不会真发,不用来拦 */
  const [autoPublishOn, setAutoPublishOn] = useState(false);
  /**
   * 这一次发的是图文还是视频。
   *
   * 只有该渠道支持视频时才让用户选(`limits.video`,见 `PUBLISH_CONSTRAINTS`)——
   * 知乎没有这一项。
   */
  const [mediaKind, setMediaKind] = useState<"image" | "video">((channel === "bilibili" && variant.mediaKind !== "images") || (channel === "douyin" || channel === "xiaohongshu") && variant.mediaKind === "video" ? "video" : "image");
  const [videoPath, setVideoPath] = useState("");
  const [manualSubmit, setManualSubmit] = useState(false);
  const [bilibiliTitle, setBilibiliTitle] = useState(variant.title);
  const [bilibiliBody, setBilibiliBody] = useState((channel === "xiaohongshu" ? variant.body : bilibiliDescription(variant.body)));
  const [bilibiliCategory, setBilibiliCategory] = useState<BilibiliPublishOptions["category"] | "">(suggestBilibiliCategory(variant));
  const [bilibiliDeclaration, setBilibiliDeclaration] = useState<BilibiliPublishOptions["declaration"] | "">("");
  const [busy, setBusy] = useState(false);
  const [previewInvalid,setPreviewInvalid]=useState('');
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [embeddedReady, setEmbeddedReady] = useState(false);
  const publishConnected = connected || embeddedReady;
  const [notice, setNotice] = useState("");
  const [syncError, setSyncError] = useState("");
  const notifiedPublishedJobs = useRef(new Set<string>());
  /** 读取回来、等用户拍板的事(替换旧作品 / 标题不一致)。确认前不落库。 */
  const [pending, setPending] = useState<PublishedNoteConfirmation | null>(null);
  const liveRecord = records.find(record => !record.deletedAt);
  const replacesRecordId = !liveRecord ? records[0]?.id : undefined;
  const archived = (candidate: PublishJob) => !!candidate.payload.extension?.deletionRetired || !!candidate.publishRecordId && records.some(record => record.id === candidate.publishRecordId && !!record.deletedAt);
  const archivedRecordKey = JSON.stringify(records.filter(record => !!record.deletedAt).map(record => record.id).sort());
  useEffect(() => {
    let disposed = false;
    const refresh = () => window.gravity.collection.status().then(s => { if (!disposed) { setConnected(s.collectionBrowser === "embedded" || s.online); setEmbeddedReady(!!(s.embeddedPublishChannels ?? s.embeddedChannels)?.includes(channel)); } }).catch(() => { if (!disposed) setConnected(false); });
    void refresh();
    const timer = setInterval(() => void refresh(), 2500);
    return () => { disposed = true; clearInterval(timer); };
  }, [channel]);
  useEffect(() => {
    if (!job || archived(job) || job.payload.extension?.phase !== "published" || !onRecorded || notifiedPublishedJobs.current.has(job.id)) return;
    notifiedPublishedJobs.current.add(job.id);
    onRecorded();
  }, [job?.id, job?.payload.extension?.phase, onRecorded]);
  useEffect(() => { if (job) setJobHistory(history => history.some(j => j.id === job.id) ? history.map(j => j.id === job.id ? job : j) : [job, ...history]); }, [job]);
  useEffect(() => { setJob(null); setJobHistory([]); }, [taskId, variant.id]);
  useEffect(() => {
    setMediaKind((channel === "bilibili" && variant.mediaKind !== "images") || (channel === "douyin" || channel === "xiaohongshu") && variant.mediaKind === "video" ? "video" : "image");
    setPaths([]);
    setArticleCover(null);
    setChoosingCover(false);
    setVideoPath("");
    setBilibiliTitle(variant.title);
    setBilibiliBody((channel === "xiaohongshu" ? variant.body : bilibiliDescription(variant.body)));
    setBilibiliCategory(suggestBilibiliCategory(variant));
    setBilibiliDeclaration("");
    try {
      const saved=JSON.parse(savedPublishDraft||'null');
      if(saved && saved.version===1) {
        setPaths(Array.isArray(saved.paths)?saved.paths.filter((p:unknown)=>typeof p==='string'):[]);
        setAccountId(typeof saved.accountId==='string'?saved.accountId:'');
        setVideoPath(typeof saved.videoPath==='string'?saved.videoPath:'');
        if(['image','video'].includes(saved.mediaKind))setMediaKind(saved.mediaKind);
        setManualSubmit(saved.manualSubmit===true);
        if(saved.sourceTitle===variant.title && saved.sourceBody===variant.body) {
          if(typeof saved.bilibiliTitle==='string')setBilibiliTitle(saved.bilibiliTitle);
          if(typeof saved.bilibiliBody==='string')setBilibiliBody(saved.bilibiliBody);
        }
        if(BILIBILI_CATEGORIES.includes(saved.bilibiliCategory))setBilibiliCategory(saved.bilibiliCategory);
        if(BILIBILI_DECLARATIONS.includes(saved.bilibiliDeclaration))setBilibiliDeclaration(saved.bilibiliDeclaration);
      }
    } catch {}
    handoffApplied.current=undefined;
    setHydratedPublishScope(publishScope);
  }, [channel, variant.id, variant.mediaKind,taskId,variant.title,variant.body]);
  useEffect(()=>{
    if(hydratedPublishScope!==publishScope)return;
    rememberPublishDraft(JSON.stringify({version:1,paths,accountId,videoPath,mediaKind,manualSubmit,bilibiliTitle,bilibiliBody,bilibiliCategory,bilibiliDeclaration,sourceTitle:variant.title,sourceBody:variant.body}));
  },[hydratedPublishScope,publishScope,paths,accountId,videoPath,mediaKind,manualSubmit,bilibiliTitle,bilibiliBody,bilibiliCategory,bilibiliDeclaration]);
  useEffect(()=>{
    if(!mediaHandoff||handoffApplied.current===mediaHandoff.nonce)return;
    const available=mediaHandoff.kind==='video'?videoAssets:assets;
    const usable=mediaHandoff.paths.filter(path=>available.some(asset=>asset.filePath===path && asset.taskId===taskId && !asset.tags?.includes('placeholder') && !asset.tags?.includes('preview')));
    if(usable.length!==mediaHandoff.paths.length)return;
    handoffApplied.current=mediaHandoff.nonce;setMediaKind(mediaHandoff.kind);
    if(mediaHandoff.kind==='video'){setVideoPath(usable[0]??'');setPaths([]);}else{setPaths(usable);setVideoPath('');}
    setNotice(`已带入当前方案的${mediaHandoff.kind==='video'?'成片':usable.length+' 张配图'}，请核对顺序、文案和账号。`);
  },[mediaHandoff,assets,videoAssets,taskId]);
  const suggestedDeclaration = suggestBilibiliDeclaration(videoAssets.find(asset => asset.filePath === videoPath));
  useEffect(() => {
    if (channel === "bilibili") {
      setBilibiliDeclaration(current => current || suggestedDeclaration);
    }
  }, [channel, videoPath, suggestedDeclaration]);
  useEffect(() => {
    let disposed = false;
    setJob(null); setJobHistory([]); setPending(null);
    void Promise.all([window.gravity.accounts.list(), window.gravity.assets.list(), window.gravity.publish.listJobs(), window.gravity.collection.status(), window.gravity.autoPublish?.get().catch(() => null) ?? null]).then(([a, images, jobs, connection, autoCfg]) => {
      if (disposed) return;
      const availableAccounts = (a as MediaAccount[]).filter(account => account.channel === channel && !account.autoDisabled);
      setAccounts(availableAccounts);
      const usable = (images as Asset[]).filter(a => a.source !== 'reference' && !a.tags?.includes('placeholder') && a.filePath && !a.deletedAt && !a.tags?.includes('preview') && (!a.taskId || a.taskId === taskId) && (!a.channel || a.channel === channel) && (!a.tags?.some(tag=>tag.startsWith('variant:')) || a.taskId === taskId) && (!requiresTaskMedia(channel) || isTaskMedia(a, taskId, channel)));
      setAdopted(adoptedCreativeAssets(images as Asset[],taskId,rawVariant).filter(a=>usable.some(u=>u.id===a.id)));
      setAssets(usable.filter(a => ["image", "screenshot"].includes(a.type)));
      const videos = usable.filter(a => a.type === "video" && a.source !== "reference" && !a.tags?.includes("placeholder") && !a.tags?.includes("production-trial")
        && (!a.channel || a.channel === channel) && (!a.taskId || a.taskId === taskId)
        && (a.kind !== "generated" || a.taskId === taskId));
      setVideoAssets(videos);
      setVideoPath(current => videos.some(a => a.filePath === current) ? current : "");
      // 文案可能在发布后继续修改并产生新 variant；核对历史必须覆盖同一任务的全部版本。
      const history = (jobs as PublishJob[]).filter(j => j.taskId === taskId && j.payload.extension);
      const currentJob = liveRecord ? history.find(candidate => candidate.publishRecordId === liveRecord.id) : history.find(candidate => !archived(candidate) && candidate.payload.extension?.phase !== "published");
      const suggestedAccountId = currentJob ? availableAccounts.find(account => account.id === currentJob.accountId)?.id ?? "" : availableAccounts.find(account => account.isDefault)?.id ?? (availableAccounts.length === 1 ? availableAccounts[0].id : "");
      setJobHistory(history);
      setJob(currentJob ?? null);
      setAccountId(current => availableAccounts.some(account=>account.id===current) ? current : suggestedAccountId);
      setPaths(current=>current.filter(path=>usable.some(asset=>asset.filePath===path)));
      setConnected(connection.collectionBrowser === "embedded" || connection.online); setEmbeddedReady(!!(connection.embeddedPublishChannels ?? connection.embeddedChannels)?.includes(channel));
      setQueuedJob(findQueued(jobs as PublishJob[], taskId));
      setAutoPublishOn(Boolean(autoCfg?.enabledByChannel?.[channel]));
    }).catch(e => { if (!disposed) setError(String(e)); });
    return () => { disposed = true; };
  }, [channel, taskId, variant.id, variant.body, archivedRecordKey, assetsRevision]);
  useEffect(() => {
    if (!job || job.payload.extension?.phase === "published") return;
    let disposed = false;
    const timer = setInterval(() => { void window.gravity.publish.getExtension(job.id).then(j => { if (!disposed) { setJob(j); setSyncError(""); } }).catch(() => { if (!disposed) setSyncError("任务状态暂时无法同步，请检查服务端连接"); }); }, 2500);
    return () => { disposed = true; clearInterval(timer); };
  }, [job?.id, job?.payload.extension?.phase]);
  async function run(action: () => Promise<PublishJob>, pendingMessage = "正在向 Gravity 提交操作，请等待任务状态…") {
    setBusy(true); setError(""); setNotice(pendingMessage);
    try { setJob(await action()); setNotice(""); } catch (e) { setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "") : "发布操作失败"); setNotice(""); } finally { setBusy(false); }
  }
  /** confirm 只在用户点了「确认并保存」时传入:把他在上面看到的那条记录与那两个判断带回去。 */
  async function capture(confirm?: { replacesRecordId?: string; replacementConfirmed?: boolean; titleConfirmed?: boolean }) {
    setBusy(true); setError(""); setNotice(liveRecord ? "正在核对浏览器中的作品与现有发布记录…" : "正在读取浏览器中已打开的作品，核对账号和标题…");
    try {
      const recordedJob = liveRecord && job?.publishRecordId === liveRecord.id ? job : null;
      // 文案版本的优先级:**记录自己记的 > 发布任务里存的 > 屏幕上当前选中的**。
      // 最后那个是兜底,不能当主用 —— 一个任务会生成多个方案,用户发的是第 2 版、
      // 回来时界面停在默认的第 1 版,拿屏幕上这版的标题去核对已发布的作品必然对不上。
      // 老记录是 NULL(版本未知),这时仍然退回记录上的 job、最后才退回屏幕。
      const publishedVariantId = liveRecord?.variantId || recordedJob?.payload.variantId || submittedJob?.payload.variantId || variant.id;
      const result = await window.gravity.publish.captureFromBrowser({
        taskId, accountId, variantId: publishedVariantId,
        ...(!liveRecord && job && !archived(job) && job.accountId === accountId ? { jobId: job.id } : {}),
        ...(replacesRecordId ? { replacesRecordId } : {}),
        ...confirm,
      });
      if (result.status === "needs_confirmation") { setPending(result); setNotice(""); return; }
      setPending(null);
      setNotice(liveRecord && !confirm ? "已核对：浏览器中的作品与当前任务已保存的作品一致，未新增发布记录。" : result.message);
      onRecorded?.();
      if (!liveRecord && job && !archived(job) && job.accountId === accountId) setJob(await window.gravity.publish.getExtension(job.id));
    } catch (e) { setNotice(""); setError(e instanceof Error ? e.message : "作品读取失败"); }
    finally { setBusy(false); }
  }
  /** 该渠道的发布约束。面板只渲染在支持插件直发的渠道上,理论上拿得到;拿不到就不拦(服务端还会校验) */
  const limits = PUBLISH_CONSTRAINTS[channel];
  const sendingVideo = mediaKind === "video" && !!limits?.video;
  const editableVideoCopy = channel === "bilibili" || channel === "xiaohongshu" && sendingVideo;
  const publishTitle = editableVideoCopy ? bilibiliTitle : variant.title;
  const publishText = editableVideoCopy ? bilibiliBody : variant.body;
  const copyValid = !!publishTitle.trim() && [...publishTitle].length <= (limits?.maxTitleChars ?? Infinity) && [...publishBody({ body: publishText, hashtags: variant.hashtags })].length <= (limits?.maxBodyChars ?? Infinity);
  const slots = channel === "zhihu" ? materialSlots(variant.body) : [];
  const imagePaths = channel === "zhihu" ? slots.map((_, index) => selectedImages[index]?.filePath ?? "") : paths;
  /**
   * 预览只收**已经选到**的图片。知乎缺图时 `imagePaths` 会保留等长的空串占位,
   * 直接交给 `PublishReview` 会被它的去重逻辑当成「同一张图选了多次」,
   * 于是「还没选图」被说成「重复选图」—— 用户照着去调整顺序,问题根本不在那里。
   */
  const reviewPaths = channel === "zhihu" ? imagePaths.filter(Boolean) : (sendingVideo ? [] : imagePaths);
  /** 素材选够了没有。**按约束判**,不写死张数 */
  const bilibili = channel === "bilibili" && bilibiliCategory && bilibiliDeclaration ? { category: bilibiliCategory, declaration: bilibiliDeclaration } : undefined;
  const mediaReady = sendingVideo
    ? copyValid && !!videoPath && videoAssets.some(a => a.filePath === videoPath) && (channel !== "bilibili" || !!bilibili && !!bilibiliTitle.trim() && !!bilibiliBody.trim())
    : imagePaths.every(path => !!path && (channel === "zhihu" ? selectedImages : assets).some(asset => asset?.filePath === path && !asset.deletedAt)) && imagePaths.length >= (limits?.minImages ?? 1) && imagePaths.length <= (limits?.maxImages ?? 9);

  const meta = job && !archived(job) ? job.payload.extension : undefined;
  const submittedJob = job && !archived(job) && meta?.submittedAt && (!accountId || job.accountId === accountId) ? job : null;
  /**
   * 上一次没走完的发布任务(建了、还没提交、停在 needs_action)。
   *
   * 主按钮命中它时走 `resumeExtension` —— 它**用的是服务端存着的那份 payload**,界面上
   * 现在选了什么一律不带。所以下面那个按钮的启用条件里,`mediaReady` 对这条路不适用:
   * 要求用户先选够配图再点一个用不上配图的操作,重开任务后(选择会被重置)更是直接灰着,
   * 而 publish 按钮这边没有 `captureBlockedReason` 那样的理由显示,用户只会看到按不动。
   */
  const resumableJob = job && !archived(job) && job.accountId === accountId && !meta?.submittedAt && meta?.phase === "needs_action" ? job : null;
  const captureBlockedReason = busy ? "正在处理，请稍候" : !connected ? "浏览器未连接，请先保持 Gravity 和浏览器运行" : !accountId ? `请选择这篇作品对应的${label}账号` : !!meta && ["preparing", "uploading", "submitting"].includes(meta.phase) ? "发布任务仍在执行，请等待" : "";
  const capturePanel = <>
    <p className="text-xs text-muted-foreground">{liveRecord ? `已登记作品：请在浏览器打开${captureTargetOf(channel)}，再核对链接。只接受同一作品；不会新增发布记录。作品指标请到数据中心读取。` : submittedJob ? '该任务已提交，请核对平台结果，不要重复发布。确认作品链接后，任务看板才会更新为已发布。' : replacesRecordId ? `已经手动重新发布？请打开本次重新发布后的${label}作品详情页。Gravity 会排除上一次已删除的作品 ID，并把本次发布关联回同一 Gravity 任务。` : `已经手动发布？请打开${label}的作品详情页后读取，Gravity 会核对账号和标题并自动保存链接。`}</p>
    <Button size="sm" variant="outline" title={captureBlockedReason} disabled={Boolean(captureBlockedReason)} onClick={() => void capture()}>{liveRecord ? '核对已发布作品链接' : submittedJob ? '读取已提交作品链接' : replacesRecordId ? '关联本次重新发布' : '从浏览器读取作品'}</Button>
    {captureBlockedReason && <p role="status" className="text-xs text-amber-700">暂不能核对：{captureBlockedReason}</p>}
  </>;
  /** 「核对平台结果」要扫创作者后台的笔记管理页，只在结果还没落定时才需要。
   * 已经发布成功的任务再核对没有意义 —— 那种情况按钮改成读作品页，因为要修的往往是
   * 「原作品被删、用户手动重发了一条」(2026-09-23)。 */
  /**
   * 这个渠道有没有无人值守发布 —— 有才给「排进自动发布」这个入口。
   *
   * 为什么要有这个入口:「删除,稍后重发」把任务退回 `ready`(docs/41 §2.3 意图①),而
   * **审核中心只收 `review`**(`ReviewCenter.tsx:103`),于是退回来的任务在界面上**没有任何
   * 地方能重新排进队列** —— 「稍后重发」只剩下「人在场直发」这一条路,那条意图等于断了。
   */
  const unattended = unattendedExecutorOf(channel) !== null;
  const selectedAccount = accounts.find(a => a.id === accountId);
  /**
   * 知乎回答必须挂在某个已有问题下，而载荷里没有目标问题；插件只有文章编辑器。
   * 不拦的话，点「发布」会把回答**悄悄发成一篇独立文章** —— 用户看到的仍然是一条成功，
   * 平台上却多了一篇不该有的文章，而且撤销不了。
   */
  const unsupportedFormat = channel === "zhihu" && format === "answer"
    ? "知乎问答需要先选定目标问题，插件暂不支持代发；请改用下方「手动发布后回填」。"
    : embeddedReady && channel === "zhihu" && (slots.length || articleCover?.filePath)
      ? "内置浏览器目前支持知乎纯文字文章。含正文配图或封面的文章请在内置发布页手动完成。"
      : "";
  /**
   * 现在能不能排进队列。**与直发的条件不同**:这里**不要求插件连着** ——
   * 排队的意义正是「条件不满足就等着」(§3.3),要求插件在线等于把这个机制自己废掉。
   */
  const reviewPayload=(resumableJob??submittedJob)?.payload;
  const reviewAccount=(resumableJob??submittedJob)?.accountId??accountId;
  const reviewVideo=reviewPayload?reviewPayload.videoPath:sendingVideo?videoPath:undefined;
  const [fileVersion,setFileVersion]=useState({path:'',digest:'',error:''});
  const [approvedReview,setApprovedReview]=useState('');
  const [revisionNote, saveRevisionNote] = useWorkshopMemory(`video-review-note:${taskId}:${rawVariant.id}`);
  const [reviewAttempt,setReviewAttempt]=useState(0);
  useEffect(()=>{
    let current=true;
    setFileVersion({path:'',digest:'',error:''});
    if(reviewVideo&&!submittedJob)window.gravity.publish.videoVersion(taskId,reviewVideo)
      .then(digest=>{if(current)setFileVersion({path:reviewVideo,digest,error:''});})
      .catch(e=>{if(current)setFileVersion({path:reviewVideo,digest:'',error:String(e.message??e)});});
    return ()=>{current=false;};
  },[taskId,reviewVideo,assetsRevision,reviewAttempt,submittedJob?.id]);
  const finalReviewPayload=reviewPayload??{variantId:variant.id,title:publishTitle,body:publishText,hashtags:variant.hashtags,coverPaths:[],videoPath:reviewVideo,bilibili};
  const reviewSignature=JSON.stringify([taskId,reviewAccount,productionRequirements,rawVariant.body,finalReviewPayload,fileVersion.digest]);
  useEffect(()=>setApprovedReview(''),[reviewSignature]);
  const reviewBlock=reviewVideo&&!submittedJob&&(fileVersion.path!==reviewVideo||!fileVersion.digest||approvedReview!==reviewSignature)
    ?fileVersion.error||'请先查看成片并确认符合制作要求':'';
  async function saveFinalReview(){
    if(!reviewVideo||submittedJob)return;
    if(reviewBlock)throw Error(reviewBlock);
    try{await window.gravity.publish.confirmVideo(taskId,reviewAccount,finalReviewPayload,fileVersion.digest);}
    catch(e){setApprovedReview('');setReviewAttempt(n=>n+1);throw e;}
  }
  const enqueueBlockedReason = unsupportedFormat || previewInvalid || reviewBlock || (busy ? "正在处理，请稍候"
    // 措辞与上面那个 liveRecord 提示框**故意不同**:同一句话出现两遍时,用户读第二遍只会以为
    // 自己看漏了什么。理由留在 title 里,页面上由那个提示框负责说(它还带「去确认删除」)
    : liveRecord ? `同一条任务只允许一篇有效作品，请先确认已在${label}删除`
    : queuedJob ? "这条任务已经排在自动发布队列里了"
    : submittedJob ? "这条任务已经提交过，请先核对结果"
    : !accountId ? `请选择这篇作品对应的${label}账号`
    : sendingVideo && channel !== "bilibili" ? "自动发布暂不支持此渠道的视频"
    : !mediaReady ? sendingVideo ? "请选择视频并填写完整投稿信息、分区和创作声明" : channel === "zhihu" ? "请为正文中的每个素材位置选择图片" : "请先按上面的张数要求选好配图"
    : "");
  /**
   * 排进去了、但**现在还发不出去**的原因(不拦,只说清)。
   *
   * 不拦是有意的:任务留在队列里等开关 / 等同意,本身是正确状态(§3.3),而且「自动发布」页
   * 会把它显示成「等开关」「等你同意」。但如果这里一个字都不说,用户点完只会看到「已排入队列」,
   * 然后等一个永远不会发生的事 —— 这正是这一轮在修的那类谎。
   */
  const queueWillWait = !autoPublishOn ? `${label}的自动发布开关没开`
    : selectedAccount && needsConsent(selectedAccount) ? "这个账号还没签《自动发布风险告知》"
    : "";
  const publishBlockedReason=unsupportedFormat || previewInvalid || reviewBlock || (resumableJob && requiresVerification(meta?.message) ? '请在下方验证接管入口核对原投稿后继续' : '') || (busy?'正在处理，请稍候':!publishConnected?'连接浏览器后再发布':liveRecord?'查看已发布记录；需要重发时先核对原作品':submittedJob?'先核对上次投稿结果，不要重复提交':queuedJob?'这条已排在自动发布队列，请先到「自动发布」页取消或等待':!accountId?'选择发布账号':!mediaReady&&!resumableJob?(sendingVideo?'选择视频并补齐投稿信息':channel==='zhihu'?'请为正文中的每个素材位置选择图片':'选择符合张数要求的配图'):meta&&['preparing','uploading','submitting'].includes(meta.phase)?'等待当前投稿完成':'');
  /** 形态必须跟着载荷走:知乎一个渠道有回答/长文两种入口，缺了它插件只能退回默认文章。 */
  const payloadFormat: ContentFormat | undefined = channel === "xiaohongshu"
    ? (sendingVideo ? "video_script" : "note")
    : channel === "zhihu" ? format : undefined;
  async function enqueue() {
    setBusy(true); setError(""); setNotice("");
    try {
      const scheduledAt=readSchedule(schedule);
      await beforePublish?.();
      await saveFinalReview();
      await window.gravity.publish.enqueue({
        scheduledAt,
        taskId, accountId,
        // 与审核中心入队**同一个形状**(`ReviewCenter.tsx:241`):谁来发由主进程按
        // `unattendedExecutorOf` 打 `dispatch` 标,这里不猜
        payload: { ...(payloadFormat ? {format: payloadFormat} : {}), variantId: variant.id, title: publishTitle, body: publishText, hashtags: variant.hashtags, coverPaths: sendingVideo ? [] : imagePaths, ...(sendingVideo ? { videoPath } : {}), ...(bilibili ? { bilibili } : {}), ...(channel === "zhihu" && articleCover?.filePath ? { articleCoverPath: articleCover.filePath } : {}) },
      });
      // 重新读一次,拿**服务端建的那条**,不自己拼一个假的(id 是服务端生成的)
      setQueuedJob(findQueued(await window.gravity.publish.listJobs() as PublishJob[], taskId));
      setNotice(queueWillWait
        ? `已排进自动发布队列。但现在还发不出去：${queueWillWait} —— 去「自动发布」页处理。`
        : "已排进自动发布队列，到点且发布条件满足后自动执行。");
      onStarted?.();
    } catch (e) { setError(e instanceof Error ? e.message : "排进队列失败"); }
    finally { setBusy(false); }
  }
  async function publish() {
    await beforePublish?.();
    await saveFinalReview();
    const created = resumableJob
      ? await window.gravity.publish.resumeExtension(resumableJob.id)
      : await window.gravity.publish.viaExtension({ taskId, accountId, ...(replacesRecordId ? { replacesRecordId } : {}), payload: { ...(payloadFormat ? {format: payloadFormat} : {}), variantId: variant.id, title: publishTitle, body: publishText, hashtags: variant.hashtags,
        // 图文与视频**互斥**:发视频时不带图(抖音的视频封面另有约束,见 PUBLISH_CONSTRAINTS.douyin.video)
        coverPaths: sendingVideo ? [] : imagePaths,
        ...((channel === 'bilibili' || channel === 'douyin' || channel === 'xiaohongshu' && sendingVideo) && manualSubmit ? { manualSubmit: true } : {}),
        ...(channel === "zhihu" && articleCover?.filePath ? { articleCoverPath: articleCover.filePath } : {}),
        ...(sendingVideo ? { videoPath } : {}), ...(bilibili ? { bilibili } : {}) } });
    onStarted?.();
    return created;
  }
  if (channel === "bilibili" && variant.mediaKind === "images") return <div className="space-y-2 rounded-lg border border-border p-3">
    <p className="text-sm">B站图文需在专栏投稿页手动发布，当前插件只支持视频投稿。</p>
    {notice && <p role="status" className="text-sm">{notice}</p>}
    <p className="text-xs text-muted-foreground">选好当前方案配图并调整顺序后，在投稿页按此顺序添加。选择会自动保存。</p>
    <PublishImagePicker variantId={variant.id} assets={assets} paths={paths} onChange={setPaths} disabled={busy}/>
    {paths.map((path,index)=><Button key={path} size="sm" variant="ghost" onClick={()=>void window.gravity.app.openPath(path).then(result=>{if(!result.ok)setError(result.error??'无法打开图片');})}>打开第 {index+1} 张配图</Button>)}
    {error && <p role="alert">{error}</p>}
    <Button variant="outline" onClick={() => window.open("https://member.bilibili.com/platform/upload/text")}>打开B站图文投稿</Button>
  </div>;
  return <div className="space-y-3 rounded-lg border border-border p-3">
    <div className="font-medium">{embeddedReady || channel === "zhihu" ? "通过内置浏览器发布到" : "通过浏览器发布到"}{label}</div>
    <p className="text-xs text-muted-foreground">{job?.payload.manualSubmit || manualSubmit && (channel === 'bilibili' || channel === 'douyin' || channel === 'xiaohongshu' && sendingVideo) ? '浏览器准备内容后停下，由你在平台点击发布。请保持 Gravity 和浏览器运行以核对结果。' : `核对内容、账号和${sendingVideo ? '视频' : '图片'}后点击发布，${embeddedReady || channel === "zhihu" ? "内置浏览器" : "浏览器"}将自动提交。请保持 Gravity 和浏览器运行。`}</p>
    {unsupportedFormat && <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">{unsupportedFormat}</p>}
    {channel === "douyin" && !!variant.mediaPlan?.length && <p className="text-xs text-muted-foreground">本方案建议{variant.mediaKind === "video" ? "短视频" : `${variant.mediaPlan.length} 张图`}；画面说明见上方内容方案，配文可留空。</p>}
    <div className="flex flex-wrap items-center gap-2">
      <p role="status" className="text-xs">{publishConnected ? embeddedReady || channel === "zhihu" ? "将在内置浏览器操作" : "浏览器已连接" : "浏览器未连接，请保持 Gravity 和浏览器运行"}</p>
      {!publishConnected && onOpenWizard && <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={onOpenWizard}>检查浏览器连接</Button>}
    </div>
    {notice && <p role="status" className="text-sm text-primary">{notice}</p>}
    {jobHistory.length > 1 && <label className="block space-y-1 text-xs">发布记录（核对所选记录）
      <select aria-label="发布记录" value={job?.id ?? ''} disabled={busy} className="w-full rounded border p-2 text-sm" onChange={e => { setJob(jobHistory.find(j => j.id === e.target.value) ?? null); setError(''); setNotice(''); setSyncError(''); }}>

    {replacesRecordId && <option value="">新一轮发布</option>}
        {jobHistory.map(j => <option key={j.id} value={j.id}>{j.payload.title} · {j.payload.extension?.submittedAt ? new Date(j.payload.extension.submittedAt).toLocaleString('zh-CN') : '尚未提交'} · {PUBLISH_LABELS[(j.id === job?.id ? job : j).payload.extension!.phase]}</option>)}
      </select>
    </label>}
    {job && <p className="text-xs text-muted-foreground">当前记录：{job.payload.title}；{meta?.submittedAt ? `${job.payload.manualSubmit ? '交接时间' : '提交时间'}：${new Date(meta.submittedAt).toLocaleString('zh-CN')}` : '尚未提交到平台'}。核对将使用这条记录的原始标题和账号。</p>}
    <select aria-label="发布账号" value={accountId} onChange={e => setAccountId(e.target.value)} className="w-full rounded border p-2 text-sm">
      <option value="">选择{label}账号</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.displayName}{a.isDefault ? "（本档案默认）" : ""}</option>)}
    </select>
    {selectedAccount && <p className="break-all text-sm">发布到：{label} · {selectedAccount.displayName}{selectedAccount.profileUrl ? ` · ${selectedAccount.profileUrl}` : " · 主页待确认"}</p>}
    {!!adopted.length&&!submittedJob&&<div className="space-y-2 border-t pt-3"><p>这份方案已有确认通过的成品，可直接用于本次发布。</p><Button variant="outline" disabled={busy} onClick={()=>{const video=adopted.find(a=>a.type==='video');if(video){setMediaKind('video');setVideoPath(video.filePath!);}else{setMediaKind('image');setPaths(adopted.filter(a=>a.type==='image'||a.type==='screenshot').map(a=>a.filePath!));}}}>使用已确认的成品</Button></div>}
    {channel === "xiaohongshu" && sendingVideo && <div className="space-y-3 text-sm">
      <label className="block space-y-1">视频标题
        <input aria-label="视频标题" value={bilibiliTitle} disabled={busy || !!submittedJob} onChange={e => setBilibiliTitle(e.target.value)} className="w-full rounded border p-2" />
        <span className="text-xs text-muted-foreground">{[...bilibiliTitle].length}/20 字</span>
      </label>
      <label className="block space-y-1">视频配文
        <textarea aria-label="视频配文" value={bilibiliBody} disabled={busy || !!submittedJob} onChange={e => setBilibiliBody(e.target.value)} className="w-full min-h-24 rounded border p-2" />
        <span className="text-xs text-muted-foreground">配文含话题共 {[...publishBody({body:bilibiliBody,hashtags:variant.hashtags})].length}/1000 字</span>
      </label>
      <p className="text-xs text-muted-foreground">请核对配文与所选成片一致；拍摄分镜和口播指令请留在创作方案中。封面使用平台生成的视频帧。</p>
      {!copyValid && <p role="alert" className="text-xs text-red-600">请填写 20 字以内的标题，并将配文与话题合计控制在 1000 字以内。</p>}
    </div>}
    {channel === "bilibili" && <div className="space-y-3 text-sm">
      <label className="block space-y-1">投稿标题
        <input aria-label="投稿标题" value={bilibiliTitle} maxLength={80} disabled={busy || !!submittedJob} onChange={e => setBilibiliTitle(e.target.value)} className="w-full rounded border border-border bg-background p-2 text-sm" />
      </label>
      <label className="block space-y-1">视频简介
        <textarea aria-label="视频简介" value={bilibiliBody} maxLength={2000} disabled={busy || !!submittedJob} onChange={e => setBilibiliBody(e.target.value)} placeholder="介绍这条视频的内容，不要填写拍摄指令或待补素材。" className="w-full min-h-24 rounded border border-border bg-background p-2 text-sm" />
      </label>
      <p className="text-xs text-muted-foreground">简介从正文或首段口播预填，分区按标题和标签推荐；可直接修改，不影响原脚本。请核对简介与所选成片一致。</p>
      <label className="block space-y-1">B站分区
        <select aria-label="B站分区" required value={bilibiliCategory} disabled={busy} onChange={e => setBilibiliCategory(e.target.value as typeof bilibiliCategory)} className="w-full rounded border border-border bg-background p-2 text-sm">
          <option value="">选择视频所属分区</option>{BILIBILI_CATEGORIES.map(category => <option key={category} value={category}>{category}</option>)}
        </select>
      </label>
      <label className="block space-y-1">创作声明
        <select aria-label="创作声明" required value={bilibiliDeclaration} disabled={busy} onChange={e => setBilibiliDeclaration(e.target.value as typeof bilibiliDeclaration)} className="w-full rounded border border-border bg-background p-2 text-sm">
          <option value="">按视频实际内容选择</option>{BILIBILI_DECLARATIONS.filter(declaration => declaration !== "内容为转载").map(declaration => <option key={declaration} value={declaration}>{declaration}</option>)}
        </select>
      </label>
      <p className="text-xs text-muted-foreground">应用内生成的视频自动选择 AI 声明；外部视频需确认实际来源。封面使用视频帧；转载视频请在 B站手动投稿。</p>
    </div>}
    <div className="space-y-1 text-xs">
      {requiresTaskMedia(channel) && <p className="text-muted-foreground">仅显示当前任务生成的素材。没有可选素材时，请先为本任务生成图片或视频。</p>}
      {limits?.video && !limits.videoOnly && (
        <div className="flex gap-4">
          <label className="flex items-center gap-1"><input type="radio" name="media-kind" checked={mediaKind === "image"} onChange={() => { setMediaKind("image"); setVideoPath(""); }} />图文</label>
          <label className="flex items-center gap-1"><input type="radio" name="media-kind" checked={mediaKind === "video"} onChange={() => { setMediaKind("video"); setPaths([]); }} />视频</label>
        </div>
      )}
      <div className={sendingVideo ? "max-h-40 space-y-1 overflow-auto" : "space-y-1"}>
        {sendingVideo ? <>
          <div>选择视频（单选）</div>
          {videoAssets.map(a => <label key={a.id} className="flex gap-2"><input type="radio" name="video-pick" checked={videoPath === a.filePath} onChange={() => setVideoPath(a.filePath!)} />{a.title}</label>)}
          {!videoAssets.length && <p>{channel === "xiaohongshu" ? "请在素材库导入自己的 MP4 视频，或先为当前任务生成成片。" : "当前任务还没有可发布视频，请先用本任务的脚本生成成片。"}</p>}
        </> : <>
          {/* 知乎逐处选正文图片；其他渠道的张数上限从约束表读取。 */}
          {channel === "zhihu" ? <div className="space-y-2">
            {zhihuImages ? <p>在上方正文中点击每个素材位置，从素材库选图或从电脑导入；发布时按正文顺序插入。</p> : <>
              <div>正文配图：点击每个素材位置，从素材库选图或从电脑导入一张图片。</div>
              <ZhihuArticle key={variant.id + variant.body} body={variant.body} images={selectedImages} onChange={setLocalZhihuImages} />
            </>}
            <section className="rounded-lg border border-border bg-muted/30 p-3 space-y-3" aria-label="知乎文章封面">
              <div><h4 className="text-sm font-medium">文章封面 <span className="text-xs text-muted-foreground">可选</span></h4><p className="mt-1 text-xs text-muted-foreground">单独设置文章封面，不占用正文配图位置。不选则不上传自定义封面。如知乎弹出裁剪窗口，请在浏览器完成裁剪。</p></div>
              {articleCover?.filePath && <div className="flex items-center gap-3"><img src={fileUrl(articleCover.filePath)} alt="已选文章封面" className="h-24 w-40 rounded-md bg-muted object-contain"/><span className="min-w-0 break-words text-sm">{articleCover.title}</span></div>}
              <div className="flex gap-2"><Button size="sm" variant="outline" disabled={busy || !!submittedJob || !!resumableJob || !!queuedJob} onClick={() => setChoosingCover(true)}>{articleCover ? "更换封面" : "选择封面"}</Button>{articleCover && <Button size="sm" variant="ghost" disabled={busy || !!submittedJob || !!resumableJob || !!queuedJob} onClick={() => setArticleCover(null)}>移除</Button>}</div>
              {(resumableJob || queuedJob) && <p className="text-xs text-muted-foreground">继续或执行队列时使用创建任务时保存的封面设置。</p>}
              {choosingCover && <ZhihuImagePicker selectedAssetId={articleCover?.id} usedImages={selectedImages.flatMap((asset,index)=>asset ? [{assetId:asset.id,label:`正文第 ${index+1} 处`}] : [])} purpose="cover" label="知乎文章封面" onSelect={asset => { setArticleCover(asset); setChoosingCover(false); }} onClose={() => setChoosingCover(false)}/>}
            </section>
            {!slots.length && <p>正文没有素材位置。如需在文中插图，请先编辑正文，在目标位置独立一行写 [素材:图片说明]。</p>}
          </div> : limits && limits.maxImages === 0 ? (
            // 不支持配图的渠道干脆**不给勾选框** —— 只写一句「不支持」却照样列出图片,
            // 用户勾了再被拒,比自己看清楚更费劲
            <p>该渠道不支持配图，直接发布即可。</p>
          ) : <>
            <div>选择配图（{limits?.minImages ?? 1}–{limits?.maxImages ?? 9}张，按勾选顺序上传）</div>
            <PublishImagePicker variantId={variant.id} assets={assets} paths={paths} onChange={setPaths} disabled={busy || !!submittedJob}/>
            {!assets.length && <p>{requiresTaskMedia(channel) ? "请先为当前任务生成配图。" : "请先在素材库导入图片。"}</p>}
          </>}
        </>}
      </div>
    </div>
    {replacesRecordId && <p className="text-xs text-amber-700">上一次发布已确认删除。本次重新发布仍属于同一日历任务；Gravity 会保留旧记录，并关联新的平台作品 ID。</p>}
    {/* 2026-09-23:禁用必须给出出路。此前这里只有一个灰按钮和一句「结果待确认」,
        用户既不知道被什么挡住,也不知道该去哪里解开。 */}
    {liveRecord && <div className="space-y-1 rounded-md border border-border bg-muted/30 p-2 text-xs">
      <p className="text-amber-700">原作品还登记着、且没有确认删除，同一条任务只允许一篇有效作品，所以还不能直接发布。</p>
      <p className="text-muted-foreground">若你已在{label}删掉它：已手动重发新作品 → 在浏览器打开{captureTargetOf(channel)}，点「从浏览器读取作品」，读完会让你确认替换；想在 Gravity 里重发 → 在下方该条记录处勾选「我已在{label}删除」并确认。</p>
      {onLocateDeletionConfirm && <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={onLocateDeletionConfirm}>去确认删除</Button>}
    </div>}
    {(channel === 'bilibili' || channel === 'douyin' || channel === 'xiaohongshu' && sendingVideo) && !submittedJob && <div className="space-y-1 text-sm">
      <label className="flex items-center gap-2"><input type="checkbox" checked={resumableJob ? !!resumableJob.payload.manualSubmit : manualSubmit} disabled={busy || !!resumableJob || !!liveRecord} onChange={e => setManualSubmit(e.target.checked)} />{channel === "xiaohongshu" ? "由我在平台点击发布" : "由我在平台点击发布（对照测试）"}</label>
      <p className="text-xs text-muted-foreground">{channel === "xiaohongshu" ? "内置浏览器完成上传、填写和核对后停下，由你在原发布页确认并发布。" : "内置浏览器上传、填表并检查后停下，你在原投稿页点击发布。用于定位安全验证出现在哪一步，不保证免验证。"}</p>
    </div>}
    <PublishReview onInvalid={setPreviewInvalid} expectedImages={channel === "zhihu" ? slots.length : variant.mediaPlan?.length} account={accounts.find(account=>account.id===reviewAccount)?.displayName??''} channel={label}
      title={reviewPayload?.title??(publishTitle)} body={reviewPayload?.body??(publishText)}
      hashtags={reviewPayload?.hashtags??variant.hashtags} paths={reviewPayload?.coverPaths??reviewPaths} videoPath={reviewPayload?reviewPayload.videoPath:sendingVideo?videoPath:undefined}
      mediaNames={Object.fromEntries([...assets,...videoAssets].filter(asset=>asset.filePath).map(asset=>[asset.filePath!,asset.title]))} stored={!!reviewPayload} blocker={publishBlockedReason}
      category={reviewPayload?.bilibili?.category??bilibili?.category} declaration={reviewPayload?.bilibili?.declaration??bilibili?.declaration}/>
    {reviewVideo&&!submittedJob&&!queuedJob&&!liveRecord&&<section aria-label="成片终审" className="space-y-2">
      <h4 className="text-sm font-medium">成片终审</h4>
      <details><summary className="cursor-pointer text-sm">对照本次制作要求和脚本</summary><p className="whitespace-pre-wrap text-sm">{[productionRequirements,rawVariant.body,...rawVariant.mediaPlan??[]].filter(Boolean).join('\n')}</p></details>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={busy||!reviewAccount||!fileVersion.digest||fileVersion.path!==reviewVideo||!!previewInvalid} checked={!!approvedReview&&approvedReview===reviewSignature} onChange={e=>setApprovedReview(e.target.checked?reviewSignature:'')}/>我已核对成片，符合本次预期和制作要求</label>
      {fileVersion.error&&<Button size="sm" variant="outline" onClick={()=>setReviewAttempt(n=>n+1)}>重新读取成片</Button>}
      {onReviseVideo&&!resumableJob&&<label className="block text-sm">修改意见（可选）<textarea className="block w-full rounded border p-2" value={revisionNote} maxLength={1000} onChange={e=>{saveRevisionNote(e.target.value);setApprovedReview('');}} placeholder="例如，第 3 镜多停留两秒，让观众看清生成的文档。"/></label>}
      {onReviseVideo&&!resumableJob&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>{setApprovedReview('');onReviseVideo();}}>返回修改视频</Button>}
    </section>}
    <Button size="sm" disabled={!!publishBlockedReason} onClick={() => void run(publish)}>{busy ? "正在处理…" : resumableJob ? meta?.deletionConfirmedAt ? `重新发布到${label}` : "继续上次未完成的发布" : manualSubmit && (channel === 'bilibili' || channel === 'douyin' || channel === 'xiaohongshu' && sendingVideo) ? '上传填表，去平台发布' : replacesRecordId ? `重新发布到${label}` : `发布到${label}`}</Button>
    {queuedJob && <p role="status" className="rounded-md border border-border bg-muted/30 p-2 text-xs text-muted-foreground">已排在自动发布队列，计划时刻 {new Date(queuedJob.scheduledAt).toLocaleString("zh-CN")}。到点且条件满足后自动执行；要改期或取消，请到「自动发布」页处理。</p>}
    {/* 「现在就发(人在场)」之外的另一条路:交给调度器。收进“更多方式”，首屏只留一个发布按钮。 */}
    {unattended && <details className="border-t pt-3">
      <summary className="cursor-pointer text-xs text-muted-foreground">更多方式：定时 / 自动发布</summary>
      <div className="mt-2 space-y-1">
        {!queuedJob && <p className="text-xs text-muted-foreground">也可以排进自动发布队列。到点后由 Gravity 内置浏览器执行，窗口关闭或浏览器忙时会继续等待。</p>}
        {!queuedJob&&<PublishSchedule value={schedule} onChange={setSchedule} disabled={busy}/>}
        <Button size="sm" variant="outline" title={enqueueBlockedReason} disabled={Boolean(enqueueBlockedReason)} onClick={() => void enqueue()}>{schedule===null?'确认加入自动发布队列':'确认定时发布'}</Button>
        {/* liveRecord 那种情况不在这里重复说 —— 上面那个提示框已经讲清楚,还给了「去确认删除」 */}
        {enqueueBlockedReason && !queuedJob && !liveRecord && <p role="status" className="text-xs text-amber-700">暂不能排队:{enqueueBlockedReason}</p>}
        {!enqueueBlockedReason && queueWillWait && <p role="status" className="text-xs text-amber-700">排进去也不会马上发:{queueWillWait}。</p>}
      </div>
    </details>}
    {Boolean(liveRecord || submittedJob || replacesRecordId)
      ? <div className="space-y-2 border-t pt-3">{capturePanel}</div>
      : <details className="border-t pt-3">
          <summary className="cursor-pointer text-xs text-muted-foreground">更多方式：手动发布后回填</summary>
          <div className="mt-2 space-y-2">{capturePanel}</div>
        </details>}
    {submittedJob && !job?.publishRecordId && <div className="space-y-1"><Button size="sm" variant="outline" disabled={busy||!publishConnected} onClick={()=>void run(()=>window.gravity.publish.inspectExtension(submittedJob.id),'正在核对原投稿结果，不会重新上传或提交…')}>检查原投稿进度（不会重发）</Button><p className="text-xs text-muted-foreground">验证完成后从这里继续核对；若仍需验证，请回到原投稿页处理。</p></div>}
    {submittedJob && <ConfirmSubmittedDeletion key={submittedJob.payload.extension!.executionId} job={submittedJob} onConfirmed={updated => {setJob(updated); onRecorded?.();}} />}
    {pending && <div role="alert" className="space-y-1 rounded-md border border-amber-400 bg-amber-50/60 p-2 text-xs">
      <p>读到的是「{pending.noteTitle}」<span className="block break-all text-muted-foreground">{pending.noteUrl}</span></p>
      {pending.replacesRecordId && <p className="text-amber-700">这条将替换同一任务下已登记的那条：<span className="break-all">{pending.previousUrl}</span>{pending.previousPublishedAt ? `（${new Date(pending.previousPublishedAt).toLocaleString("zh-CN")} 发布）` : ""}。请确认你已在小红书删除它。</p>}
      {pending.titleMismatch && <p className="text-amber-700">作品标题与当前方案标题不一致（方案：「{pending.expectedTitle}」）。</p>}
      <div className="flex gap-2 pt-1">
        <Button size="sm" className="h-6 px-2 text-[11px]" disabled={busy} onClick={() => void capture({ replacesRecordId: pending.replacesRecordId ?? undefined, replacementConfirmed: !!pending.replacesRecordId, titleConfirmed: pending.titleMismatch })}>确认并保存</Button>
        <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" disabled={busy} onClick={() => { setPending(null); setNotice(""); }}>取消</Button>
      </div>
    </div>}
    {meta && <div role="status" className="space-y-1 text-sm"><strong>{meta.manualRecoveredAt ? "手动发布已登记" : PUBLISH_LABELS[meta.phase]}</strong><p className="text-xs text-muted-foreground">{meta.message}</p>
      {(channel === 'bilibili' || channel === 'douyin' || channel === 'xiaohongshu' && sendingVideo) && meta.submittedAt && !job?.publishRecordId && ['unknown', 'reviewing'].includes(meta.phase) && <p className="text-xs text-muted-foreground">如平台要求验证，请在原投稿页完成。保持 Gravity 窗口开启，系统会定期核对原任务的发布结果，无需重新上传或填表。未找到唯一匹配作品时会保留待确认状态。</p>}
      {meta.noteUrl && <p className="text-xs">作品链接已经核对并保存。</p>}
      {meta.noteUrl && <a className="text-primary underline" href={meta.noteUrl} target="_blank" rel="noreferrer">查看作品</a>}
      {job && <VerificationRecovery key={`${job.id}:${meta.updatedAt}`} job={job} onDone={()=>onStarted?.()}/>}
      {!submittedJob && (meta.submittedAt || !requiresVerification(meta.message)) && ["unknown", "reviewing", "needs_action"].includes(meta.phase) && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => meta.submittedAt ? window.gravity.publish.inspectExtension(job!.id) : window.gravity.publish.resumeExtension(job!.id))}>{meta.submittedAt ? "核对原账号平台结果（不会重发）" : "处理后继续发布"}</Button>}
      {channel === "douyin" && submittedJob && meta.phase === "unknown" && !job?.publishRecordId && <div className="space-y-2 rounded-md border border-amber-400 p-2 text-xs">
        <p>平台仍可能延迟显示上一条作品。请先在抖音作品管理页核对同一账号的全部状态；确认没有这条作品后，才可显式重发。旧尝试记录会保留。</p>
        <Button size="sm" variant="outline" disabled={busy || !publishConnected} onClick={() => void run(() => window.gravity.publish.retrySubmittedExtension(job!.id), "正在等待结果核对完成并检查是否可以重发，请勿重复点击…")}>已核对平台无此作品，重新发布一次</Button>
      </div>}
    </div>}
    {syncError && <p role="alert" className="text-xs text-red-600">{syncError}</p>}
    {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
  </div>;
}
