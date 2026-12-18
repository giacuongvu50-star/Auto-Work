import TaskProduction from './TaskProduction';
import { taskBrief } from "@/lib/taskCanvas";
import DraftMaterialPrompt, { type DraftMaterialReply } from '../content/workspace/drafts/DraftMaterialPrompt';
import ManualVideoBoundary from '@/components/content/video/studio/ManualVideoBoundary';
import CreativeUnderstandingNotice from '@/components/content/workspace/conversation/CreativeUnderstandingNotice';
import type { ContentGenerationResult } from '@gravity/core';
import TaskReferences, { type TaskReferencesHandle } from "@/components/content/video/reference/TaskReferences";
import AssistedCreativePanel from "@/components/content/workspace/conversation/AssistedCreativePanel";
import CopyOptimizeForm from "./CopyOptimizeForm";
import CopyGenerationGuide from "./CopyGenerationGuide";
import CopyHistory from "./CopyHistory";
import TaskProgress from "./TaskProgress";
import ContentCampaignPanel from './ContentCampaignPanel';
import "./task-editor.css";
import { useWorkshopMemory } from "@/components/content/workspace/tasks/useWorkshopMemory";
import MediaFormatChoice, { type MediaFormat } from "@/components/content/generation/MediaFormatChoice";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ComplianceIssue, ContentVariant, GeneratedContent, PlanTask, Profile, PublishLinkStatus, PublishRecord } from "@gravity/core";
import { assessVariantCompliance, complianceFindingVerdict, formatZhihuBody, channelLabel, CHANNEL_PUBLISH_URLS, complianceGuidanceSignature, FORMAT_LABELS, locateComplianceForVariant, TASK_STATUS_LABELS } from "@gravity/core";
import { hasCapability } from "@gravity/core/platforms/registry";
import { Check, ClipboardCopy, Copy, ExternalLink, ImageIcon, Loader2, RefreshCw, Sparkles, Workflow, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ExtensionPublishPanel } from "@/components/publish/ExtensionPublishPanel";
import ConnectionWizard from "@/components/publish/ConnectionWizard";
import PublishReadinessChecklist from "@/components/publish/PublishReadinessChecklist";
import { useConnectionReadiness } from "@/components/publish/useConnectionReadiness";

import ZhihuArticle from "@/components/publish/ZhihuArticle";
import { focusArticleSlot, useArticleImages } from "@/components/publish/useArticleImages";
import { MaterialImageNavigation } from "@/components/content/images/MaterialImageNavigation";

import CopyEditor from "./CopyEditor";
import TaskActions from './TaskActions';
import ExplainerPanel from "@/components/content/video/studio/ExplainerPanel";
import StudioPanel from "@/components/content/video/studio/StudioPanel";
import { useTaskGuideStage } from "./useTaskGuideStage";

interface TaskDetailProps {
  task: PlanTask;
  onClose: () => void;
  onChanged: () => void;
  onTaskReplaced?: (taskId: string) => void;
  /** 发布完成后进入数据中心；由 App 带任务上下文打开(docs/50 Phase 2)。 */
  onOpenData?: (taskId: string, reviewRecordIds?: string[]) => void;
  /** 准备清单缺账号 / 服务端时，带用户去对应页面(docs/51 Phase A)。 */
  onOpenAccounts?: () => void;
  onOpenSettings?: () => void;
  /** 从单篇任务一键跳转创作画布（带入任务文案与默认画幅） */
  onOpenCanvas?: (task: PlanTask, seedBrief?: string) => void;
}

function HighlightedQuote({ quote, term }: { quote: string; term: string }) {
  const at = quote.indexOf(term);
  if (at < 0) return <>{quote}</>;
  return <>{quote.slice(0, at)}<mark className="rounded bg-red-200 px-0.5 text-red-950">{term}</mark>{quote.slice(at + term.length)}</>;
}

function ComplianceBox({ issues, variant, channel, script }: {
  issues: ComplianceIssue[];
  variant: ContentVariant;
  channel: PlanTask["channel"];
  script?: boolean;
}) {
  const hard = issues.filter((i) => i.kind === "banned_word" || i.kind === "risky_claim");
  const soft = issues.filter((i) => i.kind === "soft_ad_risk" || i.kind === "ai_label");
  const located = locateComplianceForVariant(variant, channel);
  const stored = variant.complianceGuidance?.signature === complianceGuidanceSignature(variant, channel)
    ? variant.complianceGuidance.findings
    : [];
  // 原文位置始终由当前规则重新计算，只复用与当前引文一致的 AI 解释。
  const guidance = located.findings.filter(finding => stored.some(item => item.id === finding.id && complianceFindingVerdict(item) === "risk")).map((finding) => {
    const advice = stored.find((item) => item.id === finding.id && item.term === finding.term
      && item.location === finding.location && item.quote === finding.quote);
    return advice ? { ...finding, aiExplanation: advice.aiExplanation, aiRewrite: advice.aiRewrite } : finding;
  });
  return (
    <div className="space-y-2">
      {hard.length > 0 && (
        <div className="rounded-md border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
          <div className="font-medium">{script ? "脚本内容检查 · 请修改以下表述" : "文案合规检测 · 请修改以下原文"}</div>
          <div className="mt-1 text-red-700/80">AI 已结合上下文识别以下风险主张；判断针对完整表达，不是禁止使用某个词。发布仍以平台审核为准。</div>
          <div className="mt-2 space-y-2">
            {guidance.length > 0 ? guidance.map((finding) => (
              <div key={finding.id} className="rounded border border-red-200 bg-white/80 p-2">
                <div className="font-medium">{finding.location} · 命中「{finding.term}」</div>
                <blockquote className="selectable mt-1 border-l-2 border-red-300 pl-2 text-foreground">
                  <HighlightedQuote quote={finding.quote} term={finding.term} />
                </blockquote>
                <div className="mt-1">{finding.aiExplanation ? `AI 说明：${finding.aiExplanation}` : `规则提示：${finding.detail}`}</div>
                <div className="mt-0.5">{finding.aiRewrite ? `建议改写：${finding.aiRewrite}` : `修改建议：${finding.suggestion}`}</div>
              </div>
            )) : hard.map((issue, index) => (
              <div key={index}>{issue.detail}；{issue.suggestion ?? "请检查原文中的相关表述"}</div>
            ))}
          </div>
        </div>
      )}
      {hard.length === 0 && !assessVariantCompliance(variant, channel).pending && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800">
          {script ? "脚本内容检查：当前未发现需阻断的表达风险。画面、音频和发布信息需在成片后核对。" : "文案上下文检查：当前未发现需阻断的表达风险；平台仍会独立审核。"}
        </div>
      )}
      {soft.map((i, idx) => (
        <div key={idx} className="rounded-md border border-border bg-muted/50 p-2.5 text-xs text-muted-foreground">
          <div>{i.detail}</div>
          {i.suggestion && <div className="mt-1">表达建议：{i.suggestion}</div>}
        </div>
      ))}
    </div>
  );
}

export default function TaskDetail({ task, onClose, onChanged, onTaskReplaced, onOpenData, onOpenAccounts, onOpenSettings, onOpenCanvas }: TaskDetailProps) {
  const [stage, setStage] = useWorkshopMemory(`task-stage:${task.id}`, "copy", ["copy", "media", "publish"]);
  const [wizardOpen, setWizardOpen] = useState(false);
  useEffect(() => { setWizardOpen(false); }, [stage]);
  useEffect(() => { try { localStorage.setItem("gravity:last-task", JSON.stringify({taskId:task.id,planId:task.planId})); } catch {} }, [task.id, task.planId]);
  const [creationFormat, setCreationFormat] = useState<MediaFormat | "">(task.format==='video_script'?'video_script':task.format==='note'?'note':'');
  useEffect(() => setCreationFormat(task.format==='video_script'?'video_script':task.format==='note'?'note':''), [task.id,task.format]);
  const chooseFormat = task.channel === "bilibili" || task.channel === "douyin";
  const [content, setContent] = useState<GeneratedContent | null>(null);
  const [contentLoading,setContentLoading]=useState(!!task.contentId),[contentError,setContentError]=useState(''),[contentReadAttempt,setContentReadAttempt]=useState(0);
  const openMaterialImage = useContext(MaterialImageNavigation);
  const draftRevision = useRef(0);
  const contentRef = useRef(content); contentRef.current = content;
  const [optimizeOpen, setOptimizeOpen] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [savedVariantId,rememberVariantId]=useWorkshopMemory(`task-variant:${task.id}`);
  const variantIdx = Math.max(0,content?.variants.findIndex(v=>v.id===savedVariantId)??0);
  const setVariantIdx=(index:number)=>rememberVariantId(contentRef.current?.variants[index]?.id??'');
  const guideStage = useTaskGuideStage(task.id, content?.variants[variantIdx]?.id);
  const [generating, setGenerating] = useState(task.status === "generating");
  const [repairingLegacyAnswer, setRepairingLegacyAnswer] = useState(false);
  const [legacyAnswerRepaired, setLegacyAnswerRepaired] = useState(false);
  const draftRequestTask = useRef<string | null>(null);
  const [draftRun, setDraftRun] = useState<{running:boolean;stage?:string}>();
  const [stoppingDraft, setStoppingDraft] = useState(false);
  useEffect(() => {
    setDraftRun(undefined);setStoppingDraft(false);
    if (!generating || !window.gravity.content.generationState) return;
    let disposed=false, pending=false;
    const refresh=async()=>{
      if(pending)return;pending=true;
      try {
        const state=await window.gravity.content.generationState(task.id);
        if(disposed || !state.running && draftRequestTask.current===task.id)return;
        setDraftRun(state);
        if(!state.running){
          setStoppingDraft(false);
          const latest=(await window.gravity.plan.get())?.tasks.find(item=>item.id===task.id);
          if(!disposed && latest && latest.status!=='generating'){setGenerating(false);onChanged();}
        }
      } catch(cause) {if(!disposed)setError(cause instanceof Error?cause.message:'生成状态读取失败，请重试');}
      finally{pending=false;}
    };
    void refresh();const timer=setInterval(()=>void refresh(),2000);
    return ()=>{disposed=true;clearInterval(timer);};
  }, [task.id, generating]);
  async function stopDraft() {
    if(stoppingDraft)return;const requestedTaskId=task.id;setStoppingDraft(true);setError('');
    try {
      const result=await window.gravity.content.stopGeneration(task.id);
      if(activeTaskId.current===requestedTaskId && !result.stopping){setGenerating(false);onChanged();}
    }catch(cause){if(activeTaskId.current===requestedTaskId){setError(cause instanceof Error?cause.message:'恢复失败，请重试');setStoppingDraft(false);}}
  }

  const [generationGuideOpen, setGenerationGuideOpen] = useState(false);
  const activeTaskId = useRef(task.id); activeTaskId.current = task.id;
  useEffect(() => { setGenerationGuideOpen(false); }, [task.id]);
  const [reviewingCompliance, setReviewingCompliance] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [editDestination, setEditDestination] = useState<'copy' | 'media' | null>(null);
  const copySection = useRef<HTMLDivElement>(null), mediaSection = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!editDestination) return;
    const section = editDestination === 'copy' ? copySection.current : mediaSection.current;
    section?.scrollIntoView?.({ block: 'start' });
    section?.focus({ preventScroll: true });
    setEditDestination(null);
  }, [editDestination]);
  useEffect(()=>{
    if(!editing)return;
    const guard=(event:Event)=>event.preventDefault();
    window.addEventListener('gravity:before-content-handoff',guard);
    return()=>window.removeEventListener('gravity:before-content-handoff',guard);
  },[editing]);
  const [restoringCopy,setRestoringCopy]=useState<Pick<ContentVariant,"title"|"body"|"hashtags"|"coverIdea"|"mediaPlan">>();
  const [studioOpen, setStudioOpen] = useState(stage === "media");
  const [imageStudioOpen, setImageStudioOpen] = useState(stage === "media");
  const [mediaHandoff,setMediaHandoff]=useState<{variantId:string;paths:string[];kind:"image"|"video";nonce:number}>();
  const [mediaBusy, setMediaBusy] = useState(false);
  const guidedMedia = ["xiaohongshu", "douyin"].includes(task.channel) && !["published", "skipped"].includes(task.status);
  const [directMedia, setDirectMedia] = useState(false);
  useEffect(() => setDirectMedia(false), [task.id]);
  const [assetsRevision, setAssetsRevision] = useState(0);


  const [savedMessage, setSavedMessage] = useState("");
  useEffect(() => { setEditing(false); setStudioOpen(stage === "media"); setImageStudioOpen(stage === "media"); setSavedMessage(""); }, [task.id, task.contentId]);
  const [copiedAll, setCopiedAll] = useState(false);
  const [profileKind,setProfileKind]=useState<Profile["kind"]>("personal");
  const [referenceIntent,setReferenceIntent]=useState({taskId:"",text:""});
  const onIntentChange=useCallback((text:string)=>setReferenceIntent({taskId:task.id,text}),[task.id]);
  const hasCreativeIntent=referenceIntent.taskId===task.id&&!!referenceIntent.text.trim();
  const [draftAccount, setDraftAccount] = useState<{id: string; name: string} | null>(null);
  const [filling, setFilling] = useState(false);
  const [draftHint, setDraftHint] = useState('');
  const [profileUrl, setProfileUrl] = useState<string | null>(null);
  const [records, setRecords] = useState<PublishRecord[]>([]);
  const [pubUrl, setPubUrl] = useState("");
  const [utmCopied, setUtmCopied] = useState(false);
  /** 评审 #154 真实 dogfooding(2026-08-24):用户从 Zhihu 删内容后,本地 link 还在。
   * 这里跑 publish:checkLinks 后,记下每条记录的状态(active / broken / unknown /
   * unverifiable),broken 的可以一键删除。
   * 2026-09-23:小红书恒回 unverifiable —— 桌面端探不出来,只能用户自己看。 */
  const [linkStatus, setLinkStatus] = useState<
    Record<string, PublishLinkStatus | "checking">
  >({});
  const [checkingLinks, setCheckingLinks] = useState(false);
  const [confirmingDeletedId, setConfirmingDeletedId] = useState<string | null>(null);
  const [deletionBusy, setDeletionBusy] = useState(false);
  /** 发布助手把用户送到这里做删除确认时,把对应那条记录闪一下,免得人找不到。 */
  const [flashRecordId, setFlashRecordId] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    const refresh = () => { void window.gravity.publish.listForTask(task.id).then(r => { if (!disposed) setRecords(r as PublishRecord[]); }).catch(() => {}); };
    const off = window.gravity.plan?.onEvent?.(refresh);
    window.addEventListener("focus", refresh);
    return () => { disposed = true; off?.(); window.removeEventListener("focus", refresh); };
  }, [task.id]);

  useEffect(() => {
    let disposed = false;
    const revision = ++draftRevision.current;
    setError("");
    setContentLoading(!!task.contentId);setContentError('');
    if (task.contentId) {
      void window.gravity.content.get(task.contentId).then((c) => { if (!disposed && revision === draftRevision.current) {if(!c)throw Error('已保存的草稿暂时没有返回，请重新读取。');setContent(c as GeneratedContent);} }).catch(err => { if (!disposed && revision === draftRevision.current) setContentError(err instanceof Error ? err.message : '草稿读取失败'); }).finally(()=>{if(!disposed&&revision===draftRevision.current)setContentLoading(false);});
    } else {
      setContent(null);
    }
    setGenerating(task.status === "generating");
    return () => { disposed = true; };
  }, [task.id, task.contentId, task.status,contentReadAttempt]);

  // Workbench edits may keep both the task id and content id unchanged.
  // Refresh the draft on the shared event, including its default (first) variant.
  useEffect(() => {
    if (!window.gravity.plan?.onEvent) return;
    let disposed = false;
    const refreshDraft = async () => {
      const currentRevision = ++draftRevision.current;
      if (editing) { setSavedMessage("工作台可能已更新草稿；取消当前编辑后会载入最新方案。"); return; }
      try {
        const bundle = await window.gravity.plan.get();
        const latest = bundle?.tasks.find(item => item.id === task.id);
        const updated = latest?.contentId ? await window.gravity.content.get(latest.contentId) as GeneratedContent | null : null;
        if (disposed || currentRevision !== draftRevision.current) return;
        if (JSON.stringify(contentRef.current) !== JSON.stringify(updated)) { setContent(updated); }
        setContentError('');setContentLoading(false);
        setGenerating(latest?.status === "generating");
      } catch (err) {
        if (!disposed && currentRevision === draftRevision.current) {setContentError(err instanceof Error ? err.message : "草稿刷新失败，请重试");setContentLoading(false);}
      }
    };
    const off = window.gravity.plan.onEvent(() => { void refreshDraft(); });
    if (!editing) void refreshDraft();
    return () => { disposed = true; off(); };
  }, [task.id, editing]);

  useEffect(() => {
    void window.gravity.workbench.state().then((s) => {
      const profile = (s as { profile: Profile | null }).profile;
      setProfileKind(profile?.kind??"personal");
      setProfileUrl(profile?.kind === "product" && profile.url ? profile.url : null);
    });
    void window.gravity.publish.listForTask(task.id).then((r) => setRecords(r as PublishRecord[]));
  }, [task.id]);

  // 插件定时核实完成后刷新发布记录；只刷新当前任务，避免后台检查把整页重置。
  useEffect(() => {
    const subscribe = window.gravity.publish?.subscribe;
    if (typeof subscribe !== "function") return;
    return subscribe(event => {
      if (event.type === "record-verification" && event.taskId === task.id) {
        void window.gravity.publish.listForTask(task.id).then(r => setRecords(r as PublishRecord[])).catch(() => {});
      }
    });
  }, [task.id]);
  const suspectedRecord = records.find(record => !record.deletedAt && record.deletionSuspectedAt);

  async function recheckCompliance() {
    if (!content || reviewingCompliance) return;
    setReviewingCompliance(true); setError("");
    try {
      const saved = await window.gravity.content.update(content.id, { variants: content.variants, expectedRevision: content.revision }) as { variants?: ContentVariant[]; revision?: string };
      if (saved?.variants) setContent({ ...content, variants: saved.variants, revision: saved.revision });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "上下文检查失败，请重试"); }
    finally { setReviewingCompliance(false); }
  }

  const referencesHandle=useRef<TaskReferencesHandle>(null);
  const [understood,setUnderstood]=useState<{taskId:string;intent:string;result:ContentGenerationResult}>();
  const materialScope = JSON.stringify([task.id,task.contentId,task.topic,creationFormat,referenceIntent.text]);
  const [pendingMaterial,setPendingMaterial] = useState<{scope:string;question:string;instruction?:string}>();
  const material = pendingMaterial?.scope === materialScope ? pendingMaterial : undefined;
  async function generate(instruction?: string, reply?: DraftMaterialReply) {
    if (generating) return;
    const requestedTaskId = task.id;
    draftRequestTask.current = requestedTaskId;
    const requestedIntent=referencesHandle.current?.getIntent()??"";
    setUnderstood(undefined);
    setGenerating(true);
    setError("");
    try {
      await referencesHandle.current?.saveIntent();
      if (activeTaskId.current !== requestedTaskId) return;
      const format = chooseFormat ? creationFormat || undefined : undefined;
      const res = reply ? await window.gravity.content.generate(task.id,format,instruction,reply) : await window.gravity.content.generate(task.id,format,instruction);
      if (activeTaskId.current !== requestedTaskId) return;
      if (res.materialQuestion) {
        setPendingMaterial({scope:materialScope,question:res.materialQuestion,instruction});
        setGenerationGuideOpen(false);
        return;
      }
      if (res.ok || res.nextAction) setPendingMaterial(undefined);
      setUnderstood({taskId:requestedTaskId,intent:requestedIntent,result:res});
      if (!res.ok) {
        if(!res.nextAction)setError(res.error ?? "生成失败");
      } else if (res.contentId) {
        const c = (await window.gravity.content.get(res.contentId)) as GeneratedContent | null;
        if (activeTaskId.current !== requestedTaskId) return;
        setContent(c);
        setGenerationGuideOpen(false);
      }
      onChanged();
    } catch (cause) {
      if (activeTaskId.current === requestedTaskId) setError(cause instanceof Error ? cause.message : "生成失败，请重试");
    } finally {
      if (draftRequestTask.current === requestedTaskId) draftRequestTask.current = null;
      if (activeTaskId.current === requestedTaskId) setGenerating(false);
    }
  }

  async function optimizeSelected(instruction: string) {
    if (!content || !variant || optimizing || !instruction.trim()) return;
    setOptimizing(true); setError("");
    try {
      const result = await window.gravity.content.optimizeVariant({ taskId: task.id, contentId: content.id, variantId: variant.id, instruction: instruction.trim() });
      if (!result.ok || !result.draft) throw new Error(result.error ?? "优化失败，请重试");
      setRestoringCopy(result.draft); setEditing(true); setOptimizeOpen(false);
      setSavedMessage("优化稿已填入编辑器，请检查后保存；只替换当前方案。");
    } catch (err) { setError(err instanceof Error ? err.message : "优化失败，请重试"); }
    finally { setOptimizing(false); }
  }

  async function rewriteCompliance() {
    if (!content || !variant || generating) return;
    setGenerating(true); setError("");
    try {
      const res = await window.gravity.content.rewriteCompliance({ taskId: task.id, contentId: content.id, variantId: variant.id });
      if (!res.ok) throw new Error(res.error ?? "按检查要求改写失败");
      const updated = await window.gravity.content.get(content.id) as GeneratedContent | null;
      if (!updated) throw new Error("无法读取新方案");
      setContent(updated);
      rememberVariantId(res.variantId);
      setSavedMessage("已生成修订方案，原方案保留；请核对新方案的检查结果。");
      onChanged();
    } catch (err) { setError(err instanceof Error ? err.message : "改写失败，请重试"); }
    finally { setGenerating(false); }
  }

  function onCopySaved(updated: GeneratedContent) {
    setRestoringCopy(undefined);
    setContent(updated);
    setEditing(false);
    setSavedMessage(updated.compliance?.pending ? "修改已保存，上下文检查尚未完成，可点击 AI 上下文复核重试" : updated.compliance?.passed
      ? "修改已保存，合规检查通过；审核通过后可使用新文案发布"
      : "修改已保存，仍有合规问题，请根据下方提示继续修改");
    onChanged();
  }

  async function setStatus(status: PlanTask["status"]) {
    await window.gravity.plan.updateTaskStatus(task.id, status);
    onChanged();
    // 审核通过就是把作品推进到发布阶段；不让用户在两个标签之间再找一次按钮。
    if (status === "ready") setStage("publish");
  }

  /**
   * 旧计划里的知乎 answer 任务没有目标问题，插件只能发文章。这里做一次定向修复：
   * 任务与内容一起改成 article，并删掉正文里的素材占位（用户已确认这次按纯文字长文发）。
   * 不能只改任务 format —— 发布面板读的是 content.format，内容不改的话照样会被拦。
   */
  async function repairLegacyAnswer() {
    if (repairingLegacyAnswer) return;
    setRepairingLegacyAnswer(true);
    setError("");
    try {
      const result = await window.gravity.plan.repairLegacyZhihuAnswer(task.id) as { contentId?: string | null };
      const contentId = result?.contentId ?? task.contentId;
      if (contentId) {
        const updated = await window.gravity.content.get(contentId) as GeneratedContent | null;
        if (updated) setContent(updated);
      }
      setLegacyAnswerRepaired(true);
      setSavedMessage("已改为知乎长文，并移除正文里的素材占位；请核对后审核通过。");
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "改为长文失败，请重试");
    } finally {
      setRepairingLegacyAnswer(false);
    }
  }

  /**
   * 复制全部(串联发布的一手):把当前方案的标题/正文/话题 + 封面建议 + UTM 链接
   * 一次性拼成可粘贴文本,放到剪贴板。
   * 用户下一步只需要「打开发布入口 → 粘贴 → 发出 → 回来记录链接」,
   * 不必在变体卡 / 发布助手之间来回切。
   *
   * 后处理(2026-08-24 真实 dogfooding):LLM system prompt 写了「不要 # * - >」,
   * 但 LLM 不一定每次都听话。复制前在客户端再剥一遍:
   *   - Markdown 粗体 **  → 空(包围删除)
   *   - 行首 # / ## / ### / >  → 空
   *   - 列表符号 - / 1. 2. / 1.2.3. → 空
   *   - 分隔线 --- → 单独空行
   *   - 代码块 ``` → 删
   *   - 链接 [text](url) → 只留 text
   *   - 缩进行开头 2+ 空格 → 删
   * 让用户复制粘贴到 Zhihu/小红书/B站后看起来是真人发的。 */
  function sanitizeBodyForCopy(text: string): string {
    return text
      // ```lang\n...\n``` 代码块 → 整体删
      .replace(/```[\s\S]*?```/g, "")
      // [text](url) → text
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      // ** 包围 → 只留内文
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      // * 包围斜体 → 只留内文
      .replace(/(?<![*])\*([^*]+)\*(?![*])/g, "$1")
      // 行首 # ## ### #### → 删
      .replace(/^\s*#{1,6}\s+/gm, "")
      // 行首 > blockquote → 删
      .replace(/^\s*>\s?/gm, "")
      // 行首 - * + (列表项) → 删
      .replace(/^\s*[-*+]\s+/gm, "")
      // 行首 1. 2. ... / 1) 2)... → 删
      .replace(/^\s*\d+[.)]\s+/gm, "")
      // --- *** ___ 单独成行的 → 替成空行
      .replace(/^\s*(?:---|\*\*\*|___)\s*$/gm, "")
      // 连续 2+ 空格开头的缩进 → 删
      .replace(/^[ \t]{2,}/gm, "")
      // 多个连续空行 → 单空行
      .replace(/\n{3,}/g, "\n\n")
      // 行首尾空格
      .replace(/[ \t]+$/gm, "")
      .trim();
  }

  async function copyAll() {
    const v = content?.variants[variantIdx];
    if (!v) return;
    const lines: string[] = [];
    if (v.title) lines.push(v.title);
    if (v.body) lines.push(task.channel === "zhihu" ? formatZhihuBody(v.body) : sanitizeBodyForCopy(v.body));
    if (v.hashtags.length > 0) lines.push(v.hashtags.join(" "));
    // 补充字段:封面 + 追踪链接 —— 经验上容易漏,统一塞进分隔块后
    const meta: string[] = [];
    if (v.coverIdea) meta.push(`📎 封面建议:${v.coverIdea}`);
    if (v.mediaPlan?.length) meta.push(`${v.mediaKind === "video" ? "视频分镜" : "多图画面"}:\n${v.mediaPlan.map((scene, i) => `${i + 1}. ${scene}`).join("\n")}`);
    if (utmLink) meta.push(`🔗 追踪链接:${utmLink}`);
    if (meta.length > 0) {
      lines.push("");
      lines.push("");
      lines.push(meta.join("\n"));
    }
    await navigator.clipboard.writeText(lines.join("\n\n"));
    setCopiedAll(true);
    setTimeout(() => setCopiedAll(false), 1800);
  }

  const rawVariant = content?.variants[variantIdx];
  const variant = rawVariant && task.channel === "zhihu" ? { ...rawVariant, body: formatZhihuBody(rawVariant.body) } : rawVariant;
  const articleKey = JSON.stringify([task.id, variant?.id, rawVariant?.body]);
  const [zhihuImages, setArticleImages] = useArticleImages(rawVariant);
  const currentImages = useRef(zhihuImages);
  currentImages.current = zhihuImages;
  const currentArticleKey = useRef(articleKey);
  currentArticleKey.current = articleKey;


  const generationIsVideo=chooseFormat?creationFormat==='video_script':task.format==='video_script';
  const contentFormat = content?.format ?? task.format;
  const isScript = variant?.mediaKind ? variant.mediaKind === "video" : contentFormat === "video_script";
  /**
   * 知乎回答必须挂在某个已有问题下，而发布载荷里没有目标问题；插件只有文章编辑器。
   * 这条路不能进插件发布 —— 否则会把回答悄悄发成一篇独立文章。
   */
  const zhihuAnswer = task.channel === "zhihu" && contentFormat === "answer" && !legacyAnswerRepaired;
  // 全局引导要求先做素材时，这里不能同时出现「审核通过」——两处各给一个下一步会让用户卡住。
  const needsMediaFirst = guideStage === "media";
  const mediaNotReady = task.status === "review" && needsMediaFirst;
  const goPrepareMedia = () => {
    setStage("media");
    if (variant) { if (isScript) setStudioOpen(true); else setImageStudioOpen(true); }
  };
  const goReview = () => {
    setStage("copy");
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-review-approval]")?.scrollIntoView({ block: "center", behavior: "smooth" }));
  };
  const canExtensionPublish = hasCapability(task.channel, "extensionPublish") && !(task.channel === "bilibili" && !isScript) && !zhihuAnswer;
  /** 这个作品有没有“插件发布”这条路；没有时只保留手动发布，不摆浏览器准备清单。 */
  const canPluginPublish = canExtensionPublish || (task.channel === "bilibili" && !isScript);
  /**
   * 发布前准备清单(docs/51 Phase A)。只有拿到真实连接状态时才据此收口发布面板；
   * 连接状态读不到时保持原有面板，不能因为一次探测失败让用户以为发布能力消失了。
   */
  const connection = useConnectionReadiness({
    mode: "publish",
    channel: task.channel,
    taskId: task.id,
    variantId: variant?.id,
    // 已发布的任务不显示清单，但发布面板里的「检查浏览器连接」仍要用到 readiness。
    enabled: task.status === "ready" || task.status === "published",
  });
  async function openPublishPage(url: string) {
    const candidates = connection.accounts.filter(item => item.channel === task.channel);
    const account = candidates.find(item => item.id === connection.readiness.account.accountId)
      ?? candidates.find(item => item.isDefault) ?? (candidates.length === 1 ? candidates[0] : undefined);
    const accountId = account?.id;
    const profileId = task.profileId ?? account?.profileId;
    if (!profileId) { setError('请先选择发布档案'); return; }
    try { await window.gravity.browserWorkspace.command(profileId, { kind: 'open', url, accountId }); }
    catch (error) { setError(error instanceof Error ? error.message : '无法打开内置浏览器'); }
  }
  const localNote = task.channel === 'xiaohongshu' && task.status === 'ready' && variant?.mediaKind === 'images'
    && connection.status?.apiMode === false && !!window.gravity.browserWorkspace?.xhsDraft;
  useEffect(() => { setDraftAccount(null); setDraftHint(''); }, [task.id, variant?.id]);
  async function prepareNote() {
    if (!task.profileId || !variant || filling) return;
    setFilling(true);
    setDraftHint('');
    try {
      const result = await window.gravity.browserWorkspace.xhsDraft(task.profileId, task.id, variant.id, draftAccount?.id);
      setDraftAccount(result.count ? null : result);
      if (result.count) setDraftHint('已填入 ' + result.count + ' 张配图和文案，未发布。');
    } catch (e) {
      setDraftAccount(null);
      setDraftHint(e instanceof Error ? e.message : '请检查小红书登录状态');
    } finally { setFilling(false); }
  }
  const gatePublish = task.status === "ready" && connection.readiness.known;
  const currentCompliance = variant ? assessVariantCompliance(variant, task.channel) : null;
  const utmLink = profileUrl
    ? `${profileUrl}${profileUrl.includes("?") ? "&" : "?"}utm_source=${task.channel}&utm_medium=gravity&utm_campaign=${task.date}`
    : null;

  async function copyUtm() {
    if (!utmLink) return;
    await navigator.clipboard.writeText(utmLink);
    setUtmCopied(true);
    setTimeout(() => setUtmCopied(false), 1500);
  }

  async function recordPublish() {
    const url = pubUrl.trim();
    if (!url) return;
    const r = (await window.gravity.publish.record({
      taskId: task.id,
      url,
      utmCampaign: task.date,
      // 记下这条记录对应哪一版文案 —— 日后核对链接要拿它的标题去比对
      ...(variant ? { variantId: variant.id } : {}),
    })) as PublishRecord[];
    setRecords(r);
    setPubUrl("");
    onChanged();
  }

  /** 评审 #154:对所有发布记录 HEAD 检查,标记 active / broken / unknown。
   * broken 的会在 UI 显示「删除」按钮,让用户一键清理失效 link。 */
  async function checkLinks() {
    if (records.length === 0) return;
    setCheckingLinks(true);
    // 标为 checking 态,这样 UI 在网络慢时也有反馈
    const next: typeof linkStatus = {};
    for (const r of records) next[r.id] = "checking";
    setLinkStatus(next);
    try {
      const results = (await window.gravity.publish.checkLinks(task.id)) as {
        id: string;
        url: string;
        status: PublishLinkStatus;
      }[];
      const merged: typeof linkStatus = {};
      for (const r of results) merged[r.id] = r.status;
      setLinkStatus(merged);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(`检查链接失败:${msg}`);
    } finally {
      setCheckingLinks(false);
    }
  }

  async function removeRecord(id: string) {
    try {
      await window.gravity.publish.remove(id);
      setRecords((prev) => prev.filter((r) => r.id !== id));
      setLinkStatus((prev) => {
        const { [id]: _drop, ...rest } = prev;
        return rest;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(`删除记录失败:${msg}`);
    }
  }

  /** 2026-09-23:发布助手因「还有有效作品」而不可操作时,把人送到删除确认控件这里。
   * 只做定位和闪光,不代替用户勾选 —— 那一步必须他本人在平台上做过才作数。 */
  function locateDeletionConfirm() {
    const target = records.find((r) => !r.deletedAt);
    if (!target) return;
    setFlashRecordId(target.id);
    document.getElementById(`publish-record-${target.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    window.setTimeout(() => setFlashRecordId(null), 2400);
  }

  /** `retireTask` = 「这篇不要了」(连任务一起收尾);缺省是「删了稍后重发」(docs/41 §2.3) */
  async function confirmDeleted(id: string, retireTask = false) {
    setDeletionBusy(true); setError("");
    try {
      await window.gravity.publish.confirmDeleted(id, { retireTask });
      setRecords(await window.gravity.publish.listForTask(task.id) as PublishRecord[]);
      setConfirmingDeletedId(null);
      onChanged();
    } catch (err) {
      setError(`确认删除失败：${err instanceof Error ? err.message : String(err)}`);
    } finally { setDeletionBusy(false); }
  }

  return (
    <section className="task-editor-page" data-work-location={`task:${task.id}`} aria-label="任务编辑">
      <div>
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <Badge>{channelLabel(task.channel)}</Badge>
            <Badge variant="outline">{task.channel === "douyin" ? ((content?.format ?? task.format) === "video_script" ? "短视频" : "图文笔记") : FORMAT_LABELS[content?.format ?? task.format]}</Badge>
            <Badge variant="secondary">{isScript&&task.status==='review'?'文案待审核':TASK_STATUS_LABELS[task.status]}</Badge>
          </div>
          <div className="flex items-center gap-2">
            {onOpenCanvas && (
              <Button
                variant="outline"
                size="sm"
                disabled={mediaBusy || contentLoading || task.status === "generating"}
                onClick={() => {
                  const seedBrief = taskBrief(task, variant?.body);
                  onOpenCanvas({ ...task, format: isScript ? "video_script" : "note" }, seedBrief);
                }}
              >
                <Workflow className="h-3.5 w-3.5" />
                进入创作画布
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={onClose} aria-label="返回任务列表" disabled={mediaBusy}>
              <X /> 返回任务列表
            </Button>
          </div>
        </div>

        <div className="task-editor-body space-y-4">

          <div>
            <div className="text-xs text-muted-foreground">{task.date}</div>
            <h2 className="selectable mt-1 font-semibold">{task.topic}</h2>
            {task.angle && <p className="selectable mt-1 text-sm text-muted-foreground">切入角度:{task.angle}</p>}
            <p className="mt-1 text-xs text-muted-foreground">目标:{task.goal}</p>
          </div>

          <TaskActions key={task.id} task={task} isVideo={isScript} disabled={editing || generating || optimizing || reviewingCompliance || mediaBusy || deletionBusy}
            onSaved={onChanged}
            onEditCopy={variant ? () => { setStage('copy'); setRestoringCopy(undefined); setEditing(true); setSavedMessage(''); setEditDestination('copy'); } : undefined}
            onEditMedia={variant ? () => { setStage('media'); setStudioOpen(true); setImageStudioOpen(true); setEditDestination('media'); } : undefined}
            onComplete={taskId => { onChanged(); if (taskId && onTaskReplaced) onTaskReplaced(taskId); else onClose(); }} />
          <ContentCampaignPanel key={`campaign-${task.id}`} task={task} disabled={editing||generating||mediaBusy} onOpenTask={id=>{if(id===task.id)setStage('copy');else onTaskReplaced?.(id);}} onChanged={onChanged} onOpenData={onOpenData}/>
          <nav className="task-editor-steps" aria-label="任务步骤">
            {([['copy','文案'],['media',isScript?'视频':'配图'],['publish','发布']] as const).map(([key,label]) => <button key={key} type="button" aria-current={stage===key?'step':undefined} disabled={editing && key!=='copy'} onClick={() => { setStage(key); if(key==='media' && variant) { if(isScript) setStudioOpen(true); else setImageStudioOpen(true); } }}>{label}</button>)}
          </nav>
          {stage==="media"&&onOpenCanvas&&<div ref={mediaSection} tabIndex={-1}><TaskProduction key={task.id} task={{...task,format:isScript?"video_script":"note"}} body={variant?.body} disabled={editing||generating||mediaBusy||contentLoading} open={()=>onOpenCanvas({...task,format:isScript?"video_script":"note"},taskBrief(task,variant?.body))}/></div>}
          <details open={stage==="copy"&&!task.contentId} className="task-reference-context"><summary>{isScript?'参考作品与创作想法':'任务参考与原始想法'}{isScript&&variant&&<span className="ml-2 text-xs text-muted-foreground">{variant.notes?.split("\n").find(line=>line.startsWith("参考作品《"))?.split(" · ")[0]??'本稿未记录平台参考'}</span>}</summary><TaskReferences ref={referencesHandle} onIntentChange={onIntentChange} task={task} disabled={editing || generating || mediaBusy} onStartVideo={guidedMedia&&isScript&&variant?()=>{setStage("media");setEditDestination("media");}:undefined}/></details>
          {!(onOpenCanvas&&stage==="media")&&!(guidedMedia&&isScript)&&<TaskProgress task={task} variant={variant} records={records} onContinue={next=>{if(editing)return;setStage(next);if(next==='media'){setStudioOpen(true);setImageStudioOpen(true);}}} />}

          <div ref={copySection} tabIndex={-1} aria-label={isScript ? '脚本编辑区' : '文案编辑区'} hidden={stage !== 'copy'} className="space-y-4">
          {chooseFormat && <MediaFormatChoice channel={task.channel} value={creationFormat} onChange={setCreationFormat} disabled={generating || editing} />}
          {content && !editing && task.status === "review" && <section className="task-review-help" aria-label="发布前核对"><strong>先核对，再审核通过</strong><p>请确认标题和正文里的事实、数字、使用效果都有依据；删除不应公开的信息。配好素材后，还要检查画面与正文是否一致、文字是否正确。</p><p>审核通过只代表你认可文案；账号、素材与发布时间会在发布准备中再次确认。</p></section>}
          <div className="flex flex-wrap gap-2">
            {content && !editing && <Button size="sm" variant="outline" disabled={reviewingCompliance || generating || optimizing} onClick={() => void recheckCompliance()}>{reviewingCompliance ? "正在结合全文检查…" : "AI 上下文复核"}</Button>}
            {!material && !generationGuideOpen && <Button size="sm" onClick={() => { setOptimizeOpen(false); setError(""); if(referencesHandle.current?.getIntent().trim())void generate();else setGenerationGuideOpen(true); }} disabled={contentLoading || !!contentError || generating || optimizing || editing || chooseFormat && !creationFormat}>
              {generating ? draftRun?.running === false ? <RefreshCw /> : <Loader2 className="animate-spin" /> : content ? <RefreshCw /> : <Sparkles />}
              {generating ? draftRun?.running === false ? "生成已中断，等待恢复" : draftRun?.stage ?? "正在准备生成…" : content ? generationIsVideo ? "重新生成脚本" : "重新生成文案" : hasCreativeIntent ? generationIsVideo ? "按我的想法生成脚本" : "按我的想法生成文案" : "生成内容"}
            </Button>}
            {!material && hasCreativeIntent && <Button size="sm" variant="outline" aria-expanded={generationGuideOpen} disabled={generating || optimizing || editing} onClick={()=>setGenerationGuideOpen(open=>!open)}>调整生成要求</Button>}
            {variant && !editing && currentCompliance && !currentCompliance.passed && <Button size="sm" variant="outline" disabled={generating || optimizing} onClick={() => void rewriteCompliance()}>根据{isScript ? "脚本检查" : "文案合规"}要求生成新方案</Button>}
            {variant && isScript && !editing && task.status !== "published" && task.status !== "skipped" && <Button size="sm" variant="outline" disabled={generating || optimizing} onClick={() => { setStudioOpen(true); setStage("media"); }}>用此脚本生成视频</Button>}
            {variant && !isScript && chooseFormat && !editing && task.status !== "published" && task.status !== "skipped" && <Button size="sm" variant="outline" disabled={generating || optimizing} onClick={() => { setImageStudioOpen(true); setStage("media"); }}>用此方案生成配图</Button>}
            {variant && !editing && <Button size="sm" variant="outline" disabled={generating || optimizing} onClick={() => { setRestoringCopy(undefined);setEditing(true); setSavedMessage(""); }}>{isScript ? "修改脚本" : "修改文案"}</Button>}
            {content && !editing && task.status === "review" && !mediaNotReady && (
              <Button data-review-approval size="sm" variant="outline" onClick={() => void setStatus("ready")}>
                <Check /> 审核通过,待发布
              </Button>
            )}
            {content && !editing && task.status === "review" && mediaNotReady && (
              <>
                <span className="self-center text-xs text-muted-foreground">先完成{isScript ? "视频" : "配图"}，再审核文案</span>
                {!isScript && !chooseFormat && <Button size="sm" variant="outline" onClick={goPrepareMedia}>去准备配图</Button>}
              </>
            )}
            {task.status !== "skipped" ? (
              <Button size="sm" variant="ghost" onClick={() => void setStatus("skipped")}>
                跳过此任务
              </Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => void setStatus("todo")}>
                恢复任务
              </Button>
            )}
          </div>
          {generating && <div role="status" className="rounded-lg border p-4 space-y-3 text-sm">
            <p>{draftRun?.running === false ? '本机没有这条任务的运行记录，页面保留了上次的生成状态。若其他设备也未在生成，可恢复任务后重试；已有草稿会保留。' : '正在准备脚本和文案，尚未生成视频。超过 5 分钟会自动停止并保留原稿，也可以现在停止。'}</p>
            <Button size="sm" variant="outline" disabled={stoppingDraft || !draftRun} onClick={()=>void stopDraft()}>{stoppingDraft?'正在停止…':draftRun?.running===false?'恢复为可重试':'停止生成'}</Button>
          </div>}
          {material && !editing && <DraftMaterialPrompt key={materialScope+material.question} question={material.question} busy={generating} onContinue={reply=>void generate(material.instruction,reply)}/>}
          {generationGuideOpen && !editing && <CopyGenerationGuide
            scope={`${task.profileId ?? ""}:${task.planId}:${task.id}`} busy={generating} error={error}
            context={generationIsVideo?"video":profileKind} hasCreativeIntent={hasCreativeIntent}
            onGenerate={instruction => void generate(instruction)} onCancel={() => setGenerationGuideOpen(false)} />}

          </div>
          {mediaBusy && stage !== "media" && <p role="status" className="text-sm text-muted-foreground">配图仍在当前任务中处理，可返回配图步骤查看进度。</p>}
          {understood?.taskId===task.id&&understood.intent===referenceIntent.text&&<CreativeUnderstandingNotice result={understood.result} hasDraft={!!content} onReplica={window.gravity.replica&&task.format==='video_script'?()=>void referencesHandle.current?.openReplica().catch(e=>setError(e instanceof Error?e.message:'无法打开参考拆解')):undefined}/>}
          {error && !generationGuideOpen && <p role="alert" className="text-sm text-destructive">{error}</p>}

          {content && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-1.5" hidden={guidedMedia&&isScript&&stage==="media"}>
                {content.variants.map((v, i) => (
                  <button
                    key={v.id}
                    disabled={editing || mediaBusy || optimizing}
                    onClick={() => { setVariantIdx(i); setSavedMessage(""); setOptimizeOpen(false); }}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-xs",
                      i === variantIdx
                        ? "bg-primary text-primary-foreground"
                        : "bg-secondary text-secondary-foreground hover:bg-secondary/70",
                    )}
                  >
                    方案 {i + 1}
                  </button>
                ))}
                {variant && stage === "copy" && !editing && task.status !== "published" && task.status !== "skipped" && <Button size="sm" variant="outline" disabled={generating || optimizing || mediaBusy} onClick={() => { setOptimizeOpen(value => !value); setError(""); }}><Sparkles className="size-4" />优化此方案</Button>}
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-auto"
                  onClick={() => void copyAll()}
                  title="复制标题 + 正文 + 话题 + 封面建议 + UTM 链接到剪贴板"
                >
                  <ClipboardCopy /> {copiedAll ? "已复制全部" : "复制全部"}
                </Button>
              </div>

              <div hidden={stage !== "copy"} className="space-y-3">
              {optimizeOpen && !editing && <CopyOptimizeForm key={`${task.id}:${variant?.id}:${profileKind}:${generationIsVideo}`} context={generationIsVideo ? (profileKind === "personal" ? "personal_video" : "product_video") : profileKind} number={variantIdx + 1} busy={optimizing} onGenerate={instruction => void optimizeSelected(instruction)} onCancel={() => setOptimizeOpen(false)}/> }
              {editing && rawVariant && <CopyEditor initialDraft={restoringCopy} articleImages={task.channel === "zhihu" ? zhihuImages : undefined} taskId={task.id} content={content} variant={rawVariant} onCancel={() => setEditing(false)} onSaved={onCopySaved} />}
              {variant && !editing && (
                <div className="space-y-2.5 rounded-lg border border-border p-3.5">
                  {variant.notes && <p className="whitespace-pre-wrap text-xs text-muted-foreground">方案说明：{variant.notes}</p>}
                  {variant.title && <h3 className="selectable font-semibold">{variant.title}</h3>}
                  {task.channel === "zhihu" ? <ZhihuArticle key={articleKey} body={variant.body} images={zhihuImages}
                    onChange={setArticleImages} onCreateImage={openMaterialImage ? (index, label) => openMaterialImage({ task, variant, label, onReturn: asset => {
                      if (currentArticleKey.current !== articleKey) throw new Error("来源文案已变更，请重新选择素材位置。");
                      const images = [...currentImages.current]; images[index] = asset; setArticleImages(images); setAssetsRevision(n => n + 1); focusArticleSlot(index);
                    } }) : undefined} /> :
                    <p className="selectable whitespace-pre-wrap text-sm leading-relaxed">{variant.body}</p>}
                  {variant.hashtags.length > 0 && (
                    <p className="selectable text-sm text-sky-700">{variant.hashtags.join(" ")}</p>
                  )}
                  {variant.coverIdea && (
                    <p className="rounded-md bg-muted/60 p-2 text-xs text-muted-foreground">
                      配图建议:{variant.coverIdea}
                    </p>
                  )}
                  {!!variant.mediaPlan?.length && (
                    <div className="rounded-md bg-muted/60 p-2 text-xs text-muted-foreground">
                      <div className="font-medium">{variant.mediaKind === "video" ? "视频分镜" : "多图画面"}</div>
                      <ol className="mt-1 list-inside list-decimal space-y-1">
                        {variant.mediaPlan.map((scene, i) => <li key={i}>{scene}</li>)}
                      </ol>
                    </div>
                  )}
                </div>
              )}

              {rawVariant && !editing && <CopyHistory contentId={content.id} variantId={rawVariant.id} revision={JSON.stringify([rawVariant.title,rawVariant.body,rawVariant.hashtags])} onRestore={copy=>{setRestoringCopy(copy);setEditing(true);setSavedMessage('已载入历史文案，请核对后保存。');}} />}
              {savedMessage && <p role="status" className="text-sm text-primary">{savedMessage}</p>}
              {currentCompliance && variant && !editing && <ComplianceBox issues={currentCompliance.issues} variant={variant} channel={task.channel} script={isScript} />}
              </div>
              {!onOpenCanvas && <div ref={mediaSection} tabIndex={-1} aria-label={isScript ? '视频制作区' : '配图制作区'} hidden={stage !== "media"}>
              {guidedMedia && isScript && stage === "media" && variant && !editing && <>
                <AssistedCreativePanel sourceVariant={variant} key={task.id+variant.id} kind={task.format === "video_script" ? "video" : "image"} tasks={[task]} onGenerated={() => { setAssetsRevision(n => n + 1); onChanged(); }} onOpenTask={(_,path) => {
                  if(path){setMediaHandoff({variantId:variant.id,paths:[path],kind:"video",nonce:Date.now()});setStage("publish");}
                  else {setStage("copy");setEditDestination("copy");}
                }} />
                <details open={directMedia} onToggle={event => setDirectMedia(event.currentTarget.open)}><summary>直接编辑提示词和制作参数</summary><p>已经想好具体参数时，可以展开手动制作。</p></details>
              </>}
              {(!guidedMedia || !isScript || directMedia) && <>
              {(imageStudioOpen || stage === "media") && variant && !isScript && !editing && <div id="task-image-studio"><StudioPanel guidedImage onUseMedia={(paths,kind)=>{setMediaHandoff({variantId:variant.id,paths,kind,nonce:Date.now()});setStage("publish");}} key={`${task.id}:${variant.id}`} onBusyChange={setMediaBusy} kind="image" tasks={[{ ...task, contentId: content.id, format: content.format ?? task.format }]} sourceVariant={variant} sourceVariantId={variant.id} memoryKey={`task-note:${task.id}:${variant.id}`} onGenerated={() => setAssetsRevision(n => n + 1)} onClose={() => setStage("copy")} /></div>}
              {stage === 'media' && variant && !isScript && !editing && <details><summary>用参考作品和自己的素材制作图片</summary><AssistedCreativePanel kind="image" tasks={[task]} onGenerated={() => { setAssetsRevision(n => n + 1); onChanged(); }} onOpenTask={() => {setStage('copy');setEditDestination('copy');}} /></details>}
              {(studioOpen || stage === "media") && variant && isScript && !editing && <div id="task-video-studio"><ManualVideoBoundary enabled={guidedMedia} key={task.id+':'+variant.id}><ExplainerPanel onUseMedia={(paths,kind)=>{setMediaHandoff({variantId:variant.id,paths,kind,nonce:Date.now()});setStage("publish");}} key={variant.id} tasks={[{ ...task, contentId: content.id, format: content.format }]} sourceVariant={variant} onGenerated={() => setAssetsRevision(n => n + 1)} onClose={() => setStage("copy")} /></ManualVideoBoundary></div>}
              </>}

              </div>}
            </div>
          )}

          {contentLoading&&<p role="status">正在读取已保存的文案与方案，请稍候…</p>}
          {contentError&&<div role="alert"><p>草稿暂时无法读取：{contentError}</p><Button variant="outline" disabled={contentLoading} onClick={()=>setContentReadAttempt(v=>v+1)}>重新读取草稿</Button></div>}
          {!(onOpenCanvas&&stage==="media") && !content && !generating && !contentLoading && !contentError && (
            <p className="text-sm text-muted-foreground">还没有生成内容。生成后可在这里比较和修改方案。</p>
          )}

          {stage === "publish" && task.status !== "ready" && task.status !== "published" && (
            <div role="status" className="space-y-2 rounded-lg border border-border p-3 text-sm">
              {contentLoading ? <p>正在读取文案…</p> : !content ? (
                <>
                  <p>先生成文案，再核对并准备发布。</p>
                  <Button size="sm" variant="outline" onClick={() => setStage("copy")}>去生成文案</Button>
                </>
              ) : needsMediaFirst ? (
                <>
                  <p>先完成{isScript ? "视频" : "配图"}，再审核文案并准备发布。</p>
                  <Button size="sm" variant="outline" onClick={goPrepareMedia}>去准备素材</Button>
                </>
              ) : (
                <>
                  <p>请先核对文案并审核通过，再准备发布。</p>
                  <Button size="sm" variant="outline" onClick={goReview}>去审核文案</Button>
                </>
              )}
            </div>
          )}
          <div hidden={stage !== "publish"}>
          {onOpenData && (task.status === "published" || records.some(r => !r.deletedAt)) && (
            <div className="mb-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900" role="status">
              <strong>作品已经发出</strong>
              <p className="mt-1 text-xs">下一步读取这篇的数据，看看它实际带来了什么；读完可以回到这篇继续安排下一篇。</p>
              <Button className="mt-2" size="sm" onClick={() => onOpenData(task.id)}>读取这篇数据</Button>
            </div>
          )}
          {!editing && zhihuAnswer && task.status !== "published" && (
            <div role="status" className="mb-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <strong>知乎问答暂不支持插件代发</strong>
              <p className="mt-1 text-xs">回答必须先选定一个已有问题，而当前任务里没有目标问题；插件只有文章编辑器，直接发布会把回答变成一篇独立文章。这是旧版计划留下的问答任务，正文本身也是文章结构 —— 可以一键改为长文，并移除正文里的素材占位，之后走插件发布。也可以继续用下方「手动发布与链接补录」手动发到某个问题下。</p>
              <Button type="button" size="sm" className="mt-2" disabled={repairingLegacyAnswer} onClick={() => void repairLegacyAnswer()}>
                {repairingLegacyAnswer ? "正在改为长文…" : "改为知乎长文（移除素材占位）"}
              </Button>
            </div>
          )}
          {!editing && (task.status === "ready" || task.status === "published") && (
            <div className="space-y-2.5 rounded-lg border border-border p-3.5">
              <div className="text-sm font-semibold">发布助手</div>
              {localNote && <div className="space-y-2 text-sm">
                <strong>本地模式 · 小红书图文</strong>
                <p>使用当前档案内置浏览器的登录账号。只填入已审核图文，不点击发布。自动提交需连接服务端并绑定账号。</p>
                {draftAccount && <p>当前账号「{draftAccount.name}」 · {content?.usedAssetIds.length} 张图片</p>}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={filling} onClick={() => {
                    setDraftAccount(null);
                    if (task.profileId) void window.gravity.browserWorkspace.command(task.profileId, {kind:'open',url:CHANNEL_PUBLISH_URLS.xiaohongshu})
                      .catch((e: Error) => setDraftHint(e.message));
                  }}>打开小红书登录页</Button>
                  <Button size="sm" disabled={filling || !task.profileId} onClick={() => void prepareNote()}>
                    {filling ? '处理中…' : draftAccount ? '仅上传图片并填写文案' : '核对当前登录账号'}
                  </Button>
                </div>
                {draftHint && <p role="status">{draftHint}</p>}
              </div>}
              {!localNote && task.status === "ready" && canPluginPublish && <PublishReadinessChecklist
                readiness={connection.readiness}
                onOpenWizard={() => setWizardOpen(true)}
                onOpenAccounts={onOpenAccounts}
                onOpenSettings={onOpenSettings}
                onFixContent={goReview}
                onFixMedia={goPrepareMedia}
                onOpenLogin={() => void openPublishPage(CHANNEL_PUBLISH_URLS[task.channel])}
                onRetry={() => void connection.refresh()}
              />}
                {/* 入口按**能力**判断,不按渠道名。原先写死 `=== "xiaohongshu"`,于是知乎的
                    extensionPublish 能力位是 true、扩展侧实现也在,界面上却只有小红书进得去。 */}
                {!localNote && (!gatePublish || connection.readiness.ready || isScript || variant?.mediaKind === "video") && canPluginPublish && variant && <ExtensionPublishPanel productionRequirements={[task.goal,task.angle,referenceIntent.text].filter(Boolean).join("\n")} onReviseVideo={()=>{setStudioOpen(true);setStage("media");setEditDestination("media");}} onOpenWizard={() => setWizardOpen(true)} mediaHandoff={mediaHandoff?.variantId===variant.id?mediaHandoff:undefined} key={`${task.id}:${variant.id}`} taskId={task.id} channel={task.channel} format={contentFormat} variant={variant} zhihuImages={task.channel === "zhihu" ? zhihuImages : undefined} assetsRevision={assetsRevision} records={records} onLocateDeletionConfirm={locateDeletionConfirm} onRecorded={() => { void window.gravity.publish.listForTask(task.id).then(r => setRecords(r as PublishRecord[])); onChanged(); }} />}
                {!localNote && gatePublish && !isScript && variant?.mediaKind !== "video" && canPluginPublish && !connection.readiness.ready && <p className="rounded-md border border-dashed border-border bg-muted/30 p-2.5 text-xs text-muted-foreground">准备完成后，这里会出现“通过插件发布”。也可以先用下面的手动方式发布并回填链接。</p>}
              <details open={!canExtensionPublish}><summary className="cursor-pointer text-xs text-muted-foreground">手动发布与链接补录（备用）</summary>
              <p className="text-xs text-muted-foreground">
                手动流程:复制全部 → 打开发布页 → 粘贴 + 添加配图 → 发出 → 把链接记录到下方。
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="default"
                  onClick={() => void copyAll()}
                  className="bg-primary text-white hover:bg-[var(--primary-hover)]"
                >
                  <ClipboardCopy /> {copiedAll ? "已复制全部" : "复制全部"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void openPublishPage(task.channel === "bilibili" && !isScript ? "https://member.bilibili.com/platform/upload/text" : CHANNEL_PUBLISH_URLS[task.channel])}
                >
                  <ExternalLink /> 打开{channelLabel(task.channel)}发布入口
                </Button>
                {utmLink && (
                  <Button size="sm" variant="outline" onClick={() => void copyUtm()}>
                    <Copy /> {utmCopied ? "已复制" : "复制推广链接(UTM)"}
                  </Button>
                )}
              </div>
              {/* M1 图包占位:目前无真实配图上传(M2 接真实图片模型),封面建议只在文案里给。
                  用户可点击去素材库选真实截图作为配图 —— 这里只是引导位。 */}
              <div className="flex items-start gap-2 rounded-md border border-dashed border-border bg-muted/30 p-2.5 text-xs text-muted-foreground">
                <ImageIcon className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  自动发布可使用素材库中的图片；手动发布时，请在平台编辑器内自行添加图片。
                </span>
              </div>
              {utmLink && (
                <p className="selectable break-all rounded-md bg-muted/60 p-2 text-[11px] text-muted-foreground">
                  {utmLink}
                </p>
              )}
              {canExtensionPublish ? <p className="text-xs text-muted-foreground">手动发布{channelLabel(task.channel)}作品后，请在上方选原任务和账号，打开新作品详情页，点击“从浏览器读取新作品”。插件会核对账号和标题并保存链接，无需粘贴地址。</p> : <p className="text-xs text-muted-foreground">请填写作品公开链接：</p>}
              {task.channel !== "xiaohongshu" && <div className="flex gap-2">
                <Input
                  placeholder="粘贴发布后的链接(https://...)"
                  value={pubUrl}
                  onChange={(e) => setPubUrl(e.target.value)}
                />
                <Button size="sm" onClick={() => void recordPublish()} disabled={!pubUrl.trim()}>
                  记录发布
                </Button>
              </div>}
              </details>
              {suspectedRecord && (
                <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                  <strong>有一篇已发布作品疑似被删除</strong>
                  <p className="mt-1 text-xs">
                    系统定时核实没有在 {channelLabel(task.channel)} 创作中心列表找到它（最近核实：{new Date(suspectedRecord.lastVerifiedAt ?? suspectedRecord.deletionSuspectedAt!).toLocaleString("zh-CN")}）。这只是提示，不替代平台核对；请在下方发布记录确认后选择「删除，稍后重发」或「删除，这篇不要了」。
                  </p>
                </div>
              )}
              {records.some(r => !r.deletedAt) && (
                <div className="flex items-center justify-between">
                  <p className="text-[11px] text-muted-foreground">
                    同一任务已记录 {records.length} 次发布。
                    {task.channel === "xiaohongshu"
                      ? "小红书探不出来，需自己打开链接确认；要重发请先在下方确认原作品已删除。"
                      : "链接检查仅供参考。"}
                  </p>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void checkLinks()}
                    disabled={checkingLinks}
                  >
                    {checkingLinks ? "检查中..." : "检查链接"}
                  </Button>
                </div>
              )}
              {records.map((r) => {
                const status = linkStatus[r.id];
                const replaced = records.some(next => next.replacesRecordId === r.id);
                return (
                  <div
                    key={r.id}
                    id={`publish-record-${r.id}`}
                    className={cn(
                      "selectable flex items-start gap-2 break-all rounded text-xs text-muted-foreground",
                      flashRecordId === r.id && "bg-amber-100 ring-1 ring-amber-400",
                    )}
                  >
                    <span className="shrink-0">
                      {r.deletedAt ? <span className="text-amber-700">{replaced ? "已替换" : "已删除"}</span> : status === "active" && <span className="text-emerald-600">✓ 可访问</span>}
                      {!r.deletedAt && status === "broken" && <span className="text-red-600">✗ 链接失效</span>}
                      {/* 两个状态分开说:
                          `unverifiable` = 这个渠道**根本探不出来**(小红书,连官网首页 HEAD 都 404),
                            请求都不发,直接让用户自己去开链接;
                          `unknown` = 探了但没结论(知乎实测一律 403 反爬,或网络抖动),
                            成因不同、用户该做的事一样:到浏览器里核对。 */}
                      {!r.deletedAt && status === "unknown" && <span className="text-amber-600">? 平台不给答案，需浏览器核对</span>}
                      {!r.deletedAt && status === "unverifiable" && <span className="text-muted-foreground">— 需自行打开确认</span>}
                      {!r.deletedAt && status === "checking" && <span className="text-muted-foreground">· 检查中</span>}
                      {!r.deletedAt && !status && <span>已登记</span>}
                      {!r.deletedAt && r.deletionSuspectedAt && <span className="text-amber-700">疑似已删除（系统核实）</span>}
                    </span>
                    <span className="flex-1">
                      {new Date(r.publishedAt).toLocaleString("zh-CN")} ·{" "}
                      <a className="underline" href={r.url} target="_blank" rel="noreferrer">
                        {r.url}
                      </a>
                      {!r.deletedAt && r.deletionSuspectedAt && <span className="block text-[11px] text-amber-700">
                        系统核实：{new Date(r.lastVerifiedAt ?? r.deletionSuspectedAt).toLocaleString("zh-CN")} 未在创作中心列表找到（{r.missingChecks ?? 2} 次）；只是提示，请核对后确认。
                      </span>}
                      {r.deletedAt && <span className="block text-[11px]">{new Date(r.deletedAt).toLocaleString("zh-CN")} · 人工确认已删除</span>}
                    </span>
                    {/* **所有渠道都给这一条**(2026-09-23)。
                        原先只给小红书,知乎因此没有出路:链接检查对知乎恒为「无法确认」
                        (平台把程序化请求 403 掉),`broken` 分支永不出现,记录清不掉,
                        任务就永远停在「已发布」—— 而这条流本来就是**用户断言**
                        (勾一下、服务端不核对平台),小红书也是同一个语义。 */}
                    {!r.deletedAt && <div className="shrink-0 space-y-1 text-right">
                      <label className="flex items-center gap-1"><input type="checkbox" checked={confirmingDeletedId === r.id} onChange={e => setConfirmingDeletedId(e.target.checked ? r.id : null)} />我已在{channelLabel(task.channel)}删除</label>
                      {/* 两种意图分开(2026-09-24):「删了稍后重发」与「这篇不要了」的后果不同 ——
                          后者会把任务一起标成已跳过,不再排期、不再入队(docs/41 §2.3)。
                          原先只有一句「确认并允许重发」,把两件事揉在一起。 */}
                      <div className="flex gap-1">
                        <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={deletionBusy || confirmingDeletedId !== r.id} title="删掉之后还能再发这一条内容（任务退回可发布）" onClick={() => void confirmDeleted(r.id, false)}>删除，稍后重发</Button>
                        <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-muted-foreground hover:text-destructive" disabled={deletionBusy || confirmingDeletedId !== r.id} title="连任务一起收尾：不再排期、不再入队，同一条内容以后不会再自动发出去" onClick={() => void confirmDeleted(r.id, true)}>删除，这篇不要了</Button>
                      </div>
                    </div>}
                    {task.channel !== "xiaohongshu" && status === "broken" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px] text-red-600 hover:bg-red-50"
                        onClick={() => void removeRecord(r.id)}
                      >
                        删除
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          </div>
        </div>
      </div>
      <ConnectionWizard
        open={wizardOpen}
        readiness={connection.readiness}
        onClose={() => setWizardOpen(false)}
        onRefresh={connection.refresh}
      />
    </section>
  );
}
