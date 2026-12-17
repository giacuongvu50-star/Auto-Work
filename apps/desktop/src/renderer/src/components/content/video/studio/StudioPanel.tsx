import ImageWorkflowGuide, { type ImageWorkflowStep } from '../../images/ImageWorkflowGuide';

import VideoScriptAssistant from './VideoScriptAssistant';
import MediaProgress from "../../generation/MediaProgress";
import { promptErrorMessage, promptResultLabel } from "../../workspace/feedback/promptFeedback";
import { usePromptJobs } from "../../generation/usePromptJobs";
import type { PromptInput, PromptPage } from "../../../../../../main/media/usage/promptQueue";
import GenerationEstimate from "../../generation/GenerationEstimate";
import { generationFailure } from "../../generation/generationGuidance";
import MediaJobHistory from "../../generation/MediaJobHistory";
import { useMediaJobs, mediaJobBusy } from "../../generation/useMediaJobs";
import type { MediaFormat } from "../../generation/MediaFormatChoice";
import ImageReferencePicker, { type ImageReference } from "../../images/ImageReferencePicker";
import ImageCardEditor from "../../images/ImageCardEditor";
import { readImagePromptDraft, type ImagePromptDraft } from "../../images/imagePromptDraft";
import { useWorkshopMemory } from "../../workspace/tasks/useWorkshopMemory";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ContentVariant, GeneratedContent, ImageModelId, PlanTask, ImageCardCopy, Channel } from "@gravity/core";
import {
  CHANNEL_LABELS,
  TASK_STATUS_LABELS,
  fallbackImageCard,
  scanImageBrief,
  type ImageBriefScan,
  validateImageCard,
  imageInputIssue as cardIssue,
  currentImagePageConcept,
  imagePageVisualConcept,
  IMAGE_QUALITIES, VIDEO_QUALITIES, imageModelForQuality, imageQualityFromModel, videoPresetForQuality, type ImageQuality, type VideoQuality,
  IMAGE_MODELS,
  IMAGE_STYLES,
  VIDEO_DEFAULT_RESOLUTION,
  VIDEO_MODEL_DEFAULT,

  defaultVideoDuration,
  isVideoDurationValid,
  videoDurations,


} from "@gravity/core";
import { ScanText, ArrowRight, Image as ImageIcon, Loader2, Sparkles, Video, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { fileUrl } from "@/lib/fileUrl";
import GeneratedImagePreview from "../../images/GeneratedImagePreview";
import OpenInPlayer from "../../generation/OpenInPlayer";
import ChannelIcon from "@/components/layout/ChannelIcon";
import "../../generation/generation.css";
import WorkshopTaskSelect from "../../workspace/tasks/WorkshopTaskSelect";

import WorkshopTaskToolbar from "../../workspace/tasks/WorkshopTaskToolbar";

interface StudioPanelProps {
  guidedImage?: boolean;
  onOpenAssets?: () => void;
  onChooseCreation?: (channel: Channel, format: MediaFormat) => void;
  onNavigate?: (page:"calendar")=>void;
  kind: "image" | "video";
  /** 当前计划的任务列表;面板列「未发布且未跳过」的任务供「自动生成 prompt」选用 */
  tasks: PlanTask[];
  sourceVariantId?: string;
  sourceVariant?: ContentVariant;
  materialLabel?: string;
  imagePurpose?: "cover" | "illustration";
  memoryKey?: string;
  onUseMedia?: (paths:string[],kind:"image"|"video")=>void;
  onGenerationStart?: () => void;
  onBusyChange?: (busy: boolean) => void;
  onClose: () => void;
  /** IPC 完成后回调(让父组件刷「最近生成」) */
  onGenerated?: (info: { filePath: string; mimeType: string; assetId?: string; placeholder?: boolean }) => void;
}

/**
 * §3 段:图片 / 视频生成面板(ImageStudio / VideoStudio 共用,kind 区分文案与 IPC)。
 *
 * 两段链路:
 *   1. 选一条任务(未发布 / 未跳过)→ 「自动生成 prompt」→ `plan:generate-prompt` IPC
 *      (有 deepseek BYOK key 走 LLM 改写,无 key 走模板拼接)→ 预填 textarea,用户可改;
 *   2. 「生成图片 / 视频」→ `image:generate` / `video:generate` IPC(mock 链路:200~500ms
 *      写真实到 userData/assets/<profileId>/ → 写 assets + contents 表)→ 这里显示缩略图。
 * 真 BYOK 替换 provider 后,这里只多等几秒,UI 无需改。
 */
/** 面板上「今日额度」那行的形状(与主进程 `quota:get` 的返回一一对应) */
interface QuotaView {
  dailyQuota: number;
  usedToday: number;
  remaining: number;
  planId: string | null;
  source: "server" | "cache" | "fallback";
  /** false = 还没配 Key,生成的是占位产物、不占额度 */
  enforced: boolean;
}

/**
 * 「今日额度」那行文案(图片与视频共用,靠 `unit` 区分「张」/「条」)。
 *
 * 单独抽出来是因为它要回答三个问题,不能只报个数字:还剩多少、额度是哪来的、
 * 这道额度现在管不管用(没配 Key 时生成占位产物、不占额度)。
 * 主进程那边拦的判据与这里显示的是同一套(同一个 quota 取数函数)。
 */
export function quotaText(q: QuotaView, unit: string): string {
  if (!q.enforced) {
    return `今日额度 ${q.dailyQuota} ${unit}/天 —— 还没配 MiniMax Key,现在生成的是占位产物,不占额度。`;
  }
  // 额度不是刚从服务端拉到的就说清来源:用户看到数字变了/对不上时,知道该去查网络还是查档位
  const from =
    q.source === "cache"
      ? "(上次同步的额度)"
      : q.source === "fallback"
        ? "(还没同步到你的档位,按免费档算)"
        : "";
  return `今日剩余 ${q.remaining} ${unit}(已用 ${q.usedToday} / 额度 ${q.dailyQuota} ${unit}/天)${from}`;
}

/** 把毫秒说成人话 —— 视频要跑几分钟,「已等 80000 毫秒」没人看得懂 */
export function formatElapsed(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec} 秒`;
  return `${Math.floor(sec / 60)} 分 ${sec % 60} 秒`;
}

export default function StudioPanel({ guidedImage = false, onOpenAssets, onChooseCreation, kind, tasks, sourceVariantId, sourceVariant, materialLabel, imagePurpose: contextPurpose, memoryKey, onNavigate, onUseMedia, onGenerationStart, onBusyChange, onClose, onGenerated }: StudioPanelProps) {
  const studioId = useId();
  const modelSettings=useRef<HTMLDetailsElement>(null);
  const [choosingFormat, setChoosingFormat] = useState(false);
  const [savedPurpose, rememberPurpose] = useWorkshopMemory(`image-purpose:${memoryKey ?? kind}`, "", ["", "cover", "illustration"]);
  const imagePurpose = contextPurpose ?? (materialLabel ? "illustration" : savedPurpose);

  const [channel,setChannel] = useState<Channel|"all">("all");
  const eligibleTasks = useMemo(() => kind === "video" ? tasks.filter(task => task.format === "video_script") : tasks, [kind, tasks]);
  const workableTasks = useMemo(()=>eligibleTasks.filter(task=>channel==="all" || task.channel===channel),[eligibleTasks,channel]);
  // tasks 是异步加载的,还会随 plan:event 刷新;所以「选中项」不能只在 mount 时初始化一次,
  // 否则面板先于数据打开时 state 是空串而 <select> 视觉上显示第一条,点「自动生成」会误报未选。
  // 这里只存用户显式选过的 id,生效值用派生:显式选择仍在列表里就用它,否则回落到第一条。
  const [pickedTaskId, setPickedTaskId] = useWorkshopMemory(`task:${memoryKey ?? kind}`);
  const selectedTaskId = workableTasks.some((t) => t.id === pickedTaskId)
    ? pickedTaskId
    : (workableTasks[0]?.id ?? "");
  const selectedTask = workableTasks.find((task) => task.id === selectedTaskId);
  useEffect(() => {
    if (selectedTaskId && selectedTaskId !== pickedTaskId) setPickedTaskId(selectedTaskId);
  }, [selectedTaskId, pickedTaskId, setPickedTaskId]);
  const imageJourney = guidedImage && kind === 'image';
  const journeyKey = JSON.stringify([selectedTask?.planId, selectedTaskId, sourceVariant?.id ?? sourceVariantId ?? 'default']);
  const [imageIdea, setImageIdea] = useWorkshopMemory(`image-idea:${journeyKey}`);
  const [savedImageStep, setImageStep] = useWorkshopMemory(`image-step:${journeyKey}`, 'idea', ['idea', 'plan', 'preview']);
  const imageStep = savedImageStep as ImageWorkflowStep;
  const readOnlyTask = selectedTask?.status === "published" || selectedTask?.status === "skipped" || selectedTask?.status === "generating";
  const activeTaskId = useRef(selectedTaskId);
  const [prompt, setPrompt] = useState<string>("");
  const [imageCount, setImageCount] = useState(1);
  const [pickedImagePage, setPickedImagePage] = useWorkshopMemory(`image-page:${selectedTaskId}:${sourceVariant?.id ?? sourceVariantId ?? "default"}`, "0");
  const activeImagePage = Math.max(0, Math.min(imageCount - 1, Number(pickedImagePage) || 0));
  const [referenceVideoId,setReferenceVideoId]=useState<string>();
  const [imageReference, setImageReference] = useState<ImageReference>();
  useEffect(() => () => { if (imageReference) void window.gravity.image.releaseReference(imageReference.id).catch(() => {}); }, [imageReference?.id]);
  useEffect(() => { setImageReference(undefined); setReferenceVideoId(undefined); }, [selectedTaskId, kind]);
  const [savedImageLayout, rememberImageLayout] = useWorkshopMemory("image-layout", "card", ["card", "model"]);
  const [imageLayout, setImageLayout] = useState<"card" | "model">(savedImageLayout as "card" | "model");
  const [imageCard, setImageCard] = useState<ImageCardCopy>();
  const [imagePrompts, setImagePrompts] = useState<{ title: string; prompt: string; card?: ImageCardCopy }[]>([]);
  const imageEditorRef = useRef<HTMLDivElement>(null);
  const [inputFocusRequest, setInputFocusRequest] = useState<number | null>(null);
  useEffect(() => {
    if (inputFocusRequest !== activeImagePage) return;
    const fields = Array.from(imageEditorRef.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea') ?? []).filter(field => !field.disabled && !field.closest('[hidden]'));
    const field = fields.find(item => !item.value.trim() || item.value.trim() === "中文内容卡片") ?? fields[0];
    const details = field?.closest("details");
    if (details) details.open = true;
    field?.focus();
    field?.scrollIntoView?.({ block: 'center' });
    setInputFocusRequest(null);
  }, [inputFocusRequest, activeImagePage]);
  const [copiedPage,setCopiedPage]=useState<{index:number;page:{title:string;prompt:string;card?:ImageCardCopy}}|null>(null);
  const singleImageDraft = useRef<{prompt:string;card?:ImageCardCopy}>({prompt:""});
  const [imageAnalysis,setImageAnalysis] = useState<ImageBriefScan>();
  const [scanning,setScanning] = useState(false);
  const [imageResults, setImageResults] = useState<{ filePath: string; mimeType: string; placeholder?: boolean; notice?: string; pageIndex: number }[]>([]);
  const [imageProgress, setImageProgress] = useState(0);
  const imageBatchKey = useRef("");
  const [loadedVariantId, setLoadedVariantId] = useState<string>();
  const [scriptLoading, setScriptLoading] = useState(false);
  const promptEdited = useRef(false);
  const visualDraftKey=(variant=sourceVariant?.id??sourceVariantId??loadedVariantId??'default')=>`gravity:workshop:video-draft:visual:${selectedTaskId}:${variant}`;
  const editVisualPrompt=(value:string)=>{promptEdited.current=true;setPrompt(value);try{localStorage.setItem(visualDraftKey(),value);}catch{}};

  const editedImagePages = useRef(new Set<number>());
  const [sourceImageCount, setSourceImageCount] = useState(0);
  const [optimizationProgress, setOptimizationProgress] = useState<{done:number;total:number}|null>(null);
  const [failedOptimizations, setFailedOptimizations] = useState<number[]>([]);
  const optimizationRun = useRef(0);
  useEffect(() => () => { optimizationRun.current++; }, []);
  /** 保留旧任务的存储值。旧草稿可能同时保存了 standard 和指定画风。 */
  const [selectedImageMode, setImageQuality] = useState<ImageQuality>('standard');
  const setModelId = (id: ImageModelId) => setImageQuality(imageQualityFromModel(id));
  /** 画风(仅图片)。空串 = 不套画风 */
  const [style, setStyle] = useState<string>("");
  const imageQuality = style ? 'quick' : selectedImageMode;
  const modelId = imageModelForQuality(imageQuality, style);
  /** 今日额度(图片 / 视频各一份,同一个入口取)。null = 还没取到 —— 先不显示,不闪一个 0 */
  const [quota, setQuota] = useState<QuotaView | null>(null);
  /** 视频质量与画幅决定模型和分辨率；时长按模型能力校验 */
  const [savedVideoQuality, setVideoQuality] = useWorkshopMemory(`video-quality:${selectedTaskId || memoryKey || kind}`, 'standard', ['standard', 'fine', 'ultra']);
  const videoQuality = savedVideoQuality as VideoQuality;

  const [videoService,setVideoService]=useWorkshopMemory(`video-service:${selectedTaskId || memoryKey || kind}`,'lite',['minimax','lite','wan']);
  const {modelId: videoModelId, resolution: videoResolution} = videoService==='lite' ? {modelId:'MiniMax-H3-Lite' as const,resolution:'480P' as const} : videoService==='wan' ? {modelId:'wan3.0-video' as const,resolution:videoQuality==='standard'?'480P' as const:videoQuality==='fine'?'720P' as const:'1080P' as const} : videoPresetForQuality(videoQuality, true);
  const [videoDuration, setVideoDuration] = useState<number>(() =>
    defaultVideoDuration(VIDEO_MODEL_DEFAULT, VIDEO_DEFAULT_RESOLUTION),
  );
  /** 视频生成进度:H3 是分钟级异步任务,没有它用户看不出「还在跑」还是「卡死了」 */
  const [progress, setProgress] = useState<{ status: "queued" | "running"; elapsedMs: number } | null>(null);
  const [localPromptGenerating, setPromptGenerating] = useState(false);
  const [localGenerating, setGenerating] = useState(false);
  const {jobs:mediaJobs,error:queueError,refresh:refreshMediaJobs}=useMediaJobs();
  const mediaScope=kind==='image'?JSON.stringify([imagePurpose,materialLabel??'']):'video';
  const scopedJobs=mediaJobs.filter(job=>!job.scope || job.scope===mediaScope);
  const taskJobs=scopedJobs.filter(job=>job.taskId===selectedTaskId && job.kind===kind && (!(sourceVariant?.id ?? sourceVariantId ?? loadedVariantId) || job.variantId===(sourceVariant?.id ?? sourceVariantId ?? loadedVariantId)));
  const remoteJob=taskJobs.at(-1);
  const generating=localGenerating || mediaJobBusy(remoteJob);
  const descriptionBusy=localGenerating || (mediaJobBusy(remoteJob) && remoteJob?.state!=='paused');
  const notifiedAssets=useRef(new Set<string>());
  const hydratedJob=useRef("");
  const hadSavedDraft=useRef(false);
  const draftKey = kind === "image" && selectedTaskId ? "gravity:image-prompt-draft:" + JSON.stringify([selectedTask?.planId, selectedTaskId, selectedTask?.contentId, sourceVariant?.id ?? sourceVariantId ?? "default", imagePurpose, materialLabel ?? ""]) : "";
  const {jobs:promptJobs,error:promptQueueError,refresh:refreshPromptJobs}=usePromptJobs();
  const promptScope=draftKey || `video-prompt:${selectedTaskId}:${sourceVariant?.id??sourceVariantId??loadedVariantId??'default'}`;
  const remotePrompt=promptJobs.filter(j=>j.taskId===selectedTaskId&&j.scope===promptScope).at(-1);
  const backgroundOptimizing=!!remotePrompt && ['queued','running'].includes(remotePrompt.state);
  const promptGenerating=localPromptGenerating || backgroundOptimizing;
  const [promptFeedback, setPromptFeedback] = useState<{ state: 'working' | 'success' | 'error' | 'info'; message: string; detail?: string } | null>(null);
  const [partialPromptPicker, setPartialPromptPicker] = useState(false);
  const [partialPromptPages, setPartialPromptPages] = useState<number[]>([]);
  const [partialImagePicker, setPartialImagePicker] = useState(false);
  const [partialImagePages, setPartialImagePages] = useState<number[]>([]);
  useEffect(() => { setPartialImagePicker(false); setPartialImagePages([]); }, [promptScope, imageCount, remoteJob?.id]);
  useEffect(() => {
    if (partialImagePicker) document.getElementById(`${studioId}-partial-images`)?.scrollIntoView?.({block:'nearest'});
  }, [partialImagePicker, studioId]);
  const generationPreflight = useRef(false);
  const failedPromptRegenerate = useRef(false);
  useEffect(() => { setPartialPromptPicker(false); setPartialPromptPages([]); }, [promptScope, imageCount]);
  const currentPromptScope = useRef(promptScope);
  currentPromptScope.current = promptScope;
  useEffect(() => { setPromptFeedback(null); }, [promptScope]);
  const [hydratedDraftKey, setHydratedDraftKey] = useState("");
  const [draftSaveStatus, setDraftSaveStatus] = useState("");
  const [restoreBackup,setRestoreBackup]=useState<ImagePromptDraft|null>(null);
  useEffect(()=>{setRestoreBackup(draftKey?readImagePromptDraft(draftKey+':before-restore'):null);},[draftKey]);
  useEffect(() => { onBusyChange?.(localGenerating || localPromptGenerating); }, [localGenerating, localPromptGenerating, onBusyChange]);
  useEffect(() => {
    let disposed = false;
    setHydratedDraftKey("");
    setDraftSaveStatus("");
    activeTaskId.current = selectedTaskId;
    optimizationRun.current++;
    setFailedOptimizations([]); setOptimizationProgress(null); setPromptGenerating(false);
    promptEdited.current = false;
    editedImagePages.current.clear();
    setSourceImageCount(0);
    setImageCount(1);
    setLoadedVariantId(undefined);
    setScriptLoading(false);
    setPrompt(imagePurpose === "cover" ? sourceVariant?.coverIdea ?? "" : materialLabel ? `为《${sourceVariant?.title ?? selectedTask?.topic ?? ""}》的正文素材位置“${materialLabel}”制作一张配图。画面只解释该位置的观点，围绕实际文案中的事实，不编造数据或界面。\n\n正文参考：\n${sourceVariant?.body ?? ""}\n\n无文字、无水印，准确文字在编辑时添加。` : "");
    setImagePrompts([]);setCopiedPage(null);
    setImageCard(selectedTask ? fallbackImageCard(selectedTask, sourceVariant ? `${sourceVariant.title}\n${sourceVariant.body}` : undefined) : undefined);
    singleImageDraft.current = {prompt:""};
    setImageAnalysis(undefined);
    setImageLayout(savedImageLayout as "card" | "model");
    setImageResults([]);
    imageBatchKey.current = "";
    setResult(null);
    setGenError(null);
    setGenNotice(null);
    const savedDraft = draftKey ? readImagePromptDraft(draftKey) : null;
    hadSavedDraft.current=!!savedDraft;
    if (savedDraft) {
      setPrompt(savedDraft.prompt); setImageCount(savedDraft.imageCount);
      setImagePrompts(savedDraft.imagePrompts); setImageCard(savedDraft.imageCard);
      setImageLayout(savedDraft.imageLayout); setSourceImageCount(savedDraft.sourceImageCount);
      setLoadedVariantId(savedDraft.loadedVariantId);
      if(IMAGE_MODELS.some(model=>model.id===savedDraft.modelId))setModelId(savedDraft.modelId as ImageModelId);
      if(savedDraft.quality) setImageQuality(savedDraft.quality);
      setStyle(savedDraft.style??'');
      promptEdited.current = savedDraft.promptEdited;
      editedImagePages.current = new Set(savedDraft.editedPages);
      singleImageDraft.current = savedDraft.singleImageDraft;
      setFailedOptimizations(savedDraft.failedOptimizations);
      setImageResults(savedDraft.imageResults ?? []);
      imageBatchKey.current = savedDraft.imageBatchKey ?? "";
      setResult(savedDraft.result ?? null);
      setHydratedDraftKey(draftKey);
      return () => { disposed = true; };
    }
    if (kind === "image" && !materialLabel && imagePurpose === "illustration" && selectedTask && (sourceVariant || selectedTask.contentId) && ["douyin", "bilibili"].includes(selectedTask.channel)) {
      const loadImages = async () => {
        try {
          const content = sourceVariant ? null : await window.gravity.content.get(selectedTask.contentId!) as GeneratedContent | null;
          if (disposed) return;
          if (content && (content.taskId !== selectedTask.id || content.channel !== selectedTask.channel)) return;
          const variant = sourceVariant ?? (sourceVariantId ? content?.variants.find(v => v.id === sourceVariantId) : content?.variants[0]);
          if (!variant || variant.mediaKind === "video" || (!variant.mediaKind && (content?.format ?? selectedTask.format) === "video_script")) return;
          const pages = variant.mediaPlan?.filter(page => page.trim()) ?? [];
          if (!pages.length) return;
          if (pages.length > 9) { setGenError(`当前方案有 ${pages.length} 张图，单次最多生成 9 张。请先拆分方案，未自动截断画面。`); return; }
          if (promptEdited.current || editedImagePages.current.size) return;
          setSourceImageCount(pages.length);
          setImageCount(pages.length);
          setLoadedVariantId(variant.id);
          setPrompt(pages[0]);
          setImagePrompts(pages.map((prompt, index) => ({ title: `方案画面 ${index + 1}`, prompt })));
          singleImageDraft.current = { prompt: pages[0] };
          setGenNotice(`已带入所选方案的 ${pages.length} 张画面说明，顺序与原方案一致。可逐张编辑，再优化生成描述。`);
        } catch (error) { if (!disposed) setGenError(error instanceof Error ? error.message : "读取画面方案失败"); }
        finally { if (!disposed) setHydratedDraftKey(draftKey); }
      };
      void loadImages();
      return () => { disposed = true; };
    }
    if (kind !== "video") { setHydratedDraftKey(draftKey); return; }
    if (!sourceVariant && (!selectedTask?.contentId || selectedTask.format !== "video_script")) {
      if(kind==='video')try{const saved=localStorage.getItem(visualDraftKey('default'));if(saved!==null)setPrompt(saved);}catch{}
      return;
    }
    setScriptLoading(true);
    const load = async () => {
      try {
        const content = sourceVariant ? null : await window.gravity.content.get(selectedTask!.contentId!) as GeneratedContent | null;
        const variant = sourceVariant ?? (content?.channel === selectedTask?.channel ? content?.variants.find(v => v.id === sourceVariantId) ?? content?.variants[0] : undefined);
        if (disposed) return;
        if (!variant) throw new Error("未找到已有脚本，请重新打开任务");
        if (!promptEdited.current) {
          let saved:string|null=null;try{saved=localStorage.getItem(visualDraftKey(variant.id));}catch{}
          setPrompt(saved??[variant.title,variant.body,...(variant.mediaPlan??[])].filter(Boolean).join('\n\n'));
        }
        setLoadedVariantId(variant.id);
      } catch (err) {
        if (!disposed) setGenError(err instanceof Error ? err.message : "读取脚本失败");
      } finally { if (!disposed) setScriptLoading(false); }
    };
    void load();
    return () => { disposed = true; };
  }, [kind, selectedTaskId, selectedTask?.contentId, sourceVariantId, sourceVariant?.id, materialLabel, contextPurpose, imagePurpose, draftKey]);
  const [genError, setGenError] = useState<string | null>(null);
  /** 模板兜底时的说明(不是错误:prompt 可用,只是来源不是模型) */
  const [genNotice, setGenNotice] = useState<string | null>(null);
  const [result, setResult] = useState<{ filePath: string; mimeType: string; placeholder?: boolean; notice?: string } | null>(null);

  // Hydration is committed before saving: never write the previous task's render
  // into a new key, or overwrite a stored draft with initial empty state.
  useEffect(() => {
    if (!draftKey || hydratedDraftKey !== draftKey) return;
    const draft: ImagePromptDraft = { version: 1, quality: imageQuality, modelId, style, imageResults, imageBatchKey: imageBatchKey.current, result, prompt, imageCount, imagePrompts,
      imageCard, imageLayout, sourceImageCount, loadedVariantId,
      promptEdited: promptEdited.current, editedPages: [...editedImagePages.current],
      failedOptimizations, singleImageDraft: singleImageDraft.current };
    try {
      localStorage.setItem(draftKey, JSON.stringify(draft));
      setDraftSaveStatus("图片描述已自动保存到本机，返回此任务与方案可继续编辑。");
    } catch {
      setDraftSaveStatus("图片描述未能保存到本机，请复制备份后再离开页面。");
    }
  }, [draftKey, hydratedDraftKey, prompt, imageCount, imagePrompts, imageCard, imageLayout, sourceImageCount, loadedVariantId, failedOptimizations, imageResults, result,modelId,style,imageQuality]);

  useEffect(()=>{
    if(!remoteJob || (kind==='image' && hydratedDraftKey!==draftKey))return;
    if(hydratedJob.current!==remoteJob.id) {
      hydratedJob.current=remoteJob.id;
      // Restore the submitted snapshot only while work is pending. Completed jobs
      // must not replace descriptions the user has subsequently edited.
      if(kind==='image' && !hadSavedDraft.current && !promptEdited.current && !editedImagePages.current.size) {
        const pages=remoteJob.pages.map(p=>({title:`第 ${p.index+1} 张`,prompt:String(p.input.prompt??''),card:p.input.card as ImageCardCopy|undefined}));
        setImageCount(pages.length);setImagePrompts(pages);setPrompt(pages[0]?.prompt??'');setImageCard(pages[0]?.card);
        setImageLayout(pages[0]?.card?'card':'model');
      }
      setResult(null);
    }
    const done=remoteJob.pages.filter(page=>page.state==='succeeded' && page.result?.filePath);
    if(kind==='image' && (remoteJob.pages.length>1 || imageCount>1)) {
      setImageResults(done.map(page=>({...page.result!,filePath:page.result!.filePath!,mimeType:page.result!.mimeType??'',pageIndex:page.index})).sort((a,b)=>a.pageIndex-b.pageIndex));
    } else if(done[0]?.result?.filePath)setResult({...done[0].result,filePath:done[0].result.filePath,mimeType:done[0].result.mimeType??''});
    setImageProgress((remoteJob.pages.find(p=>p.state==='running')?.index??0)+1);
    const failures=remoteJob.pages.filter(p=>!p.excluded && (p.state==='failed'||p.state==='interrupted'));
    setGenError(failures.length?failures.map(p=>`第 ${p.index+1} 项：${p.result?.error??'上次执行中断，需核对后继续'}`).join('；'):null);
    for(const page of done)if(page.result?.assetId&&!notifiedAssets.current.has(page.result.assetId)){
      notifiedAssets.current.add(page.result.assetId);
      onGenerated?.({...page.result,filePath:page.result.filePath!,mimeType:page.result.mimeType??''});
    }
  },[remoteJob?.id,remoteJob?.updatedAt,hydratedDraftKey,draftKey]);

  const title = kind === "image" ? "图片创作" : "视频创作";
  const Icon = kind === "image" ? ImageIcon : Video;
  const verb = kind === "image" ? "image:generate" : "video:generate";
  const buttonLabel = kind === "image" ? "生成图片" : "生成视频";

  /** 拉一次今日额度(图片 / 视频共用同一入口,只是 kind 不同)。取不到就不显示 ——
   *  额度是锦上添花,不能因为它读不到而挡住面板 */
  async function refreshQuota() {
    try {
      setQuota(await window.gravity.quota.get(kind));
    } catch {
      setQuota(null);
    }
  }

  // 面板打开时取一次。生成完还会再取一次 —— 只有生成会改这个数字
  useEffect(() => {
    void refreshQuota();
  }, [kind, remoteJob?.updatedAt]);

  // 视频:模型 / 分辨率 / 时长是一组联动项,可选项全从模型清单算 —— 加模型时这里不用改
  const durationOptions = videoDurations(videoModelId, videoResolution);
  useEffect(() => {
    if (!isVideoDurationValid(videoModelId, videoResolution, videoDuration)) {
      setVideoDuration(defaultVideoDuration(videoModelId, videoResolution));
    }
  }, [videoModelId, videoResolution, videoDuration]);

  // 生成期间订阅进度事件(仅视频)。主进程按官方建议的 10 秒轮询推一次,这里只做展示
  useEffect(() => {
    if (kind !== "video" || !generating) return;
    setProgress(null);
    return window.gravity.video.onProgress(setProgress);
  }, [kind, generating]);

  function pickStyle(next: string) {
    if (next) setImageQuality('quick');
    setStyle(next);
  }

  const cardText = (card?:ImageCardCopy) => card ? [card.heading,card.takeaway,...card.points].join("") : "";
  const visibleText = kind === "image" && imageLayout === "card"
    ? imageCount > 1 ? imagePrompts.map(item=>cardText(item.card)).join("") : cardText(imageCard)
    : kind === "image" && imageCount > 1 ? imagePrompts.map(item=>item.prompt).join("") : prompt;
  function imageInputIssue(input: Parameters<typeof cardIssue>[0]) {
    return cardIssue(input) || (input.card && ["", "中文内容卡片"].includes(String(input.prompt ?? "").trim())
      ? "请填写画面构思，说明主体、动作和场景" : null);
  }
  function imagePageInput(index: number) {
    const page = imageCount > 1 ? imagePrompts[index] : index === 0 ? { prompt, card: imageCard } : undefined;
    return imageLayout === "card"
      ? { prompt: page?.prompt, card: page?.card ?? { heading: "", takeaway: "", points: [""] } }
      : { prompt: page?.prompt };
  }
  const imageIssues = kind === "image" ? Array.from({ length: imageCount }, (_, index) => ({ index, message: imageInputIssue(imagePageInput(index)) })).filter(issue => issue.message) : [];
  const readyToGenerate = kind === "image" ? !!imagePurpose && imageIssues.length === 0 : !!prompt.trim();
  const readyCurrentImage = kind === "image" && !!imagePurpose && !imageInputIssue(imagePageInput(activeImagePage));
  function changeImageCount(count:number) {
    setFailedOptimizations([]);
    if(imageCount===1 && count>1)singleImageDraft.current={prompt,card:imageCard};
    if(count===1 && imageCount>1) {setPrompt(singleImageDraft.current.prompt || imagePrompts[0]?.prompt || "");setImageCard(singleImageDraft.current.card ?? imagePrompts[0]?.card);}
    if(count>1) setImagePrompts(previous=>Array.from({length:count},(_,index)=>previous[index] ?? {title:`第 ${index+1} 张`,prompt:""}));
    setImageCount(count);setResult(null);setImageResults([]);setGenError(null);
  }
  async function handleScan() {
    if(!selectedTask)return;
    const id=selectedTaskId;setScanning(true);setGenError(null);
    try {
      const content = !sourceVariant && selectedTask.contentId ? await window.gravity.content.get(selectedTask.contentId) as GeneratedContent | null : null;
      if(content && (content.channel!==selectedTask.channel || (content.taskId && content.taskId!==id)))throw new Error("文案归属与任务不一致，请刷新后重试");
      const variant=sourceVariant ?? (sourceVariantId ? content?.variants.find(item=>item.id===sourceVariantId) : content?.variants[0]);
      if(sourceVariantId && !variant)throw new Error("文案方案已变更，请重新选择");
      const analysis=scanImageBrief(selectedTask,variant ? [variant.title,variant.body,...(variant.mediaPlan ?? [])].join("\n") : undefined);
      if(activeTaskId.current===id)setImageAnalysis(analysis);
    }catch(error){if(activeTaskId.current===id)setGenError(error instanceof Error ? error.message : "读取文案失败");}
    finally{setScanning(false);}
  }
  function choosePurpose(next: "cover" | "illustration") {
    if (next === imagePurpose) return;
    promptEdited.current = false; editedImagePages.current.clear(); setSourceImageCount(0);
    rememberPurpose(next); setImageCount(1); setImagePrompts([]); setImageCard(undefined); setResult(null); setImageResults([]); setGenNotice(null); setGenError(null);
    setPrompt(next === "cover" ? sourceVariant?.coverIdea ?? "" : "");
  }
  const promptBaseline=(index:number)=>JSON.stringify(imageCount>1?{prompt:imagePrompts[index]?.prompt??'',card:imagePrompts[index]?.card}:{prompt,card:kind==='image'?imageCard:undefined});
  function promptWasApplied(jobId: string, index: number) {
    try { return !!localStorage.getItem(`gravity:prompt-applied:${jobId}:${index}`); } catch { return false; }
  }
  function applyPromptPage(page:PromptPage,force=false){
    const output=page.output;if(!remotePrompt||page.state!=='succeeded'||!output?.prompt)return;
    const marker=`gravity:prompt-applied:${remotePrompt.id}:${page.index}`;
    if(!force){try{if(localStorage.getItem(marker))return;}catch{} }
    const baseline=remotePrompt.mode==='pages'?promptBaseline(page.index):JSON.stringify({count:imageCount,prompt,card:imageCard,pages:imagePrompts});
    if(!force && (baseline!==page.before || remotePrompt.count!==imageCount))return 'conflict';
    if(remotePrompt.mode==='pages'){
      setImagePrompts(previous=>Array.from({length:imageCount},(_,index)=>{const item=previous[index]??{title:`第 ${index+1} 张`,prompt:''};return index===page.index?{...item,prompt:output.prompt!,card:output.card??item.card}:item;}));
    }else{
      setPrompt(output.prompt);if(output.card)setImageCard(output.card);
      if(output.prompts){setImagePrompts(output.prompts);setImageCount(output.prompts.length);}
    }
    try{localStorage.setItem(marker,'1');}catch{}
    setGenNotice(output.notice??'后台优化结果已载入并保留，可继续编辑。');
    return 'applied';
  }
  useEffect(()=>{
    if(!remotePrompt || (kind==='image'&&hydratedDraftKey!==draftKey))return;
    const applied = remotePrompt.pages.map(page=>applyPromptPage(page));
    const failed = remotePrompt.pages.filter(page=>page.state==='failed');
    if (applied.includes('conflict')) setPromptFeedback({state:'info',message:'描述已生成；你在提交后修改了内容，尚未覆盖。可在此选择采用结果。'});
    else if (backgroundOptimizing) setPromptFeedback({state:'working',message:`正在后台生成描述，已完成 ${remotePrompt.pages.filter(page=>page.state==='succeeded').length}/${remotePrompt.pages.length} 项；可切换页面。`});
    else if (failed.length) setPromptFeedback({state:'error',message:`${failed.map(page=>`${promptResultLabel(kind,remotePrompt.mode,page.index,remotePrompt.count)}：${promptErrorMessage(page.output?.error || '生成中断').replace(/[。；]+$/,'')}`).join('；')}。${kind==='video'?'原视频描述已保留，可继续编辑或使用原描述生成视频。':'原内容已保留，可重试描述生成。'}`,detail:failed.map(page=>page.output?.error || '生成中断').join('；')});
    else if (applied.includes('applied') || remotePrompt.state==='succeeded') setPromptFeedback({state:'success',message:kind==='video' ? '视频描述已填入，可继续编辑。' : remotePrompt.mode==='pages' ? `第 ${remotePrompt.pages.filter(page=>page.state==='succeeded').map(page=>page.index+1).join('、')} 张描述已填入，可继续编辑。` : imageCount>1 ? '整组描述已填入，可逐页检查。' : '图片描述已填入，可继续编辑。'});
    else if (remotePrompt.state==='cancelled') setPromptFeedback({state:'info',message:'描述生成已停止，已完成的结果已保留。'});
  },[remotePrompt,hydratedDraftKey]);
  const imagePlanningOptions=()=>({imageModelId:modelId,imageAspectRatio:(selectedTask?.channel==='douyin'?'9:16':'4:3') as '9:16'|'4:3',...(imageLayout==='model'&&imageReference?{imageReferenceId:imageReference.id}:{})});
  async function startPromptJob(pages:{index:number;input:PromptInput;before:string}[],mode:'pages'|'plan'){
    setPromptGenerating(true);setGenError(null);setPromptFeedback({state:'working',message:kind==='video'?'正在优化视频描述，可切换页面；结果会保留。':mode==='pages'?`正在生成第 ${pages.map(page=>page.index+1).join('、')} 张描述；其他页会保留。`:imageCount>1?'正在规划整组描述，可切换页面；结果会保留。':'正在生成图片描述，可切换页面；结果会保留。'});
    try{await window.gravity.promptJobs.start({taskId:selectedTaskId,variantId:sourceVariant?.id??sourceVariantId??loadedVariantId??'default',scope:promptScope,kind,count:imageCount,mode,pages:pages.map(page=>({...page,input:{...page.input,...(kind==='image'?{imageQuality,...imagePlanningOptions()}:{})}}))});await refreshPromptJobs();}
    catch(e){const detail=e instanceof Error?e.message:'无法提交后台优化';setPromptFeedback({state:'error',message:`${promptErrorMessage(detail)}。原内容已保留，请重试描述生成。`,detail});}finally{setPromptGenerating(false);}
  }
  async function optimizeExistingPages(onlyFailed = false, regenerate = false, selectedIndices?: number[]) {
    if (readOnlyTask || promptGenerating || descriptionBusy || !selectedTaskId) return;
    const run = ++optimizationRun.current;
    if (onlyFailed) regenerate = failedPromptRegenerate.current;
    failedPromptRegenerate.current = regenerate;
    const indices = [...new Set(selectedIndices ?? (onlyFailed ? failedOptimizations : imagePrompts.map((_, index) => index)))].filter(index => index >= 0 && index < imageCount && (regenerate || !editedImagePages.current.has(index))).sort((a,b)=>a-b);
    if (!indices.length) { setGenNotice("手动修改的画面已保留，无需自动覆盖。"); return; }
    const conceptFor=(index:number)=>regenerate
      ? `为这组图片的第 ${index+1}/${imageCount} 张重新设计画面描述，不局限于旧构图。保持当前任务主题、每页表达目的、张数和顺序，统一整组风格。只返回这一页的完整生图描述。\n整组上下文：\n${imagePrompts.map((page,i)=>`第 ${i+1} 张：${page.prompt}`).join('\n')}`
      : `这是原方案第 ${index+1}/${imageCount} 张，只优化当前画面，保留主题、主体、动作、构图和数量。缺少实拍时可用概念插画。\n${imagePrompts[index].prompt}`;
    if(window.gravity.promptJobs){
      await startPromptJob(indices.map(index=>({index,before:promptBaseline(index),input:{taskId:selectedTaskId,variantId:sourceVariant?.id??sourceVariantId??loadedVariantId??'default',kind:'image',imagePurpose:'illustration',imageCount:1,imageStyle:style||undefined,imageConcept:imagePageVisualConcept(imagePrompts[index].prompt,index),imageContext:conceptFor(index)+"\n"+currentImagePageConcept(index,imageCount,imagePrompts)}})),'pages');return;
    }
    setPromptGenerating(true); setGenError(null); setGenNotice("正在逐张优化，全部原描述会保留；完成一张即更新一张。");
    setOptimizationProgress({done:0,total:indices.length});
    const failures: number[] = [];
    const reasons: string[] = [];
    const notices: string[] = [];
    let cursor = 0, done = 0;
    const worker = async () => {
      while (cursor < indices.length && optimizationRun.current === run) {
        const index = indices[cursor++];
        try {
          const res = await window.gravity.plan.generatePrompt({...imagePlanningOptions(),taskId:selectedTaskId, variantId:sourceVariantId ?? loadedVariantId, kind:"image", imageQuality, imagePurpose:"illustration", imageCount:1, imageStyle:style || undefined,
            imageConcept:imagePageVisualConcept(imagePrompts[index].prompt,index),imageContext:conceptFor(index)+"\n"+currentImagePageConcept(index,imageCount,imagePrompts)});
          if (optimizationRun.current !== run) return;
          if (!res.ok || !res.prompt?.trim()) throw new Error(res.error || "模型未返回有效描述");
          if (res.notice || res.usedTemplate) notices.push(`第 ${index+1} 张：${res.notice || "使用备用描述，请检查"}`);
          setImagePrompts(previous => previous.map((item, i) => i === index && (regenerate || !editedImagePages.current.has(index)) ? {...item,prompt:res.prompt!,card:res.card ?? item.card} : item));
        } catch (error) {
          if (optimizationRun.current !== run) return;
          failures.push(index); reasons.push(`第 ${index+1} 张：${error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "") : "优化失败"}`);
        } finally {
          if (optimizationRun.current === run) setOptimizationProgress({done:++done,total:indices.length});
        }
      }
    };
    try {
      await Promise.all([worker(), worker()]);
      if (optimizationRun.current !== run) return;
      setFailedOptimizations(failures.sort((a,b)=>a-b));
      setGenNotice(`已处理 ${indices.length} 张，${indices.length-failures.length} 张描述已更新；${regenerate ? '所选页已重新设计，未选页和失败页保留原描述。' : '原方案顺序和手动修改均已保留。'}${notices.length ? " " + notices.join("；") : ""}`);
      if (failures.length) setGenError(`有 ${failures.length} 张未优化，仍保留原描述，可继续编辑或仅重试这些页面。${reasons.join("；")}`);
    } finally { if (optimizationRun.current === run) { setPromptGenerating(false); setOptimizationProgress(null); } }
  }
  async function generateCurrentImagePrompt() {
    if (readOnlyTask || promptGenerating || descriptionBusy || !selectedTaskId || !imagePurpose) return;
    const index = activeImagePage, scope = promptScope;
    const input: PromptInput = {
      taskId: selectedTaskId, variantId: sourceVariant?.id ?? sourceVariantId ?? loadedVariantId ?? 'default',
      kind: 'image', imageQuality, imagePurpose: imagePurpose as 'cover' | 'illustration', imageCount: 1, imageStyle: style || undefined,
      imageConcept: imagePageVisualConcept(imagePrompts[index]?.prompt ?? "",index),
      imageContext: currentImagePageConcept(index, imageCount, imagePrompts),
      ...(materialLabel && sourceVariant ? {imageBrief:{label:materialLabel,sourceText:sourceVariant.body}} : {}),
    };
    if (window.gravity.promptJobs) return startPromptJob([{index,input,before:promptBaseline(index)}], 'pages');
    setPromptGenerating(true);setGenError(null);
    setPromptFeedback({state:'working',message:`正在生成第 ${index+1} 张描述；其他页会保留。`});
    try {
      const output = await window.gravity.plan.generatePrompt({...input,...imagePlanningOptions()});
      if (currentPromptScope.current !== scope) return;
      if (!output.ok || !output.prompt?.trim()) throw new Error(output.error || '未返回可用描述');
      // 显式生成本页允许更新此前编辑的内容；生成期间编辑器禁用，其他页保持原样。
      setImagePrompts(previous=>Array.from({length:imageCount},(_,i)=>{
        const page=previous[i]??{title:`第 ${i+1} 张`,prompt:''};
        return i===index?{...page,prompt:output.prompt!,card:output.card??page.card}:page;
      }));
      setPromptFeedback({state:'success',message:`第 ${index+1} 张描述已填入，可继续编辑。${output.notice || (output.usedTemplate?'使用备用描述，请检查内容。':'')}`});
    } catch (error) {
      if (currentPromptScope.current === scope) setPromptFeedback({state:'error',message:`第 ${index+1} 张描述生成失败：${error instanceof Error?error.message:String(error)}。原内容已保留，可重试描述生成。`});
    } finally { setPromptGenerating(false); }
  }
  async function handleAutoGenerate(wholeBatch = false, replanFromSource = false, ideaOverride?: string) {
    if(readOnlyTask || promptGenerating || descriptionBusy)return;
    if (kind === 'image' && imageCount > 1 && !wholeBatch) return generateCurrentImagePrompt();
    if (kind === "image" && !imagePurpose) { setGenError("请先选择封面或插图"); return; }

    if (!selectedTaskId) {
      setGenError("请先选一条任务");
      return;
    }
    if (kind === "image" && sourceImageCount && imageCount > 1 && !replanFromSource) return optimizeExistingPages();
    const requestedTaskId = selectedTaskId;
    setPromptGenerating(true);
    setGenError(null);
    setGenNotice(null);
    // 规划失败时保留已编辑内容；成功后再替换。
    try {
      const input:PromptInput = {
        taskId: selectedTaskId,
        ...(sourceVariantId || loadedVariantId ? { variantId: sourceVariantId ?? loadedVariantId } : {}),
        kind,
        ...(materialLabel && sourceVariant ? { imageBrief: { label: materialLabel, sourceText: sourceVariant.body } } : {}),
        ...(kind === "image" ? { imageQuality, imagePurpose: imagePurpose as "cover" | "illustration", ...(replanFromSource ? {imageContext:"根据任务主题、目标与所选方案正文重新规划整组。先提取正文明确的检查事项或关键观点，再为每页分配一个不同要点；覆盖完整，不因旧分镜反复强调同一事项。旧画面构图不作为限制。每页 card 给出事项、具体动作与验证依据；画面必须表现该动作或关系，不能只是空屏幕、便签或办公氛围。若正文不足以覆盖任务要求，返回 error 说明缺少什么，不编造。"} : imageCount > 1 ? { imageConcept: "逐张优化以下已有画面，严格保持张数、顺序、主题和各页素材要求，不重新分配观点：\n" + imagePrompts.map((page, index) => `第 ${index + 1} 张：${page.prompt}`).join("\n\n") } : prompt.trim() ? {imageConcept: prompt} : {}), imageStyle: style || undefined, ...(imageCount > 1 ? { imageCount } : {}) } : {
          videoDurationSec: videoDuration,
          videoModelId,
        }),
      };
      if(kind==='image')Object.assign(input,imagePlanningOptions());
      if (ideaOverride?.trim()) { input.imageConcept = ideaOverride.trim(); delete input.imageContext; }
      if(window.gravity.promptJobs){input.variantId=sourceVariant?.id??sourceVariantId??loadedVariantId??'default';await startPromptJob([{index:0,input,before:JSON.stringify({count:imageCount,prompt,card:imageCard,pages:imagePrompts})}],'plan');return;}
      const res = await window.gravity.plan.generatePrompt(input as Parameters<typeof window.gravity.plan.generatePrompt>[0]);
      if (activeTaskId.current !== requestedTaskId) return;
      if (res.ok && res.prompt) {
        if (kind === "image" && imageCount > 1 && (res.prompts?.length !== imageCount || res.prompts.some(item => !item.prompt.trim()))) throw new Error("多图描述数量不完整，请重新生成描述");
        setImagePrompts(previous => (res.prompts ?? []).map((page, index) => !replanFromSource && editedImagePages.current.has(index) ? previous[index] ?? page : page));
        setImageCard(res.card);
        if (kind === "image" && res.analysis) setImageAnalysis(res.analysis);
        if (ideaOverride || !sourceImageCount || !promptEdited.current) setPrompt(res.prompt);
        // 模型没给出正文时主进程会用模板兜底(usedTemplate)—— 那是可编辑的起点,不是失败
        setGenNotice(res.notice ?? (res.usedTemplate ? "模型没给出可用结果,已用模板生成" : null));
      } else if (res.ok) {
        setGenError("生成成功但 prompt 为空,请重试");
      } else {
        if (kind === "image" && imageCount > 1 && res.prompts?.length) {
          const recovered = res.prompts;
          setImagePrompts(previous => Array.from({length:imageCount}, (_,index) => (editedImagePages.current.has(index) ? previous[index] : recovered[index] ?? previous[index]) ?? {title:`第 ${index+1} 张`,prompt:""}));
          if (res.analysis) setImageAnalysis(res.analysis);
        }
        // 失败时也保存已通过检查的页，剩余页不覆盖用户编辑。
        const msg = res.error ?? "未知错误(IPC 返 {ok:false} 但无 error 字段)";
        console.error("[plan:generate-prompt]", msg);
        setGenError(msg);
      }
    } catch (err) {
      if (activeTaskId.current !== requestedTaskId) return;
      // IPC 链路本身的异常(renderer ↔ main 断 / preload 抛),跟主进程逻辑错分开
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[plan:generate-prompt] IPC 异常", err);
      setGenError(kind === "image" ? msg : `IPC 异常:${msg}`);
    } finally {
      setPromptGenerating(false);
    }
  }

  function currentImageBatchKey() {
    return JSON.stringify({task:selectedTaskId,prompts:imagePrompts,layout:imageLayout,quality:imageQuality,modelId,style,imagePurpose,reference:imageReference?.id,channel:selectedTask?.channel});
  }
  function completeImagePages(pages: { index: number; input: Record<string, unknown> }[]) {
    if (kind !== 'image') return pages;
    return Array.from({ length: imageCount }, (_, index) => ({
      index,
      input: pages.find(page => page.index === index)?.input ?? { ...pages[0]?.input, prompt: '' },
    }));
  }
  const resumableJob=remoteJob && !['succeeded','cancelled'].includes(remoteJob.state) ? remoteJob : undefined;
  const continueEdited = kind==='image' && resumableJob?.state==='paused' && resumableJob.sampleIndex===undefined;
  const waitingSample=!!resumableJob && resumableJob.sampleIndex!==undefined && !resumableJob.sampleApproved;
  const sampleSucceeded=waitingSample && resumableJob?.pages.find(p=>p.index===resumableJob.sampleIndex)?.state==='succeeded';
  const sampleDraftNeedsCompletion = !!sampleSucceeded && !!resumableJob?.pages.some(page => page.state !== 'succeeded' && imageInputIssue(page.input));
  const samplePendingPages = sampleDraftNeedsCompletion ? resumableJob!.pages.filter(page => page.state !== 'succeeded') : [];
  const sampleDraftIssues = samplePendingPages.filter(page => imageInputIssue(page.input)).map(page => ({ index: page.index, message: imageInputIssue(imagePageInput(page.index)) })).filter(issue => issue.message);
  const visibleInputIssues = sampleDraftNeedsCompletion ? sampleDraftIssues : !resumableJob ? imageIssues : [];
  const pendingCount=resumableJob ? waitingSample && !sampleSucceeded ? 1 : resumableJob.pages.filter(p=>!p.excluded && p.state!=='succeeded').length : kind==='image'?imageCount:1;
  const failedPage=remoteJob?.pages.find(p=>!p.excluded && (p.state==='failed'||p.state==='interrupted'));
  const failure=genError ? generationFailure(genError,failedPage?.result?.qualityRejected) : null;
  const canSample=kind==='image' && imageCount>1 && !resumableJob && !!window.gravity.mediaJobs;
  async function handleGenerate(reworkIndex?:number, sample = false, reworkAll = false, selectedIndices?:number[]) {
    if(readOnlyTask || generating || generationPreflight.current)return;
    if(window.gravity.generationBudget && selectedTaskId && quota?.enforced !== false) {
      generationPreflight.current=true;setGenerating(true);setGenError(null);
      const scope=currentPromptScope.current;
      try {
        const budget=await window.gravity.generationBudget.get(selectedTaskId);
        if(scope!==currentPromptScope.current)return;
        const counter=kind==='image'?'image':'video';
        if(budget.used[counter]>=budget.limits[counter]) {
          setGenError(`本任务${kind==='image'?'绘图':'视频生成'}次数已用满（${budget.used[counter]}/${budget.limits[counter]} 次），尚未提交生成。请管理员在套餐权益中提高对应任务上限后再试；已选图片和现有成果保留。`);
          return;
        }
      } catch(error) {
        if(scope===currentPromptScope.current)setGenError(`无法核对任务生成上限，尚未提交。${error instanceof Error?error.message:'请稍后重试'}`);
        return;
      } finally { generationPreflight.current=false;setGenerating(false); }
    }
    const selectedPages = selectedIndices ? [...new Set(selectedIndices)].filter(index=>Number.isInteger(index)&&index>=0&&index<imageCount).sort((a,b)=>a-b) : undefined;
    if(selectedPages && (!selectedPages.length || !remoteJob))return;
    if(!selectedPages && !reworkAll && !sample && reworkIndex===undefined && remoteJob && !['succeeded','cancelled'].includes(remoteJob.state) && !sampleDraftNeedsCompletion && !continueEdited) {
      setGenerating(true);setGenError(null);
      try{await window.gravity.mediaJobs.resume(remoteJob.id);await refreshMediaJobs();}catch(e){setGenError(e instanceof Error?e.message:String(e));}finally{setGenerating(false);}return;
    }
    if (kind === "image" && !imagePurpose) { setGenError("请先选择封面或插图"); return; }
    const singlePageIndex = sample ? activeImagePage : reworkIndex;
    const inputIssue = kind === "image" ? selectedPages ? selectedPages.map(index=>imageInputIssue(imagePageInput(index))).find(Boolean) : singlePageIndex !== undefined
      ? imageInputIssue(imagePageInput(singlePageIndex))
      : reworkAll ? imageIssues[0]?.message : continueEdited ? resumableJob?.pages.filter(p=>!p.excluded && p.state!=='succeeded').map(p=>imageInputIssue(imagePageInput(p.index))).find(Boolean) : sampleDraftNeedsCompletion ? sampleDraftIssues[0]?.message : imageIssues[0]?.message
      : !readyToGenerate ? "请填写视频描述" : null;
    if (inputIssue) { setGenError(inputIssue); return; }
    if(kind==='video' && (referenceVideoId || imageReference) && (!window.gravity.mediaJobs || !selectedTaskId || videoModelId==='MiniMax-Hailuo-2.3')){
      setGenError('请在任务中选择 H3 或 Wan 后使用参考素材'); return;
    }
    if(window.gravity.mediaJobs && selectedTaskId) {
      setGenerating(true); setGenError(null);
      try {
        if(kind==='image'&&imageLayout==='card') {
          const indices = selectedPages ?? (singlePageIndex !== undefined ? [singlePageIndex] : reworkAll ? Array.from({length:imageCount},(_,index)=>index) : continueEdited ? resumableJob!.pages.filter(page=>!page.excluded && page.state!=='succeeded').map(page=>page.index) : sampleDraftNeedsCompletion ? samplePendingPages.filter(page=>imageInputIssue(page.input)).map(page=>page.index) : Array.from({length:imageCount},(_,index)=>index));
          indices.forEach(index=>validateImageCard(imagePageInput(index).card));
        }
        const pages=kind==='image' ? (imageCount>1?imagePrompts:[{prompt,card:imageCard}]).map((page,index)=>({index,input:{prompt:page.prompt||'中文内容卡片',...(imageLayout==='card'?{card:page.card}:{}),quality:imageQuality,modelId,...(imageLayout==='model'&&imageReference?{referenceImageId:imageReference.id}:{}),...(style?{style}:{}),imagePurpose:imagePurpose||undefined,aspectRatio:selectedTask?.channel==='douyin'?'9:16':'4:3'}})) : [{index:0,input:{prompt,...(referenceVideoId?{referenceVideoId}:{}),...(imageReference?{referenceImageId:imageReference.id}:{}),modelId:videoModelId,resolution:videoResolution,duration:videoDuration,...(selectedTask?.channel==='douyin'&&videoModelId!=='MiniMax-Hailuo-2.3'?{ratio:'9:16'}:{})}}];
        const requestedPages = selectedPages ? completeImagePages(pages).filter(page=>selectedPages.includes(page.index)) : reworkAll ? completeImagePages(pages) : continueEdited && reworkIndex===undefined && !sample
          ? resumableJob!.pages.filter(page=>!page.excluded && page.state!=='succeeded').map(page=>{
              const {referenceImageId: _referenceImageId,...originalInput}=page.input;
              const edited=imagePageInput(page.index);
              return {index:page.index,input:{...originalInput,prompt:edited.prompt??'',card:edited.card}};
            })
          : sampleDraftNeedsCompletion && reworkIndex === undefined && !sample
          ? samplePendingPages.map(page => {
              const edited = imagePageInput(page.index);
              // 本地参考图由后台从原批次快照继承，避免重启后重新使用已失效的临时引用。
              const { referenceImageId: _referenceImageId, ...originalInput } = page.input;
              // 已填写完整的快照保持原样；只补齐试样提交时尚未完成的页面。
              return { index: page.index, input: imageInputIssue(page.input) ? { ...originalInput, prompt: edited.prompt ?? "", card: edited.card } : originalInput };
            })
          : (reworkIndex !== undefined ? completeImagePages(pages).filter(page=>page.index===reworkIndex) : completeImagePages(pages)).map(page => kind === 'image' && imageLayout === 'card' ? { ...page, input: { ...page.input, card: imagePageInput(page.index).card } } : page);
        await window.gravity.mediaJobs.start({taskId:selectedTaskId,variantId:sourceVariant?.id??sourceVariantId??loadedVariantId??'default',kind,scope:mediaScope,...(sample?{sampleIndex:activeImagePage}:{}),...(reworkAll && remoteJob ? {baseJobId:remoteJob.id,replaceAll:true} : {}),...((!!selectedPages || !reworkAll && reworkIndex!==undefined || (sampleDraftNeedsCompletion || continueEdited) && !sample)&&remoteJob?{baseJobId:remoteJob.id}:{}),pages:requestedPages});
        if(selectedPages)setPartialImagePicker(false);
        onGenerationStart?.(); await refreshMediaJobs();
      } catch(e){setGenError(e instanceof Error?e.message:'提交后台生成失败');}
      finally{setGenerating(false);}
      return;
    }
    const batchKey = currentImageBatchKey();
    const completed = new Set(imageBatchKey.current === batchKey && imageResults.length < imagePrompts.length ? imageResults.map(item=>item.pageIndex) : []);
    const resumeAt = completed.size;
    setGenerating(true);
    onGenerationStart?.();
    setGenError(null);
    setResult(null);
    if (!resumeAt) setImageResults([]);
    setImageProgress(resumeAt);
    try {
      if (kind === "image" && imageLayout === "card") {
        if (imageCount > 1) imagePrompts.forEach(item => validateImageCard(item.card));
        else validateImageCard(imageCard);
      }
      if (kind === "image" && imageCount > 1) {
        if (quota?.enforced && quota.remaining < imageCount - resumeAt) throw new Error(`还需要 ${imageCount - resumeAt} 张额度，今日剩余 ${quota.remaining} 张`);
        imageBatchKey.current = batchKey;
        const rejected: string[] = [];
        for (let index = 0; index < imagePrompts.length; index++) {
          if (completed.has(index)) continue;
          setImageProgress(index + 1);
          const res = await window.gravity.image.generate({ ...(selectedTaskId ? { taskId: selectedTaskId } : {}), prompt: imagePrompts[index].prompt || "中文内容卡片", ...(imageLayout === "card" ? { card: imagePrompts[index].card } : {}), quality: imageQuality, modelId, ...(imageLayout === "model" && imageReference ? { referenceImageId: imageReference.id } : {}), ...(style ? { style } : {}), aspectRatio: selectedTask?.channel === "douyin" ? "9:16" : "4:3" });
          if (!res.ok || !res.filePath) {
            const message = `第 ${index+1} 张生成失败：${(res.error ?? "未知错误").replace(/[。\s]+$/, "")}`;
            if (res.qualityRejected) { rejected.push(message); setGenError(`${message}；已保留描述，继续生成其他页面。`); continue; }
            throw new Error(`${message}。${completed.size ? `已完成 ${completed.size} 张并保留，画面描述未清空。` : "本次尚未保存图片，画面描述已保留。"}`);
          }
          const info = { filePath: res.filePath, mimeType: res.mimeType ?? "", assetId: res.assetId, placeholder: res.placeholder, notice: res.notice, pageIndex:index };
          completed.add(index);
          setImageResults(previous => [...previous, info].sort((a,b)=>a.pageIndex-b.pageIndex));
          onGenerated?.(info);
        }
        if (rejected.length) setGenError(`已保存 ${completed.size}/${imageCount} 张，${rejected.length} 张质量检查未通过，可继续生成缺失页。${rejected.join("；")}`);
        return;
      }
      // 按 kind 显式分支:两个 generate 的入参不同(只有图片有模型与画风),
      // 走 window.gravity[kind] 的联合类型会让它们过不了类型检查
      const res =
        kind === "image"
          ? await window.gravity.image.generate({ ...(selectedTaskId ? { taskId: selectedTaskId } : {}), prompt: prompt || "中文内容卡片", ...(imagePurpose === "cover" ? { imagePurpose: "cover" as const } : {}), ...(imageLayout === "card" ? { card: imageCard } : {}), quality: imageQuality, modelId, ...(imageLayout === "model" && imageReference ? { referenceImageId: imageReference.id } : {}), ...(style ? { style } : {}), aspectRatio: selectedTask?.channel === "douyin" ? "9:16" : "4:3" })
          : await window.gravity.video.generate({
              prompt,
              ...(selectedTaskId ? { taskId: selectedTaskId } : {}),
              modelId: videoModelId,
              resolution: videoResolution,
              duration: videoDuration,
              ...(selectedTask?.channel === "douyin" && videoModelId !== "MiniMax-Hailuo-2.3" ? { ratio: "9:16" as const } : {}),
            });
      if (res.ok && res.filePath) {
        const info = { filePath: res.filePath, mimeType: res.mimeType ?? "", assetId: res.assetId, placeholder: res.placeholder, notice: "notice" in res ? res.notice as string | undefined : undefined };
        setResult(info);
        onGenerated?.(info);
      } else {
        const msg = res.error ?? "未知错误";
        console.error(`[${verb}]`, msg);
        setGenError(msg);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[${verb}] IPC 异常`, e);
      setGenError(kind === "image" ? msg : `IPC 异常:${msg}`);
    } finally {
      setGenerating(false);
      // 生成成功/失败都可能改了这个数字(失败尤其可能是「额度用完了」)—— 重新取一次,
      // 让面板上那行与刚才发生的事对得上
      void refreshQuota();
    }
  }

  return (
    <section data-work-location={`${selectedTaskId}:${sourceVariant?.id??sourceVariantId??loadedVariantId}:${kind}:${activeImagePage}`} className={`generation-workspace generation-document ${kind === "image" ? "generation-focused" : ""}`} aria-label={title}>
      <WorkshopTaskToolbar onChooseCreation={onChooseCreation} onChoosing={setChoosingFormat} tasks={eligibleTasks} channel={channel} onChannelChange={next=>{setChannel(next);setPickedTaskId("");}} onCreate={onNavigate ? ()=>onNavigate("calendar") : undefined} disabled={generating || promptGenerating || scanning} label={`${title}渠道`}/>
      <div hidden={choosingFormat}>
      <div className="gravity-draft-context generation-context">
        <div>{selectedTask ? <ChannelIcon channel={selectedTask.channel} size={36}/> : <Icon aria-hidden="true" className="generation-context-icon" />}<section><strong>{selectedTask?.topic || title}</strong><p>{selectedTask ? [CHANNEL_LABELS[selectedTask.channel], selectedTask.date, TASK_STATUS_LABELS[selectedTask.status]].filter(Boolean).join(" · ") : "选择任务或直接写下你的创作描述"} · {title}</p></section></div>
        <div className="gravity-draft-selectors">
        <WorkshopTaskSelect tasks={workableTasks} value={selectedTaskId} onChange={setPickedTaskId} label="来源任务" ariaLabel="任务" disabled={generating || promptGenerating}
          hint={kind === "video" ? "仅显示视频脚本任务，图文笔记和长文不在此列" : "与任务看板同步，包含全部状态的任务"} />

          <button type="button" onClick={onClose} disabled={localGenerating || localPromptGenerating} aria-label="关闭" className="generation-close"><X aria-hidden="true" size={20}/></button>
        </div>
      </div>
      {readOnlyTask && <p role="status" className="rounded-xl border border-border bg-muted/30 p-4 text-sm text-muted-foreground">{selectedTask?.status === "published" ? "已发布任务仅供查看，保留原发布版本。" : selectedTask?.status === "skipped" ? "该任务已跳过，请在任务看板恢复后继续创作。" : "该任务正在生成文案，请完成后继续创作。"}</p>}
      {imageJourney && <ImageWorkflowGuide key={journeyKey} task={selectedTask} step={imageStep} onStep={setImageStep} idea={imageIdea} onIdea={setImageIdea} purpose={imagePurpose} onPurpose={choosePurpose} busy={generating || promptGenerating || scanning || scriptLoading} readOnly={!!readOnlyTask} hasResult={!!result || imageResults.length > 0} hasPlan={!!prompt.trim() || imagePrompts.some(page => !!page.prompt.trim())} onOpenAssets={onOpenAssets} onPrepare={() => { setImageStep('plan'); void handleAutoGenerate(true, true, imageIdea); }}/>}
      <div hidden={imageJourney && imageStep === 'idea'}>
      {kind === "image" && imageCount > 1 && <nav className="generation-page-strip" aria-label="选择配图页面" onKeyDown={event=>{if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;event.preventDefault();const next=Math.max(0,Math.min(imageCount-1,activeImagePage+(event.key==='ArrowLeft'?-1:1)));setPickedImagePage(String(next));event.currentTarget.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();}}>{Array.from({length:imageCount},(_,index) => {
        const item = imageResults.find(result => result.pageIndex === index);
        return <button key={index} type="button" aria-label={`编辑第 ${index+1} 张`} aria-pressed={activeImagePage===index} onClick={()=>setPickedImagePage(String(index))}>
          {item && !item.placeholder ? <img src={fileUrl(item.filePath)} alt=""/> : <span className="generation-page-placeholder"><ImageIcon size={20}/></span>}
          <strong>第 {index+1} 张</strong><small>{item ? item.placeholder ? "占位图" : "已生成" : generating && imageProgress === index+1 ? "生成中" : remoteJob?.pages.some(p=>p.index===index && ["failed","interrupted"].includes(p.state)) ? "未完成" : "待生成"}</small>
        </button>;
      })}</nav>}
      {kind==='image'&&imageCount>1&&<div className="my-3 flex flex-wrap items-center gap-3"><Button size="sm" variant="ghost" disabled={activeImagePage===0} onClick={()=>setPickedImagePage(String(activeImagePage-1))}>上一张画面</Button><span className="text-xs text-muted-foreground">第 {activeImagePage+1}/{imageCount} 张 · 聚焦上方缩略图后，可用左右方向键切换</span><Button size="sm" variant="ghost" disabled={activeImagePage===imageCount-1} onClick={()=>setPickedImagePage(String(activeImagePage+1))}>下一张画面</Button><Button size="sm" variant="outline" disabled={readOnlyTask||generating||promptGenerating||activeImagePage===imageCount-1||!imagePrompts[activeImagePage]?.prompt} onClick={()=>{
        const before=imagePrompts[activeImagePage+1];setCopiedPage({index:activeImagePage+1,page:before});editedImagePages.current.add(activeImagePage+1);setImagePrompts(previous=>previous.map((page,index)=>index===activeImagePage+1?{...page,prompt:previous[activeImagePage].prompt}:page));setGenNotice('已复制本页构图到下一张，下一张的标题与观点保留。模型和画风本来就应用于整组。');
      }}>复制本页构图到下一张</Button>{copiedPage&&<Button size="sm" variant="ghost" disabled={generating||promptGenerating} onClick={()=>{setImagePrompts(previous=>previous.map((page,index)=>index===copiedPage.index?copiedPage.page:page));setCopiedPage(null);}}>撤销构图复制</Button>}</div>}
      <div className="gravity-editor-workspace generation-document-workspace" data-image-step={imageJourney ? imageStep : undefined}>
        <Card hidden={imageJourney && imageStep === 'preview'} className="gravity-live-editor generation-document-editor">
          <CardHeader><div className="generation-header"><CardTitle>{kind === "image" ? "图片创作描述" : "视频画面描述"}</CardTitle><span className="text-sm text-muted-foreground">{kind === "image" ? "描述与构图" : "场景与镜头"}</span></div></CardHeader>
          <CardContent>
            {kind === "image" && <fieldset className="generation-image-purpose" disabled={readOnlyTask || generating || promptGenerating || scanning}>
              <legend>这张图片用在哪里？</legend>
              {contextPurpose || materialLabel ? <p>{imagePurpose === "cover" ? "封面 · 已带入封面构思，自动生成会在此基础上扩充" : "正文插图 · 解释当前素材位置的内容"}</p> : <div className="flex gap-3">{(["cover", "illustration"] as const).map(purpose => <label key={purpose} className={imagePurpose === purpose ? "is-selected" : ""}><input type="radio" name={`${studioId}-image-purpose`} checked={imagePurpose === purpose} onChange={() => choosePurpose(purpose)}/><span><strong>{purpose === "cover" ? "封面" : "插图"}</strong><small>{purpose === "cover" ? "突出主题，吸引阅读" : "配合正文，解释内容"}</small></span></label>)}</div>}
              {!imagePurpose && <p>请先选择用途，再生成提示词或图片。</p>}
            </fieldset>}
            <div className="gravity-editor-format generation-prompt-toolbar"><Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void handleAutoGenerate()}
          disabled={readOnlyTask || promptGenerating || descriptionBusy || scanning || workableTasks.length === 0 || (kind === "image" && !imagePurpose)}
        >{promptGenerating ? <Loader2 aria-hidden="true" className="mr-2 size-4 animate-spin"/> : <Sparkles aria-hidden="true" className="mr-2 size-4"/>}{promptGenerating ? (optimizationProgress ? `优化中 ${optimizationProgress.done}/${optimizationProgress.total}` : "生成中…") : kind === "image" && imageCount > 1 ? `自动生成 prompt · 第 ${activeImagePage+1} 张` : (kind === "image" && sourceImageCount ? "重新生成图片提示词" : loadedVariantId && kind === "video" ? "优化视频描述（可选）" : "自动生成 prompt")}</Button>
            <span>{kind === "image" ? imageCount>1 ? `仅生成第 ${activeImagePage+1} 张描述，其他页会保留` : (imagePurpose === "cover" ? "已有构思会保留，自动生成只补充画面细节" : "根据正文规划插图，也可以直接编辑") : "从任务生成描述，也可以直接编辑"}</span>
            {kind==='image' && imageCount>1 && <Button type="button" variant="outline" size="sm" disabled={readOnlyTask || scanning || promptGenerating || descriptionBusy || !selectedTask || !imagePurpose} title="重新设计全部画面描述，包括手动修改的页面；失败页保留原文，不自动生图" onClick={()=>void handleAutoGenerate(true,true)}>重新生成整组提示词</Button>}
            {kind==='image' && imageCount>1 && <Button type="button" variant="outline" size="sm" disabled={readOnlyTask || scanning || promptGenerating || descriptionBusy || !selectedTask || !imagePurpose} aria-expanded={partialPromptPicker} aria-controls={`${studioId}-partial-prompts`} onClick={()=>{setPartialPromptPages([]);setPartialPromptPicker(value=>!value);}}>重新生成部分提示词</Button>}
            </div>
            {kind === 'image' && imageCount > 1 && partialPromptPicker && <fieldset id={`${studioId}-partial-prompts`} className="generation-partial-prompts" disabled={readOnlyTask || scanning || promptGenerating || descriptionBusy}>
              <legend>选择要重新生成提示词的图片</legend>
              <p>所选页会按任务与整组内容重新生成，包括已手动修改的描述；未选页和已生成图片保留。</p>
              <div className="generation-partial-actions"><Button type="button" variant="ghost" size="sm" onClick={()=>setPartialPromptPages(Array.from({length:imageCount},(_,i)=>i))}>全选</Button><Button type="button" variant="ghost" size="sm" onClick={()=>setPartialPromptPages([])}>清空选择</Button><span aria-live="polite">已选 {partialPromptPages.length} / {imageCount} 张</span></div>
              <div className="generation-partial-options">{Array.from({length:imageCount},(_,index)=><label key={index} data-selected={partialPromptPages.includes(index)}><input type="checkbox" aria-label={`重新生成第 ${index+1} 张提示词`} checked={partialPromptPages.includes(index)} onChange={event=>setPartialPromptPages(previous=>event.target.checked?[...previous,index]:previous.filter(i=>i!==index))}/><span><strong>第 {index+1} 张</strong><small>{imagePrompts[index]?.card?.heading || imagePrompts[index]?.title || '待填写描述'}</small></span></label>)}</div>
              <div className="generation-partial-actions"><Button type="button" size="sm" disabled={!partialPromptPages.length} onClick={()=>{setPartialPromptPicker(false);void optimizeExistingPages(false,true,partialPromptPages);}}>重新生成所选 {partialPromptPages.length} 张</Button><Button type="button" variant="ghost" size="sm" onClick={()=>setPartialPromptPicker(false)}>取消</Button></div>
            </fieldset>}
            {kind === "image" && <div className="generation-scan-row"><Button type="button" variant="outline" className="generation-scan-button" disabled={scanning || promptGenerating || descriptionBusy || !selectedTask} onClick={()=>void handleScan()}>{scanning ? <Loader2 aria-hidden="true" className="animate-spin"/> : <ScanText aria-hidden="true"/>}{scanning ? "读取中…" : "扫描文案"}</Button><span className="text-xs text-muted-foreground">查看正文要点与配图依据</span></div>}
            {(promptFeedback || promptQueueError) && <div className="generation-prompt-feedback" data-state={promptQueueError?'error':promptFeedback?.state} role={promptQueueError || promptFeedback?.state==='error'?'alert':'status'} aria-label="描述生成反馈" aria-live="polite">
              <p>{promptQueueError || promptFeedback?.message}</p>
              {promptFeedback?.state==='error' && promptFeedback.detail && <details className="text-xs"><summary className="cursor-pointer">查看错误详情</summary><p>{promptFeedback.detail}</p></details>}
              {remotePrompt?.mode==='plan' && remotePrompt.state==='partial' && remotePrompt.pages.some(page=>page.output?.prompts?.length) && <Button variant="outline" size="sm" disabled={readOnlyTask || promptGenerating || descriptionBusy} onClick={()=>void window.gravity.promptJobs.resume(remotePrompt.id).then(refreshPromptJobs).catch(e=>setGenError(String(e)))}>保留已完成描述，继续缺失页</Button>}
              {promptFeedback?.state==='error' && <Button variant="outline" size="sm" disabled={readOnlyTask || promptGenerating || descriptionBusy} onClick={()=>void handleAutoGenerate()}>{kind==='video'?'重试视频描述':imageCount>1?'重试当前页描述':'重试图片描述'}</Button>}
              {kind==='video' && promptFeedback?.state==='error' && <Button variant="outline" size="sm" disabled={readOnlyTask || promptGenerating || descriptionBusy} onClick={()=>{const field=imageEditorRef.current?.querySelector<HTMLTextAreaElement>('textarea');field?.focus();field?.scrollIntoView?.({block:'center'});}}>编辑原视频描述</Button>}
              {promptFeedback?.state==='info' && remotePrompt?.pages.filter(page=>page.state==='succeeded' && page.output?.prompt && (remotePrompt.mode!=='pages'||page.index<imageCount) && !promptWasApplied(remotePrompt.id,page.index)).map(page=><Button key={page.index} variant="outline" size="sm" disabled={readOnlyTask || promptGenerating || descriptionBusy} onClick={()=>{applyPromptPage(page,true);setPromptFeedback({state:'success',message:'已采用生成结果，可继续编辑。'});}}>填入{kind==='video'?'视频描述':remotePrompt.mode==='pages'?`第 ${page.index+1} 张`:'整组'}生成结果</Button>)}
            </div>}
            <div data-scroll-memory="image-writing" className="gravity-editor-writing">
              {kind === "image" && imageAnalysis && <section className="generation-image-analysis" aria-label="文案扫描结果"><strong>创作依据 · {imageAnalysis.hasSource ? "已读取当前文案" : "仅有任务简报，请补充文案以提高相关性"}</strong><p>主题：{imageAnalysis.subject}</p><p>核心表达：{imageAnalysis.message}</p>{imageAnalysis.evidence.length>0 && <details><summary>查看正文依据（{imageAnalysis.evidence.length} 条）</summary><ul>{imageAnalysis.evidence.map((fact,index)=><li key={index}>{fact}</li>)}</ul></details>}<p>视觉方向：{imageAnalysis.visual}</p></section>}
              <h2 className="generation-document-title">{selectedTask?.topic || (kind === "image" ? "描绘你想呈现的画面" : "描述一段视频画面")}</h2>
        {scriptLoading && <p role="status" className="text-xs text-muted-foreground">正在载入已有脚本…</p>}
        {kind === "video" && loadedVariantId && <p className="text-xs text-muted-foreground">已载入已有脚本，可直接生成视频或先编辑描述。按所选时长制作视频片段；完整视频需要分镜制作和剪辑。</p>}

        {kind==='video'&&<VideoScriptAssistant taskId={selectedTaskId} variantId={sourceVariant?.id??sourceVariantId??loadedVariantId??'default'} type="visual" duration={videoDuration} currentDraft={prompt} disabled={readOnlyTask||generating||promptGenerating||scriptLoading} onApply={draft=>editVisualPrompt(draft.script)}/>}
        {kind==='image' && imageCount>1 && imagePrompts[activeImagePage]?.card && <div className="space-y-1 text-sm" aria-label="当前图片表达要点"><p><strong>本页要点：</strong>{imagePrompts[activeImagePage].card?.heading}</p><p className="text-muted-foreground">{imagePrompts[activeImagePage].card?.takeaway}</p>{imageLayout==='model' && <p className="text-xs text-muted-foreground">纯画面不包含这些文字。检查清单、操作步骤建议选择“中文配图”，将要点排版到图片上。</p>}</div>}
        <div ref={imageEditorRef} className="generation-description-field">
          {kind === "image" && imageCount > 1 ? <div className="generation-image-series">{Array.from({ length: imageCount }, (_, index) => <div key={index} hidden={index !== activeImagePage}><label htmlFor={`${studioId}-image-prompt-${index}`}>第 {index + 1} 张 · {imagePrompts[index]?.title ?? `插图 ${index + 1}`}</label>{imageLayout === "card" ? <ImageCardEditor label={`第 ${index + 1} 张`} value={imagePrompts[index]?.card ?? {heading:"",takeaway:"",points:[""]}} disabled={readOnlyTask || descriptionBusy || promptGenerating} onChange={card => { editedImagePages.current.add(index); setImagePrompts(previous => Array.from({length:imageCount},(_,page)=>({...previous[page],title:previous[page]?.title ?? `第 ${page+1} 张`,prompt:previous[page]?.prompt || "中文内容卡片",card:page === index ? card : previous[page]?.card}))); }}/>  : <Textarea id={`${studioId}-image-prompt-${index}`} aria-label={`第 ${index + 1} 张图片描述`} value={imagePrompts[index]?.prompt ?? ""} disabled={readOnlyTask || descriptionBusy || promptGenerating} placeholder="自动生成整组描述，或填写这张图片要解释的具体内容…" onChange={event => { editedImagePages.current.add(index); setImagePrompts(previous => Array.from({ length: imageCount }, (_, page) => ({ ...previous[page], title: previous[page]?.title ?? `第 ${page + 1} 张`, prompt: page === index ? event.target.value : previous[page]?.prompt ?? "" }))); }}/> }</div>)}</div> : imageLayout === "card" && kind === "image" ? <ImageCardEditor value={imageCard ?? {heading:"",takeaway:"",points:[""]}} disabled={readOnlyTask || descriptionBusy || promptGenerating} onChange={setImageCard}/> : <><label className="text-xs text-muted-foreground" htmlFor={`${studioId}-prompt`}>
            Prompt
          </label>
          <Textarea
            id={`${studioId}-prompt`}
            value={prompt}
            disabled={readOnlyTask || descriptionBusy || promptGenerating || scriptLoading}
            onChange={(e) => { if(kind==='video')editVisualPrompt(e.target.value);else{promptEdited.current = true; setPrompt(e.target.value);} }}
            placeholder={kind === "image" ? "描述要生成的图片…" : "描述主体、场景、动作和镜头，例如：一盏台灯在暗处亮起，镜头缓缓推近，展示光线与材质。需要对白或声音时请明确写出…"}
            className="gravity-editor-copy generation-document-copy"
          />
          </>}
          {kind === "image" && imageLayout === "card" && <details open className="generation-prompt-details mt-4 space-y-2"><summary>编辑画面描述</summary>
            <label className="text-xs font-medium" htmlFor={`${studioId}-visual-concept`}>画面构思 · 实际绘制的插画</label><span className="ml-2 text-xs text-muted-foreground">必填</span>
            <p className="text-xs text-muted-foreground">标题与观点用于排版；下方描述决定画什么。检查主体和业务关系是否对应正文。</p>
            {imageCount === 1 ? <Textarea id={`${studioId}-visual-concept`} value={prompt} disabled={readOnlyTask || descriptionBusy || promptGenerating} onChange={e => { promptEdited.current = true; setPrompt(e.target.value); }} placeholder="描述正文中的具体对象与动作，例如用户端与管理后台如何增加开发范围…" /> : imagePrompts.map((page,index) => <Textarea key={index} hidden={index !== activeImagePage} aria-label={`第 ${index+1} 张画面构思`} value={page.prompt} disabled={readOnlyTask || descriptionBusy || promptGenerating} onChange={e => { editedImagePages.current.add(index); setImagePrompts(previous => previous.map((item,i) => i===index ? {...item,prompt:e.target.value} : item)); }} />)}
          </details>}
          {kind === "video" && (
            <p className="text-xs text-muted-foreground">
              生成时会要求屏幕、终端和文档保持失焦不可读，以减少乱码和镜像文字。准确的代码或界面请用真实录屏，字幕和标题在剪辑时添加。
            </p>
          )}
        </div>

        {failedOptimizations.length > 0 && <Button type="button" variant="outline" disabled={promptGenerating || generating || readOnlyTask} onClick={() => void optimizeExistingPages(true)}>仅重试未优化的 {failedOptimizations.length} 张</Button>}
        {remoteJob && <div className="space-y-2" aria-label="后台生成状态"><p role="status" className="text-sm">{remoteJob.state==='paused'?'后续生成已暂停，可修改图片描述':mediaJobBusy(remoteJob)?'后台生成中，可切换页面':remoteJob.state==='cancelled'?'本批已结束':remoteJob.state==='succeeded'?'本批生成完成':remoteJob.state==='interrupted'?'上次执行中断，已核对本地素材；重试未确认结果可能再次计费':'本批有未完成项'} · {remoteJob.pages.filter(p=>p.state==='succeeded').length}/{remoteJob.pages.length} 项已保存</p>
          {remoteJob && <MediaProgress job={remoteJob}/>}
          {remoteJob.state==='paused' && remoteJob.pages.some(page=>page.state==='running') && <p className="text-xs text-muted-foreground">当前图片已提交模型，返回后会保存；后续图片不会启动。现在可以编辑描述，待当前图片结束后继续。</p>}
          {remoteJob.message && <p className="text-xs text-muted-foreground">{remoteJob.message}</p>}
          {mediaJobBusy(remoteJob) && remoteJob.state!=='paused' ? <Button variant="outline" onClick={()=>void window.gravity.mediaJobs.pause(remoteJob.id).then(refreshMediaJobs).catch(e=>setGenError(String(e)))}>暂停后续生成</Button> : null}
          {!['succeeded','cancelled'].includes(remoteJob.state) && <Button variant="ghost" onClick={()=>void window.gravity.mediaJobs.cancel(remoteJob.id).then(refreshMediaJobs).catch(e=>setGenError(String(e)))}>结束此批，保留已完成项</Button>}
        </div>}
        {kind==='image' && remoteJob?.pages.some(page=>page.excluded) && <p className="text-xs text-muted-foreground">本批有 {remoteJob.pages.filter(page=>page.excluded).length} 张未选，不会随继续操作生成；需要时可在“重新生成部分图片”中选中。</p>}
        {kind==='image' && remoteJob && <div className="space-y-1"><Button variant="outline" disabled={readOnlyTask || generating || promptGenerating || !remoteJob.pages.some(page=>page.index===activeImagePage) || !readyCurrentImage} onClick={()=>void handleGenerate(activeImagePage)}>按当前描述只重做第 {activeImagePage+1} 张</Button><p className="text-xs text-muted-foreground">只生成这一张，其他已完成图片沿用；预计占用 1 张应用额度，模型绘图可能请求 1–2 次，另含质量检查。修改模型后也可使用此操作。</p></div>}
        {onUseMedia && !generating && (imageResults.some(item=>!item.placeholder)||result&&!result.placeholder) && <Button variant="outline" onClick={()=>onUseMedia(kind==='image'&&imageResults.length?imageResults.filter(item=>!item.placeholder).sort((a,b)=>a.pageIndex-b.pageIndex).map(item=>item.filePath):result?[result.filePath]:[],kind)}>{kind==='image'?`使用已完成的 ${imageResults.length||1} 张图准备发布`:'使用这段视频准备发布'}</Button>}
        <MediaJobHistory jobs={taskJobs} disabled={generating || promptGenerating || readOnlyTask} onUseMedia={onUseMedia} onRestore={kind==='image' ? job=>{
          try{const backup=readImagePromptDraft(draftKey);if(backup){localStorage.setItem(draftKey+':before-restore',JSON.stringify(backup));setRestoreBackup(backup);}}catch{setGenError('无法备份当前描述，本次未恢复，请先复制当前内容。');return;}
          setImageReference(undefined);
          const pages=[...job.pages].sort((a,b)=>a.index-b.index).map(page=>({title:`第 ${page.index+1} 张`,prompt:String(page.input.prompt??''),card:page.input.card as ImageCardCopy|undefined}));
          setImageCount(pages.length);setImagePrompts(pages);setPrompt(pages[0]?.prompt??'');setImageCard(pages[0]?.card);setImageLayout(pages[0]?.card?'card':'model');
          const savedQuality=job.pages[0]?.input.quality;
          const savedModel=job.pages[0]?.input.modelId;if(IMAGE_MODELS.some(model=>model.id===savedModel))setModelId(savedModel as ImageModelId);if(savedQuality==='quick'||savedQuality==='standard')setImageQuality(savedQuality);
          setStyle(typeof job.pages[0]?.input.style==='string'?job.pages[0].input.style:'');
          promptEdited.current=true;editedImagePages.current=new Set(pages.map((_,index)=>index));setFailedOptimizations([]);
          setGenNotice('已恢复这批描述并自动保存。历史参考图需重新选择；修改后可单张重做，原成果仍保留。');
        }:undefined}/>
        {restoreBackup && <Button variant="ghost" disabled={generating || promptGenerating || readOnlyTask} onClick={()=>{
          setPrompt(restoreBackup.prompt);setImageCount(restoreBackup.imageCount);setImagePrompts(restoreBackup.imagePrompts);setImageCard(restoreBackup.imageCard);setImageLayout(restoreBackup.imageLayout);
          if(IMAGE_MODELS.some(model=>model.id===restoreBackup.modelId))setModelId(restoreBackup.modelId as ImageModelId);setStyle(restoreBackup.style??'');if(restoreBackup.quality)setImageQuality(restoreBackup.quality);
          promptEdited.current=restoreBackup.promptEdited;editedImagePages.current=new Set(restoreBackup.editedPages);setFailedOptimizations(restoreBackup.failedOptimizations);
          try{localStorage.removeItem(draftKey+':before-restore');}catch{}setRestoreBackup(null);setGenNotice('已撤销描述恢复，回到恢复前的编辑内容。');
        }}>撤销上次描述恢复</Button>}
        {remotePrompt && <details className="rounded-lg border border-border p-3" open={backgroundOptimizing || ['partial','interrupted'].includes(remotePrompt.state)}><summary className="cursor-pointer text-sm">描述优化 · {backgroundOptimizing?'后台处理中，可离开页面':remotePrompt.state==='succeeded'?'已完成，结果已保留':remotePrompt.state==='cancelled'?'已结束':'部分未完成'} · {remotePrompt.pages.filter(p=>p.state==='succeeded').length}/{remotePrompt.pages.length}</summary><div className="mt-2 space-y-2">
          <p className="text-xs text-muted-foreground">仅自动更新仍与提交时一致的描述；后来编辑的内容会保留，可逐项采用优化结果。</p>
          {remotePrompt.pages.map(page=><details key={page.index}><summary className="cursor-pointer text-xs">{promptResultLabel(kind,remotePrompt.mode,page.index,remotePrompt.count)} · {page.state==='succeeded'?'完成':page.state==='failed'?'失败':page.state==='running'?'优化中':'等待'}</summary><p className="whitespace-pre-wrap text-xs">{page.output?.error??page.output?.prompt}</p>{page.output?.prompts?.map((item,index)=><details key={index}><summary>已保存第 {index+1} 张：{item.title}</summary><p className="whitespace-pre-wrap text-xs">{item.prompt}</p></details>)}{page.state==='succeeded'&&<Button size="sm" variant="outline" disabled={readOnlyTask||generating||backgroundOptimizing||(remotePrompt.mode==='pages'&&page.index>=imageCount)} onClick={()=>applyPromptPage(page,true)}>采用{kind==='video'?'视频描述':remotePrompt.mode==='pages'?`第 ${page.index+1} 张`:'整组'}优化描述</Button>}</details>)}
          {['partial','interrupted'].includes(remotePrompt.state)&&<Button variant="outline" disabled={readOnlyTask||generating} onClick={()=>void window.gravity.promptJobs.resume(remotePrompt.id).then(refreshPromptJobs).catch(e=>setGenError(String(e)))}>仅重试未完成的优化</Button>}
          {backgroundOptimizing&&<Button variant="ghost" onClick={()=>void window.gravity.promptJobs.cancel(remotePrompt.id).then(refreshPromptJobs).catch(e=>setGenError(String(e)))}>停止后续优化，保留结果</Button>}
        </div></details>}
        {promptQueueError && <p role="alert">{promptQueueError}</p>}
        {queueError && <p role="alert" className="text-sm text-destructive">{queueError}</p>}
        {genError && <div className="space-y-2" role="alert"><p className="text-sm font-medium">{failure?.title}</p><p className="text-sm text-muted-foreground">{failure?.advice}</p><details><summary className="text-xs cursor-pointer">查看原始错误</summary><p className="text-xs text-destructive break-words">{genError}</p></details>{failure?.action && <Button variant="outline" disabled={generating || promptGenerating || readOnlyTask} onClick={()=>{
          if(failure.kind==='quota'){void refreshQuota();return;}
          if(failure.kind==='quality'){if(failedPage)setPickedImagePage(String(failedPage.index));if(modelSettings.current){modelSettings.current.open=true;modelSettings.current.scrollIntoView?.({block:'center'});}return;}
          void handleGenerate();
        }}>{failure.action}</Button>}</div>}
        {draftSaveStatus && <p role="status" className="text-sm text-muted-foreground">{draftSaveStatus}</p>}
        {genNotice && <p role="status" className="text-sm text-muted-foreground">{genNotice}</p>}
            </div>
            <GenerationEstimate taskId={selectedTaskId || "standalone"} kind={kind} count={pendingCount} sample={canSample} quota={quota}/>
            {kind === 'image' && !imagePurpose && <p id={`${studioId}-input-issues`} role="status" className="px-5 py-2 text-sm">请先选择这张图片用于封面还是插图。</p>}
            {kind === 'image' && imagePurpose && visibleInputIssues.length > 0 && <div id={`${studioId}-input-issues`} role="status" className="generation-input-issues space-y-3 px-5 py-3 text-sm">
              <p>{sampleDraftNeedsCompletion ? '补齐以下页面后，可保留试样并继续剩余图片：' : imageCount > 1 ? '整组生成还需补齐以下内容；当前页完整时可先做试样：' : '生成前请补齐以下内容：'}</p>
              {visibleInputIssues.map(issue=><div key={issue.index} className="generation-input-issue"><span>第 {issue.index+1} 张：{issue.message}</span><Button variant="outline" className="min-h-10 shrink-0" disabled={readOnlyTask || generating || promptGenerating} onClick={()=>{setPickedImagePage(String(issue.index));setInputFocusRequest(issue.index);setPromptFeedback({state:"info",message:`已定位第 ${issue.index+1} 张，请填写高亮字段；也可点击上方自动生成本页描述。`});}}>去填写第 {issue.index+1} 张<ArrowRight aria-hidden="true"/></Button></div>)}
            </div>}
            {canSample && <div className="generation-sample-actions space-y-1"><Button variant="outline" aria-describedby={visibleInputIssues.length ? `${studioId}-input-issues` : undefined} disabled={readOnlyTask || generating || promptGenerating || scanning || scriptLoading || !readyCurrentImage} onClick={()=>void handleGenerate(undefined,true)}>先生成第 {activeImagePage+1} 张试样</Button><p className="text-xs text-muted-foreground">只需填写当前页即可试样；其余页可稍后补齐。满意后继续剩余图片，试样会保留为正式图片。</p></div>}
            {sampleSucceeded && <p className="text-xs text-muted-foreground">{sampleDraftNeedsCompletion ? '继续时只补齐原来未填写完整的页面，沿用试样提交时的模型与画风；已完成试样不重复生成。' : '继续会使用试样提交时保存的整组设置；后来编辑的描述不会覆盖本批。需要调整时可结束此批或单张重做。'}</p>}
            <footer className="gravity-editor-actions generation-submit-footer">
              {genError && <p className="generation-submit-error" role="alert">{genError.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')}</p>}
              {generating && <p role="status" className="text-sm">正在核对或生成，请稍候；后台进度会自动更新。</p>}
              <span role="status">{visibleText.length.toLocaleString("zh-CN")} 字 · {generating ? "正在生成" : "生成前可继续编辑"}</span>        <div className="generation-action generation-batch-actions">
          <Button
            type="button"
            onClick={() => void handleGenerate()}
            aria-describedby={visibleInputIssues.length || kind === 'image' && !imagePurpose ? `${studioId}-input-issues` : undefined}
            disabled={readOnlyTask || generating || promptGenerating || scanning || scriptLoading || (!resumableJob && !readyToGenerate) || (sampleDraftNeedsCompletion && sampleDraftIssues.length > 0)}
          >
            {generating ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Sparkles aria-hidden="true" className="size-4" />}
            <span className="ml-1">{generating ? kind === "image" && imageCount > 1 ? `正在生成 ${imageProgress}/${imageCount} 张` : "生成中…" : continueEdited ? "按修改后的描述继续未完成项" : sampleSucceeded ? `试样满意，继续剩余 ${pendingCount} 张` : waitingSample ? "重试试样" : remoteJob && !["succeeded","cancelled"].includes(remoteJob.state) ? "按本批原描述继续未完成项" : kind === "image" && imageCount > 1 ? imageBatchKey.current === currentImageBatchKey() && imageResults.length > 0 && imageResults.length < imageCount ? `继续生成剩余 ${imageCount-imageResults.length} 张图片` : `生成 ${imageCount} 张图片` : buttonLabel}</span>
          </Button>
          {kind==='image' && remoteJob && imageCount>1 && <Button type="button" variant="outline" disabled={readOnlyTask || generating || promptGenerating || scanning} aria-expanded={partialImagePicker} aria-controls={`${studioId}-partial-images`} onClick={()=>{setPartialImagePages([]);setPartialImagePicker(value=>!value);}}>重新生成部分图片</Button>}
          {kind==='image' && remoteJob && <Button variant="outline" title={`使用当前描述和设置重做全部图片，旧图保留；预计占用 ${imageCount} 张应用额度`} disabled={readOnlyTask || generating || promptGenerating || scanning || !readyToGenerate} onClick={()=>void handleGenerate(undefined,false,true)}>按当前描述重做全部 {imageCount} 张图片</Button>}
        </div>
</footer>
          {kind==='image' && remoteJob && partialImagePicker && <fieldset id={`${studioId}-partial-images`} className="generation-partial-prompts generation-image-picker" disabled={readOnlyTask || generating || promptGenerating || scanning}>
            <legend>选择要重新生成的图片</legend>
            <p>使用所选图片的当前提示词、质量和画风生成；未选图片沿用，旧图保留在素材库与制作历史。</p>
            <div className="generation-partial-actions"><Button type="button" variant="ghost" size="sm" onClick={()=>setPartialImagePages(remoteJob.pages.filter(page=>page.index<imageCount).map(page=>page.index))}>全选图片</Button><Button type="button" variant="ghost" size="sm" onClick={()=>setPartialImagePages([])}>清空图片选择</Button><span aria-live="polite">已选 {partialImagePages.length} 张 · 预计占用 {partialImagePages.length} 张应用额度</span></div>
            <div className="generation-partial-options">{remoteJob.pages.filter(page=>page.index<imageCount).map(page=><label key={page.index} data-selected={partialImagePages.includes(page.index)}><input type="checkbox" aria-label={`重新生成第 ${page.index+1} 张图片`} checked={partialImagePages.includes(page.index)} onChange={event=>setPartialImagePages(previous=>event.target.checked?[...previous,page.index]:previous.filter(i=>i!==page.index))}/><span><strong>第 {page.index+1} 张 · {page.excluded?'本批未选':page.state==='succeeded'?'已生成':'未完成'}</strong><small>{imagePrompts[page.index]?.card?.heading || imagePrompts[page.index]?.title || '待填写描述'}</small></span></label>)}</div>
            <div className="generation-partial-actions"><Button type="button" size="sm" disabled={!partialImagePages.length || partialImagePages.some(index=>!!imageInputIssue(imagePageInput(index)))} onClick={()=>void handleGenerate(undefined,false,false,partialImagePages)}>重新生成所选 {partialImagePages.length} 张图片</Button><Button type="button" variant="ghost" size="sm" onClick={()=>setPartialImagePicker(false)}>取消图片重做</Button></div>
            {partialImagePages.some(index=>!!imageInputIssue(imagePageInput(index))) && <p role="status">请先补齐所选图片的描述和图文内容。</p>}
          </fieldset>}

          </CardContent>
        </Card>
        <aside data-scroll-memory="image-preview" className="gravity-editor-preview-column generation-document-side">
          <Card className={`gravity-live-preview generation-document-preview ${result ? "has-result" : "is-empty"}`}><CardContent>        <section className="generation-preview" aria-label="生成结果"><div className="generation-preview-heading"><h3>生成结果</h3><span>{generating ? "生成中" : result || imageResults.length ? "已有结果" : genError ? "生成未完成" : "等待生成"}</span></div>
        {kind === "image" && imageResults.length > 0 ? <div className="space-y-4"><p role="status">已完成 {imageResults.length}/{imageCount} 张，已加入素材库</p>{!imageResults.some(item=>item.pageIndex===activeImagePage) && <p className="generation-selected-empty">第 {activeImagePage+1} 张尚未生成。可先编辑这一张，已有图片保留在上方列表。</p>}{imageResults.map((item) => <div key={item.filePath} hidden={item.pageIndex !== activeImagePage}><p className="text-xs text-muted-foreground">第 {item.pageIndex + 1} 张 · {imagePrompts[item.pageIndex]?.title}</p>{item.placeholder ? <p>占位产物，暂时没有真实图片</p> : <GeneratedImagePreview filePath={item.filePath} title={imagePrompts[item.pageIndex]?.title ?? `第 ${item.pageIndex + 1} 张`}/>} {item.notice && <p role="status" className="text-sm text-muted-foreground">{item.notice}</p>}</div>)}</div> : result ? (
          <div className="space-y-3">
            <div role="status" className="text-sm font-medium text-foreground">
              {result.placeholder ? "生成完成(Mock 占位产物)" : "生成成功"}
            </div>
            {result.notice && <p role="status" className="text-sm text-muted-foreground">{result.notice}</p>}
            {result.placeholder ? (
              // Mock 产物是 1×1 的占位图,摆上去就是一个看不见的点 —— 如实说明比摆个空预览好
              <div className="rounded border border-dashed border-border p-3 text-xs text-muted-foreground">
                当前还没有接真实{kind === "image" ? "图片" : "视频"}模型,生成的是占位产物,所以看不到内容。
                这条链路本身是通的(文件已落盘、素材与内容记录都已写入)。
              </div>
            ) : kind === "image" ? (
              <GeneratedImagePreview key={result.filePath} filePath={result.filePath} title={selectedTask?.topic ?? "生成图片"} />
            ) : (
              // 视频**不内嵌播放**:Electron 的 Chromium 不含 H.264 解码,平台给的就是 H.264 mp4,
              // 摆个播放器出来只会黑屏 + onError(见 OpenInPlayer 的说明)
              <OpenInPlayer filePath={result.filePath} />
            )}
            <details className="generation-file"><summary>查看文件位置</summary><p>{result.filePath}</p></details>
          </div>
        ) : <div className="generation-preview-empty"><Icon aria-hidden="true" size={32} /><strong>{generating ? "正在制作你的素材" : genError ? "本次生成未完成" : kind === "image" ? "图片将在这里呈现" : "视频片段准备好后可打开查看"}</strong><p>{generating ? "生成完成后会自动加入素材库。后台批次可切换页面，返回继续查看。" : genError ? "描述已保留，请查看失败原因并选择对应操作。" : "完善画面描述，选择生成设置后开始创作。"}</p></div>}
        </section>        {kind === "video" && generating && (
          <p role="status" className="text-sm text-muted-foreground" data-testid="studio-video-progress">
            {progress
              ? `${progress.status === "queued" ? "已提交,排队中" : "生成中"} — 已等 ${formatElapsed(progress.elapsedMs)}`
              : "正在提交…"}
          </p>
        )}

</CardContent></Card>
          <Card hidden={imageJourney && imageStep === 'preview'} data-scroll-memory="image-settings" className="gravity-writing-brief generation-document-settings"><CardContent>        <section className="generation-settings" aria-label="生成设置"><h3>生成设置</h3>

        {kind === "image" && (
          <>
            {!materialLabel && imagePurpose === "illustration" && <fieldset className="generation-image-mode" disabled={readOnlyTask || generating || promptGenerating}>
              <legend>图片数量</legend>
              <div className="flex gap-4"><label><input type="radio" name={`${studioId}-image-mode`} checked={imageCount === 1} onChange={() => changeImageCount(1)}/>单图</label><label><input type="radio" name={`${studioId}-image-mode`} checked={imageCount > 1} onChange={() => changeImageCount(3)}/>多图</label></div>
              {imageCount > 1 && <label htmlFor={`${studioId}-image-count`}>生成张数<select id={`${studioId}-image-count`} value={imageCount} onChange={event => changeImageCount(Number(event.target.value))}>{[2,3,4,5,6,7,8,9].map(count => <option key={count} value={count}>{count} 张</option>)}</select></label>}
              <p>多图保持统一画风，每张解释不同观点。建议先做 3 张；4 张及以上需要足够正文依据，生成后请逐张检查人物结构与重复场景。每张占用一张图片模型额度。</p>
            </fieldset>}
            <fieldset disabled={readOnlyTask || generating || promptGenerating} className="generation-image-mode"><legend>图片表现方式</legend><label><input type="radio" name={`${studioId}-image-layout`} checked={imageLayout === "card"} onChange={() => {
              setImageLayout("card"); rememberImageLayout("card");
              if (selectedTask) { const card = imageCard ?? fallbackImageCard(selectedTask, sourceVariant ? `${sourceVariant.title}\n${sourceVariant.body}` : undefined); setImageCard(card); if (imageCount > 1) setImagePrompts(Array.from({length:imageCount},(_,index)=>({title:`第 ${index+1} 张`,prompt:imagePrompts[index]?.prompt || "中文内容卡片",card:imagePrompts[index]?.card ?? fallbackImageCard(selectedTask,undefined,{index,count:imageCount})}))); }
              if (!prompt) setPrompt("中文内容卡片");
            }}/><span>中文配图 · 推荐，插画与清晰中文排版</span></label><label><input type="radio" name={`${studioId}-image-layout`} checked={imageLayout === "model"} onChange={()=>{setImageLayout("model"); rememberImageLayout("model");}}/><span>模型绘图 · 适合编辑插画与场景照片</span></label><p>需要清晰标题请选中文配图：插画与中文独立排版，保留已生成的标题和观点。没有实拍或截图也可以生成：系统会根据当前描述绘制概念插画或模拟界面，用无字图形表达结构。需要还原真实界面时再提供参考图；清晰文字由中文排版添加。</p></fieldset>
            {imageLayout === "model" && <ImageReferencePicker key={selectedTaskId} value={imageReference} onChange={setImageReference} disabled={readOnlyTask || generating || promptGenerating}/>}
            {imageLayout === "card" && imageReference && <p className="text-xs text-muted-foreground">中文配图根据标题、观点与依据生成插画；参考图可在纯模型绘图时使用。</p>}
            <p className="text-sm text-muted-foreground">第一次制作可先生成 1 张试样，核对画面和文字后再继续。</p>
            <details ref={modelSettings} className="generation-advanced"><summary>生图模式与画风 · {IMAGE_QUALITIES.find(m => m.id === imageQuality)?.label}{style && ` · ${style}`}</summary>
            <div className="space-y-1.5">
              <label className="text-xs text-muted-foreground" htmlFor={`${studioId}-model`}>
                生图模式
              </label>
              <select
                id={`${studioId}-model`}
                disabled={readOnlyTask || generating || promptGenerating}
                value={imageQuality}
                onChange={(e) => {
                  const mode = e.target.value as ImageQuality;
                  if (mode === 'standard') setStyle('');
                  setImageQuality(mode);
                }}
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {IMAGE_QUALITIES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                {IMAGE_QUALITIES.find((m) => m.id === imageQuality)?.note} 切换模式会保留已写好的描述。
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs text-muted-foreground" htmlFor={`${studioId}-style`}>
                画风
              </label>
              <select
                id={`${studioId}-style`}
                disabled={readOnlyTask || generating || promptGenerating}
                value={style}
                onChange={(e) => pickStyle(e.target.value)}
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value="">不使用</option>
                {IMAGE_STYLES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                指定画风会自动切换到“风格插画”。切回“通用写实”会清除画风。
              </p>
            </div>

            </details>
            {/* 今日额度:额度按订阅档位给,**拦在客户端**(图片走用户自己的 Key,
                服务端拦不了 —— docs/30 §5.4)。所以这里只陈述额度,不写「服务端会拦」。
                取不到时整行不渲染,不留半句。 */}
            {quota && (
              <p className="text-xs text-muted-foreground" data-testid="studio-image-quota">
                {quotaText(quota, "张")}
              </p>
            )}
          </>
        )}

        {kind === "video" && (
          <>
            {selectedTaskId && <fieldset disabled={readOnlyTask||generating||promptGenerating}><legend>视频与图片参考</legend>
              <p>选用 H3 或 Wan，可同时参考一段 2–15 秒的 MP4（最多 20 MB）和一张图片。</p>
              <Button type="button" variant="outline" onClick={async()=>{const taskId=selectedTaskId;try{const id=await window.gravity.creative.import(taskId,'video','');if(id && activeTaskId.current===taskId)setReferenceVideoId(id);}catch(e){setGenError(e instanceof Error?e.message:'导入失败');}}}>{referenceVideoId?'更换参考视频':'导入参考视频'}</Button>
              {referenceVideoId && <Button type="button" variant="ghost" onClick={()=>setReferenceVideoId(undefined)}>移除参考视频</Button>}
              <ImageReferencePicker key={selectedTaskId} value={imageReference} onChange={setImageReference} disabled={readOnlyTask||generating||promptGenerating}/>
            </fieldset>}
            <div className="space-y-1.5"><label className="text-xs text-muted-foreground" htmlFor={`${studioId}-video-service`}>视频模型</label><select id={`${studioId}-video-service`} value={videoService} disabled={readOnlyTask||generating||promptGenerating} onChange={e=>setVideoService(e.target.value)} className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"><option value="lite">快速预览 · H3 Lite · 480P</option><option value="minimax">MiniMax H3</option><option value="wan">Wan 3.0</option></select></div>
            <div className="space-y-1.5">
              <label className="text-xs text-muted-foreground" htmlFor={`${studioId}-video-model`}>
                生成质量
              </label>
              <select
                id={`${studioId}-video-model`}
                disabled={videoService==='lite' || readOnlyTask || generating || promptGenerating}
                value={videoService==='lite'?'preview':videoQuality}
                onChange={(e) => setVideoQuality(e.target.value as VideoQuality)}
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {videoService==='lite' && <option value="preview">快速预览 · 480P</option>}
                {VIDEO_QUALITIES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">{videoService==='wan'?`${videoResolution} · Wan 3.0 原生音画，通过已配置的视频服务生成。`:videoResolution+(videoService==='lite'?' · H3 Lite':' · MiniMax H3')}</p>
              {videoModelId === 'MiniMax-H3' && <p className="text-xs text-muted-foreground">{selectedTask?.channel === 'douyin' ? '已自动适配 9:16 竖屏。' : ''}此方案需要额外的视频按量额度，普通视频资源包不覆盖。</p>}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs text-muted-foreground" htmlFor={`${studioId}-video-duration`}>
                时长
              </label>
              <select
                id={`${studioId}-video-duration`}
                disabled={readOnlyTask || generating || promptGenerating}
                value={String(videoDuration)}
                onChange={(e) => setVideoDuration(Number(e.target.value))}
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {durationOptions.map((d) => (
                  <option key={d} value={d}>
                    {d} 秒
                  </option>
                ))}
              </select>
            </div>

            <p className="text-xs text-muted-foreground">输出分辨率：{videoResolution} · 时长选项已自动适配。</p>

            {/* 今日额度:同图片 —— 额度按订阅档位给,**拦在客户端**(视频也走用户自己的 Key,
                服务端拦不了,见 docs/30 §5.5)。取不到时整行不渲染。 */}
            {quota && (
              <p className="text-xs text-muted-foreground" data-testid="studio-video-quota">
                {quotaText(quota, "条")}
              </p>
            )}
          </>
        )}

        </section></CardContent></Card>
        </aside>
      </div>
      </div>
      </div>
    </section>
  );
}
