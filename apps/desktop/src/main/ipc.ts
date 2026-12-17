import { videoDuration as referenceDuration } from "./media/reference/referenceCreativeRender";
import { createMiniMaxImageProvider } from "./imageProviders/minimax";
import { registerAssetsIpc } from "./assetsIpc";
import { registerReviewMetricsIpc } from "./reviewMetricsIpc";
import { createRealVideoProvider } from "./videoProviders";
import {nameIndependentCreationFromIntent, renameIndependentCreation, deleteIndependentCreations, getCreativeTasks, createIndependentCreation, listIndependentCreations} from './repo';
import { registerCreativeWorkspace } from './creative/assistant/creativeWorkspace';
import { creativeAudioEnabled, validateCreativeAudio } from '../shared/creativeAudio';
import {nextPlanWeekStart, saveWeeklyPlan, weeklyPlanEvidence} from './planning/tasks/weeklyPlan';
import { registerProductionStudioIpc } from './production/planning/productionStudio';
import { draftRunState, interruptedDraftRestore, stopDraftRun } from './creative/drafts/draftGeneration';
import {VideoTaskRejectedError} from './videoProviders/pollVideoTask';
import {videoUnit,videoBillingScope,hasVideoSuccess,recordVideoSuccess,videoSuccessesToday,platformVideoUsage,type VideoBillingUnit} from './media/usage/videoBilling';
import {PLATFORM_MINIMAX} from './media/providers/minimaxTransport';
import {getMiniMaxAccess as getMiniMaxKey} from './media/providers/minimaxAccess';
import { registerReferenceReplicaIpc } from './media/reference/referenceReplica';
import { registerGrowthLearningIpc } from './analytics/growth/growthLearningIpc';
import { registerContentCampaignIpc } from './analytics/growth/contentCampaign';
import { CHAT_MEDIA_EXTENSIONS, copyChatMedia } from './chat/memory/chatMediaAttachments';
import { readEffectReferenceImages } from './media/video/videoReferenceFrames';
import { manageSingleTask, proposeReplacementTask, reviseSingleTask, setTaskManagementActivityReader } from './planning/tasks/taskManagement';
import { readEffectReference } from './media/video/videoEffectMedia';
import { controlAccountAutomation } from './accounts/automation/accountAutomation';
import { readAccountAutomation } from './accounts/automation/accountAutomationState';
import { registerProductionVideoIpc } from './production/workflow/productionVideo';
import { registerGuidedVideoIpc } from './media/video/guidedVideo';
import { registerTopicDiscoveryIpc } from './research/topics/topicDiscovery';
import { registerCreativeAssistantIpc } from './creative/assistant/creativeAssistant';
import { createAccountTask } from './accounts/tasks/accountTask';
import { readAccountCoach, runAccountCoach, saveAccountKnowledge, completeAccountJourneyStep } from './accounts/coaching/accountCoach';
import { registerReferenceCreativeIpc } from './media/reference/referenceCreative';
import { generateMarketingVariants, validateMarketingInput, validateProductUrl } from './media/video/marketingVideo';
import { researchProduct } from './research/product/productBrowserResearch';
import { clearPlanPreferences, requestPlanPreferences, pendingPlanPreferences, answerPlanPreferences } from "./planning/tasks/planPreferences";
import { optimizeCopy } from "./creative/drafts/optimizeCopy";
import { creativeIntentContext, hasRealProfile } from "@gravity/core";
import { draftTaskError } from "./agent/draftTaskGuard";
import { validatePublishPayload } from "@gravity/core";
import { readWorkbenchGuide, setGuideMediaReader } from './workspace/guidance/workbenchGuide';
import { acceptContentHandoff } from './agent/contentHandoff';
import { validateVideoScriptRequest, type VideoScriptRequest } from '@gravity/core';
import { generateVideoScript } from './media/video/videoScript';
import { changePublishSchedule } from './repo';
import { validatePublishTime } from '@gravity/core';
import { resolvePromptVariant } from "./planning/tasks/planGeneratePrompt";
import { storyAssets } from "./media/video/storyComposition";
import { renderStoryVideo } from "./media/video/storyRender";
import { routeImageGeneration } from "./imageProviders/routing";
import { recoverAdapterPublish } from './repo';
import type { AdapterRecovery } from '@gravity/core';
import { assertSessionWork, onSessionInvalidated, runSessionWork } from './sessionWork';
import { hasActiveGenerations, trackGeneration } from "./media/usage/generationActivity";
import { getGenerationBudget, loadGenerationLimits, reserveGeneration } from "./media/usage/generationBudget";
import { PromptQueue, type PromptInput, type PromptOutput, type PromptRequest } from "./media/usage/promptQueue";
import { ContentHistory } from "./analytics/growth/contentHistory";
import { MediaQueue, type MediaJobRequest, type MediaResult } from "./media/usage/mediaQueue";
import {confirmVideoReview,requireVideoReview,videoDigest} from './publish/review/videoPublishReview';
import {readFile as readVideoBytes} from 'node:fs/promises';
import { checkedAssetPath } from "./assets/library/assetOpen";
import { registerSettingsAndAuthIpc } from "./settingsIpc";
import { secureHandle } from "./ipcSecurity";
import { imageArtworkPrompt } from "./media/images/imageArtworkPrompt";
import { registerPersonalAvatarIpc } from "./workspace/profiles/personalAvatar";
import { prepareImageVisualPrompt } from "@gravity/core";
import { assertNoGeneratedText, GeneratedImageTextError } from "./media/images/imageTextInspection";
import { generateReviewedImage } from "./media/images/generateReviewedImage";
import { createMiniMaxImageReviewer, ImageVisualDefectError, visualReviewNotice } from "./imageProviders/minimaxReview";
import { assertUsableGeneratedImage } from "./media/images/imageQuality";
import { createDemoWorkspace } from "./workspace/profiles/demoWorkspace";
import { pickImageReference, imageReferenceData, releaseImageReference } from "./media/images/imageReference";
import { complianceRejectMessage, findContextualBlockingIssues } from "./publish/review/publishGuard";
import { rewriteForCompliance } from "./publish/review/complianceRewrite";
import { resolveVideoSource } from "./media/video/videoSource";
import { renderImageCard } from "./media/images/imageCardRender";
import { validateImageCard, type ImageCardCopy } from "@gravity/core";
import { pickPresenterMedia } from "./media/video/presenterMedia";
import { type PresenterOptions } from "@gravity/core";
import { app, dialog, nativeImage, shell } from "electron";
import { copyFileSync, mkdirSync, statSync, writeFileSync, readFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { sanitizeAndLog } from "./errorSanitize";
import type {
  ChatAttachment,
  Channel,
  GeneratedContent,
  Line,
  Plan,
  PlanTask,
  PersonalStrategy,
  Profile,
  PublishJobPayload,
  ProductStrategy,
  PublishJobStatusName,
  PublishRecord,
  TaskStatus,
  WorkbenchState,
} from "@gravity/core";
import { genId, parseConsentRecord, sanitizeViewContext } from "@gravity/core";
import { emitToRenderer } from "./events";
import { discoverExternalWorks, importExternalWorks } from "./research/topics/externalWorks";
import { checkForUpdatesNow, downloadAndInstallUpdate, registerUpdateGuard } from "./autoUpdate";
import { startCommentFollowup, stopCommentFollowup } from "./comments/analysis/commentFollowup";
import { newSession } from "./agent/service";
import { checkChatMemory, mutateChatMemory, readChatMemory } from "./chat/memory/chatMemory";
import {
  addAsset,
  addPlanTask,
  addMediaAccount,
  addPublishJob,
  addPublishRecord,
  confirmPublishDeleted,
  deleteMediaAccount,
  deletePublishJob,
  deletePublishRecord,
  archiveProfile,
  clearPlanTasks,
  confirmStrategy,
  deleteSession,
  discardUnconfirmedStrategy,
  getActivePlanBundle,
  getActiveProfile,
  getActiveProfileId,
  getLatestDiagnosis,
  getLatestPlan,
  getContent,
  getLatestStrategy,
  getPlanTask,
  getWorkbenchSnapshot,
  listArchivedProfiles,
  listAssets,
  listContents,
  listJobsByStatus,
  listMediaAccounts,
  linkMediaAccount,
  listProfiles,
  createWorkspace,
  recoverableWorkspaces,
  listPublishJobs,
  listPublishOverview,
  listPublishRecordsForTask,
  listSessions,
  purgeProfile,
  removeContent,
  restoreProfile,
  saveProfile,
  saveStrategy,
  switchSession,
  updateStrategy,
  resetWorkbench,
  saveContent,
  repairLegacyZhihuAnswer,
  setTaskStatus,
  switchProfile,
  updateContent,
  updateMediaAccount,
  updatePublishJobStatus,
} from "./repo";
import { AUTO_PUBLISH_DEFAULTS, AUTO_PUBLISH_KEYS, settingKeyFor } from "./publish/delivery/autoPublishSettings";
import { unattendedAutoPublishAllowed, unattendedExecutorOf } from "@gravity/core/platforms/registry";
import {
  COMMENT_FOLLOWUP_DEFAULTS,
  COMMENT_FOLLOWUP_KEYS,
  parseDismissedRecords,
  settingKeyFor as commentFollowupSettingKeyFor,
} from "./comments/analysis/commentFollowupSettings";
import { currentProvider, currentProviderName, hasRealProvider, NO_PROVIDER_MSG } from "./llmProvider";
import { refreshAccountStats } from "./accounts/refreshStats";
import { deleteAccountDir } from "./accounts/credentials";
import { bindAccount, retryBindAccount } from "./accounts/binding/accountBind";
import {
  cancelCurrent,
  generateContentForTask,
  getHistory,
  isGenerating,
  sendMessage,
  startLine,
} from "./agent/service";
import { apiBaseUrl, apiV1 } from "./apiClient";
import { deleteSetting, getSetting, setSetting } from "./storage";
import { collectCommentsForRecord } from "./comments/collection/commentCollect";
import { buildActiveProfileCommentInsight } from "./comments/analysis/commentInsight";
import {
  addComment,
  applyCommentFollowup,
  getComment,
  listCommentClusters,
  listCommentsForActiveProfile,
  listCommentFollowups,
  listComments,
  listPendingCommentFollowups,
  saveCommentClusters,
  updateCommentHighIntent,
  updateCommentReply,
} from "./repo";
import { draftPositioning, normalizeVariants, reviewComplianceVariants } from "@gravity/core";
import { clusterComments, draftReply } from "@gravity/core";
import {
  computeStaleness,
  draftPlan,
  summarizePlanDiscussion,
  draftProductStrategy,
  type StaleFlags,
} from "@gravity/core";
import {
  IMAGE_MODEL_STYLED,
  IMAGE_PROMPT_MAX,
  IMAGE_STYLES,
  createImageProvider,
  createVideoProvider,
  imageModelSupportsStyle,
  resolveImageModel,
  toImageModelId,
  toVideoModelId,
  type ImageModelId,
  type ImageStyle,
} from "@gravity/core";
import { runPrefillNote } from "./publish/delivery/publisher";
import { runClusterEvalSmokeTest } from "@gravity/core";
import { generatePromptForTask, taskPromptSource } from "./planning/tasks/planGeneratePrompt";
import type { CommentCluster } from "@gravity/core";
import { cancelRecompute, finishRecompute, recomputeSignal, beginRecompute, getRecomputeStatus } from "./recomputeStatus";
import { videosUsedToday } from "./media/video/videoSettings";
type MediaExecutionContext = { previousFrame?:string; storyboard?:boolean; videoUnit?:VideoBillingUnit; requestKey?:string; onTerminalFailure?:()=>void; jobId:string; variantId:string; index:number; referenceDataUrl?:string; referenceVideoDataUrl?:string; referenceImageDataUrls?:string[]; resumeTaskId?:string; onSubmitted?:(id:string)=>void; onProgress?:(message:string)=>void };
let mediaQueue: MediaQueue | null = null;
let promptQueue: PromptQueue | null = null;
const mediaTags = (meta?:MediaExecutionContext) => meta ? [`media-job:${meta.jobId}`, `media-page:${meta.index}`, `variant:${meta.variantId}`] : [];

// 图片 / 视频:额度从服务端档位权益拉(管理员可改),用量本地按天记 ——
// 两者在下面 image:generate / video:generate 里合起来闸门。取数逻辑共用 dailyQuota.ts。
import { describeQuotaSource, loadImageQuota, type ImageQuotaSource } from "./media/usage/imageQuota";
import { VIDEO_QUOTA_SPEC, loadVideoQuota } from "./media/usage/videoQuota";
import { quotaExceededMessage } from "./media/usage/dailyQuota";
import { imagesUsedToday, recordUsage } from "./media/images/imageSettings";
import { getLocalMonthlyUsage } from "./media/usage/localUsage";
import { checkVideoRequest } from "./media/video/videoRequest";
import { checkPublishLinkStatus } from "./publish/delivery/publishLinkStatus";

async function workbenchState(): Promise<WorkbenchState> {
  // 一次聚合请求取全(issue #37),不再逐项串行
  const { line, profile, diagnosis, strategy } = await getWorkbenchSnapshot("summary");
  return { line, profile, diagnosis, strategy, providerName: currentProviderName() };
}

/**
 * 配没配 MiniMax(海螺)Key —— **图片与视频共用同一把**。
 *
 * 它是「走真模型还是出占位产物」的唯一判据,闸门与「今日剩余」显示都必须按它走:
 * 没配 Key 时出的是 1×1 占位图 / 1KB 占位 mp4,既不占额度也不拦 —— 显示那边要是按
 * 另一套算,用户会看到「剩余 3 张」却怎么也生成不完。
 */
function hasMiniMaxKey(): boolean {
  return Boolean(getMiniMaxKey());
}

/**
 * settings 里的小时数 → 数字或 `null`(没配 / 填了不能用的值)。
 *
 * 「没配」和「配成 0」必须分得开:`Number("")` 是 0,而 0 的语义是「等 0 小时」——
 * 一到点就转人工,与「用默认(当天结束)」正好相反。同理挡住负数与 NaN。
 */
function nullableHours(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function registerIpc(): void {
  registerReferenceCreativeIpc();
  registerCreativeAssistantIpc();
  registerTopicDiscoveryIpc();
  registerGrowthLearningIpc();
  registerContentCampaignIpc();
  onSessionInvalidated(() => cancelCurrent());
  onSessionInvalidated(() => { cancelRecompute(); clearPlanPreferences(); });
  onSessionInvalidated(() => promptQueue?.interrupt());
  onSessionInvalidated(() => mediaQueue?.interrupt());
  registerPersonalAvatarIpc();
  registerSettingsAndAuthIpc();
  // Report routing only. Never expose credentials or issue billable test requests.
  secureHandle("settings:creation-access", () => ({
    text: currentProviderName(),
    minimax: hasMiniMaxKey(),
  }));

  // ---- 对话 ----
  secureHandle("chat:auto-archive", async (_e, sessionId: string) => {
    if (isGenerating()) return null;
    const snapshot = await checkChatMemory(sessionId);
    return { count: snapshot.memory.archives.length, lastAt: snapshot.memory.archives.at(-1)?.createdAt };
  });
  secureHandle("chat:memory", (_e, sessionId: string) => readChatMemory(sessionId, true));
  secureHandle("chat:archive", (_e, sessionId: string) => {
    if (isGenerating()) throw new Error("回复完成后再归档，当前对话不会被打断");
    return checkChatMemory(sessionId, true);
  });
  secureHandle("chat:update-memory", (_e, sessionId: string, command: import("@gravity/core").MemoryCommand) => {
    if (isGenerating()) throw new Error("回复完成后再修改归档");
    // renderer 只能改设置、修正或删除，冻结归档范围由主进程读取权威快照。
    if (!command || !["configure", "correct", "delete"].includes(command.kind)) throw new Error("归档操作不合法");
    return mutateChatMemory(sessionId, command);
  });
  secureHandle("chat:start-line", async (_e, line: Line) => {
    const result = await startLine(line);
    emitToRenderer("chat:event", { type: "state-changed", chatReset: true });
    return result;
  });
  secureHandle("chat:send", (_e, text: string, attachments?: ChatAttachment[], viewContext?: unknown) => {
    // 上下文来自渲染层,而它会进提示词和数据库 —— 过一遍 sanitize(不合法的整条丢掉,
    // 不做部分修复:半个上下文比没有更难查,见 core/chat-context.ts)
    void runSessionWork(() => sendMessage(text, attachments, sanitizeViewContext(viewContext), () => {
      if (hasActiveGenerations() || mediaQueue?.hasRunning() || promptQueue?.hasRunning()) throw new Error("请先停止当前素材生成，再新建工作空间");
    }));
    return { accepted: true };
  });
  /** P2-3:弹文本文件选择器,把文件复制到 userData/attachments/<profileId>/ 后返回元数据。
   * MVP 范围:仅文本文件(.txt/.md/.json/.csv/.log/.ts/.js/.py/.yaml 等),图片暂不支持(LLM 无 vision 通道)。 */
  secureHandle("chat:pick-attachments", async (): Promise<ChatAttachment[]> => {
    const res = await dialog.showOpenDialog({
      title: "选择要附加的文本文件",
      properties: ["openFile", "multiSelections"],
      filters: [
        {
          name: "文本文件",
          extensions: ["txt", "md", "json", "csv", "log", "ts", "tsx", "js", "jsx", "py", "yaml", "yml", "xml", "html", "css"],
        },
        { name: "所有文件", extensions: ["*"] },
      ],
    });
    if (res.canceled || !res.filePaths.length) return [];
    // 与 assets 同级目录隔离,语义上是「临时附件」而非「素材库」
    const profileId = getActiveProfileId() ?? "_orphan";
    const dir = join(app.getPath("userData"), "attachments", profileId);
    mkdirSync(dir, { recursive: true });
    const out: ChatAttachment[] = [];
    for (const src of res.filePaths) {
      const id = genId("att");
      const ext = extname(src).toLowerCase().replace(/^\./, "");
      const dest = join(dir, `${id}.${ext}`);
      copyFileSync(src, dest);
      const size = statSync(dest).size;
      out.push({ id, name: basename(src), size, ext, filePath: dest });
    }
    return out;
  });
  secureHandle("chat:pick-media", async (): Promise<ChatAttachment[]> => {
    const profileId = getActiveProfileId();
    if (!profileId) throw new Error("请先选择工作空间，再添加参考。");
    const result = await dialog.showOpenDialog({ title: "添加参考图片或视频", properties: ["openFile", "multiSelections"], filters: [{ name: "图片或视频", extensions: CHAT_MEDIA_EXTENSIONS }] });
    if (result.canceled || !result.filePaths.length) return [];
    if (getActiveProfileId() !== profileId) throw new Error("工作空间已切换，请在当前工作空间重新添加参考。");
    return copyChatMedia(result.filePaths, join(app.getPath("userData"), "attachments", profileId));
  });
  secureHandle("chat:cancel", () => cancelCurrent());
  /** P2-5:弹保存对话框,把渲染层构造好的 Markdown 写到磁盘。用户取消返回 null。 */
  secureHandle(
    "chat:export-markdown",
    (_e, payload: { defaultName: string; content: string }): string | null => {
      const res = dialog.showSaveDialogSync({
        title: "导出 Markdown",
        defaultPath: payload.defaultName,
        filters: [{ name: "Markdown", extensions: ["md"] }],
      });
      if (!res) return null;
      writeFileSync(res, payload.content, "utf-8");
      return res;
    },
  );
  secureHandle('chat:accept-content-handoff', (_e, sessionId:string, messageId:string) => {
    if(isGenerating())throw new Error('请等待当前回复完成，再带入作品');
    return trackGeneration(acceptContentHandoff)(sessionId,messageId);
  });
  secureHandle("chat:is-generating", () => isGenerating());
  secureHandle("chat:history", () => getHistory());
  secureHandle("chat:list-sessions", () => listSessions());
  secureHandle("chat:new-session", () => newSession());
  secureHandle("chat:switch-session", async (_e, sessionId: string) => {
    await switchSession(sessionId);
    return { ok: true };
  });
  secureHandle("chat:delete-session", async (_e, sessionId: string) => {
    // 评审 #177:与 newSession 同守卫,生成中拒绝删除(防止 sendMessage 主循环
    // 写到已删除的 sessionId → 产生孤儿 messages)
    if (isGenerating()) throw new Error("agent 正在生成,稍后再试");
    await deleteSession(sessionId);
    return { ok: true };
  });

  // ---- 工作台 ----
  secureHandle("workbench:state", () => workbenchState());
  setGuideMediaReader(profileId=>mediaQueue?.list(profileId)??[]);
  secureHandle('workbench:guide',(_e,request)=>readWorkbenchGuide(request));
  secureHandle('workbench:create-account-task',(_e,request)=>trackGeneration(createAccountTask)(request));
  secureHandle('account-coach:state',async(_e,profileId)=>({...await readAccountCoach(profileId),automation:readAccountAutomation()}));
  secureHandle('account-coach:automation',(_e,profileId,command)=>controlAccountAutomation(profileId,command));
  secureHandle('account-coach:run',(_e,request)=>trackGeneration(runAccountCoach)(request));
  secureHandle('account-coach:knowledge',(_e,request)=>saveAccountKnowledge(request));
  secureHandle('account-coach:step',(_e,profileId,step)=>completeAccountJourneyStep(profileId,step));

  secureHandle("workbench:update-profile", async (_e, fields: Record<string, unknown>) => {
    const profile = await getActiveProfile();
    if (!profile) throw new Error("没有可编辑的档案");
    const updated = { ...profile, ...fields, kind: profile.kind, id: profile.id, updatedAt: Date.now() } as Profile;
    await saveProfile(updated);
    emitToRenderer("chat:event", { type: "state-changed" });
    return workbenchState();
  });

  secureHandle("workbench:reset", async () => {
    await resetWorkbench();
    emitToRenderer("chat:event", { type: "state-changed", chatReset: true });
    return workbenchState();
  });

  secureHandle("workbench:confirm-strategy", async (_e, expectedId?:string) => {
    const profile = await getActiveProfile();
    const strategy = profile ? await getLatestStrategy(profile.id) : null;
    if (!strategy) throw new Error("没有可确认的策略");
    if(expectedId!==undefined&&strategy.id!==expectedId)throw new Error("策略已更新，请重新查看后确认");
    await confirmStrategy(strategy.id);
    emitToRenderer("chat:event", { type: "state-changed" });
    return workbenchState();
  });
  /** 编辑已存在策略(评审 §3 段"策略可改")。body 是完整 Strategy 对象(覆盖式保存),
   *  confirmedAt 由服务端保留(编辑不改"已确认"状态)。
   *  返回新 workbench state,渲染层用 apply() 直接更新。 */
  secureHandle("workbench:update-strategy", async (_e, payload) => {
    const { id, strategy } = payload as { id: string; strategy: import("@gravity/core").Strategy };
    if (!id || !strategy) throw new Error("参数不合法:需要 id + strategy");
    await updateStrategy(id, strategy);
    emitToRenderer("chat:event", { type: "state-changed" });
    return workbenchState();
  });

  // ---- Stale 检测 + 重算(评审 #XXX)----
  // 档案 / 诊断 改动后,strategy / plan 不会自动重算;UI 据此在
  // GrowthStrategy / CalendarPage / PlanBoard 顶部显示过期 banner + 重算按钮。
  // 重算走 fire-and-forget:IPC 立即返 { started: true },工作后台跑 + 通过
  // recompute-status-changed 事件同步进度(全局 RecomputeIndicator 显示)。
  secureHandle("workbench:stale-info", async (): Promise<StaleFlags> => {
    const profile = await getActiveProfile();
    const diagnosis = profile ? await getLatestDiagnosis(profile.id) : null;
    const strategy = profile ? await getLatestStrategy(profile.id) : null;
    const plan = strategy ? await getLatestPlan(strategy.id) : null;
    return computeStaleness({ profile, diagnosis, strategy, plan });
  });

  secureHandle("workbench:recompute-status", () => getRecomputeStatus());

  secureHandle("workbench:recompute-strategy", () => {
    if (!beginRecompute("strategy")) return { started: true };
    const signal = recomputeSignal();
    void runSessionWork(async () => {
      try {
        const profile = await getActiveProfile();
        if (!hasRealProfile(profile)) throw new Error("请先在聊天中完善基础资料，再生成策略");

        const provider = currentProvider();
        if (profile.kind === "product") {
          const diagnosis = await getLatestDiagnosis(profile.id);
          if (!diagnosis) throw new Error("产品档案请先完成诊断");
          // 评论洞察:让选题方向回应读者真在问的事(docs/28 §3)。没有评论时
          // buildActiveProfileCommentInsight 返 null,策略生成与从前完全一致。
          const insight = await buildActiveProfileCommentInsight();
          const draft = await draftProductStrategy(
            provider,
            profile,
            {
              readiness: diagnosis.readiness,
              summary: diagnosis.summary,
              issues: diagnosis.issues,
            },
            signal,
            insight ?? undefined,
          );
          const strategy: ProductStrategy = {
            kind: "product",
            id: genId("strat"),
            profileId: profile.id,
            positioning: draft.positioning,
            personas: draft.personas,
            sellingPoints: draft.sellingPoints,
            channelPriority: draft.channelPriority,
            goals30d: draft.goals30d,
            topicDirections: draft.topicDirections,
            cadence: draft.cadence,
            // 记下这次参考了什么 —— 用户要能看出选题方向是从哪儿来的
            commentEvidence: insight
              ? { commentCount: insight.commentCount, topics: insight.topics.map((t) => t.topic) }
              : undefined,
            createdAt: Date.now(),
          };
          if ((await getActiveProfile())?.id !== profile.id) throw new Error("工作空间已切换，未保存策略");
          signal.throwIfAborted(); assertSessionWork();
          await saveStrategy(strategy);
        } else {
          // B 线:与对话页「选定赛道」走**同一个** draftPositioning(原先这里直接抛
          // 「B 线策略重排暂未实现」,用户点重生成只会拿到一句无从下手的错误)。
          //
          // 重算**沿用当前赛道**:重算的语义是「拿最新的档案 / 诊断把同一件事重做一遍」,
          // 不是换赛道;换赛道是产品决策,该回对话页(那里有诊断给的赛道推荐可选)。
          const current = await getLatestStrategy(profile.id);
          if (!current || current.kind !== "personal") {
            throw new Error("还没有账号定位方案,请回对话页选定赛道后再重算");
          }
          const draft = await draftPositioning(provider, profile, current.trackName, current.trackId, signal);
          const strategy: PersonalStrategy = {
            kind: "personal",
            id: genId("strat"),
            profileId: profile.id,
            trackId: current.trackId,
            trackName: current.trackName,
            persona: draft.persona,
            differentiation: draft.differentiation,
            benchmarks: draft.benchmarks,
            contentPillars: draft.contentPillars,
            channelPriority: draft.channelPriority,
            goals30d: draft.goals30d,
            cadence: draft.cadence,
            createdAt: Date.now(),
          };
          if ((await getActiveProfile())?.id !== profile.id) throw new Error("工作空间已切换，未保存策略");
          signal.throwIfAborted(); assertSessionWork();
          await saveStrategy(strategy);
        }
        emitToRenderer("chat:event", { type: "state-changed" });
        finishRecompute(signal, null);
      } catch (err) {
        finishRecompute(signal, {
          kind: "strategy",
          status: "error",
          error: sanitizeAndLog(err, "workbench:recompute-strategy"),
        });
      }
    });
    return { started: true };
  });

  secureHandle("plan:preferences:get", () => pendingPlanPreferences());
  secureHandle("plan:preferences:answer", async (_e, id: string, value: unknown) => {
    const profile = await getActiveProfile();
    answerPlanPreferences(id, profile?.id ?? "", value);
  });

  secureHandle("workbench:recompute-plan", (_e, discussion?: {profileId: string; instructions: string}) => {
    if (discussion !== undefined && (!discussion || typeof discussion.profileId !== 'string' || !discussion.profileId || discussion.profileId.length > 200 || typeof discussion.instructions !== 'string' || discussion.instructions.length > 12000)) throw new Error('计划讨论内容无效，请重新打开创建入口');
    if (!beginRecompute("plan")) return { started: true };
    const signal = recomputeSignal();
    void runSessionWork(async () => {
      try {
        const profile = await getActiveProfile();
        if (!hasRealProfile(profile)) throw new Error("请先在聊天中完善基础资料，再生成计划");
        if (discussion && discussion.profileId !== profile.id) throw new Error('工作空间已切换，请在当前空间重新创建计划');
        const strategy = await getLatestStrategy(profile.id);
        if (!strategy) throw new Error("请先生成并确认策略");
        if (!strategy.confirmedAt) throw new Error("请先在工作台核对并确认推广方向");

        const provider = currentProvider();
        const now = new Date();
        const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
        const conversation = discussion?.instructions.trim();
        const initial = conversation ? await summarizePlanDiscussion(provider, conversation, signal, today) : undefined;
        if ((await getActiveProfile())?.id !== profile.id) throw new Error('工作空间已切换，未带入原讨论');
        const existing = await getActivePlanBundle();
        const suggestedStart = nextPlanWeekStart(today, existing?.tasks ?? []);
        const preferences = await requestPlanPreferences(profile.id, profile.name, signal, conversation, initial, suggestedStart);
        if (!preferences) { finishRecompute(signal, null); return; }
        if ((await getActiveProfile())?.id !== profile.id) throw new Error("工作空间已切换，请重新生成");
        const startDate = preferences.startDate ?? suggestedStart;
        const draft = await draftPlan(provider, profile, strategy, startDate, signal, preferences, await weeklyPlanEvidence(profile.id));
        if ((await getActiveProfile())?.id !== profile.id) throw new Error("工作空间已切换，未保存计划");
        if (!draft.tasks.length) throw new Error("计划生成失败:没有产出任何任务");

        const plan: Plan = {
          id: genId("plan"),
          strategyId: strategy.id,
          profileId: profile.id,
          startDate,
          days: 7,
          rationale: draft.rationale,
          createdAt: Date.now(),
        };
        const tasks: PlanTask[] = draft.tasks.map((t) => ({
          ...t,
          id: genId("task"),
          planId: plan.id,
          status: "todo",
        }));
        signal.throwIfAborted(); assertSessionWork();
        const savedPlan = await saveWeeklyPlan(plan, tasks, signal);
        emitToRenderer("plan:event", { type: "changed", created: { profileId: profile.id, planId: savedPlan.id } });
        finishRecompute(signal, null);
      } catch (err) {
        finishRecompute(signal, {
          kind: "plan",
          status: "error",
          error: sanitizeAndLog(err, "workbench:recompute-plan"),
        });
      }
    });
    return { started: true };
  });

  // ---- 档案(多档案) ----
  secureHandle("profiles:list", () => listProfiles());
  secureHandle("profiles:recoverable", () => recoverableWorkspaces());
  secureHandle("profiles:create", async (_e, input: import("@gravity/core").WorkspaceStartInput) => {
    if (!input || typeof input.requestId !== "string" || !/^[a-zA-Z0-9_-]{8,80}$/.test(input.requestId) || !["product", "personal"].includes(input.line) ||
        (input.recoverySessionId !== undefined && (typeof input.recoverySessionId !== "string" || !input.recoverySessionId || input.recoverySessionId.length > 200))) throw new Error("工作空间创建参数不合法");
    if (isGenerating() || hasActiveGenerations() || mediaQueue?.hasRunning() || promptQueue?.hasRunning()) throw new Error("请先停止当前生成，再新建或恢复工作空间");
    const result = await createWorkspace(input);
    emitToRenderer("chat:event", { type: "state-changed", chatReset: true });
    return { profileId: result.profile.id, sessionId: result.session.id };
  });
  secureHandle("profiles:create-demo", () => { if((hasActiveGenerations() || mediaQueue?.hasRunning() || promptQueue?.hasRunning()))throw new Error("请等待当前素材生成完成后创建工作空间");return createDemoWorkspace(); });

  secureHandle("profiles:switch", async (_e, profileId: string) => {
    if ((hasActiveGenerations() || mediaQueue?.hasRunning() || promptQueue?.hasRunning())) throw new Error("当前素材仍在生成。可切换页面；切换工作空间请先暂停队列并等当前项完成。");
    // 守卫:运行中切档会让旧档案的 sendMessage 工具调用落到新档案(sendMessage
    // 在 try 内,prevents 卡死,但 runToolWithEvents 内的 savePlan / saveContent
    // 仍按 getActiveProfileId() 解析);故切档前主动检查(PR #114 🟠 #1)
    if (isGenerating()) {
      throw new Error("生成进行中,请先停止再切档案");
    }
    await switchProfile(profileId);
    // 写入完成即成功；刷新由唯一的状态订阅点处理，不能用后续读取失败否定已完成的切换。
    emitToRenderer("chat:event", { type: "state-changed", chatReset: true });
    return { ok: true, profileId };
  });

  /** 归档档案(M2 软删):ProfileSwitcher 下拉 Trash 按钮触发的「移到回收站」动作。
   * 与旧的 profiles:delete 等价语义(用户可见的不再是「立即删除」而是「归档」),
   * 实际只置 deleted_at,15 天后由启动时清理任务硬删。 */
  secureHandle("profiles:archive", async (_e, profileId: string) => {
    if(profileId===getActiveProfileId() && (hasActiveGenerations() || mediaQueue?.hasRunning() || promptQueue?.hasRunning()))throw new Error("当前项仍在生成，请暂停队列并等待当前项完成");
    if (isGenerating()) {
      throw new Error("生成进行中,请先停止再归档档案");
    }
    await archiveProfile(profileId);
    emitToRenderer("chat:event", { type: "state-changed" });
    return workbenchState();
  });
  /** 兼容旧 IPC 名:语义已变更为归档(软删)。 */
  secureHandle("profiles:delete", async (_e, profileId: string) => {
    if(profileId===getActiveProfileId() && (hasActiveGenerations() || mediaQueue?.hasRunning() || promptQueue?.hasRunning()))throw new Error("当前项仍在生成，请暂停队列并等待当前项完成");
    if (isGenerating()) {
      throw new Error("生成进行中,请先停止再归档档案");
    }
    await archiveProfile(profileId);
    emitToRenderer("chat:event", { type: "state-changed" });
    return workbenchState();
  });
  /** 列出归档中的档案(回收站 UI):按 deleted_at 倒序 */
  secureHandle("profiles:list-archived", () => listArchivedProfiles());
  /** 还原归档档案:清 deleted_at,数据原样回来 */
  secureHandle("profiles:restore", async (_e, profileId: string) => {
    await restoreProfile(profileId);
    emitToRenderer("chat:event", { type: "state-changed" });
    return workbenchState();
  });
  /** 永久清除档案:回收站「永久删除」按钮;绕过 15 天保留期 */
  secureHandle("profiles:purge", async (_e, profileId: string) => {
    if(profileId===getActiveProfileId() && (hasActiveGenerations() || mediaQueue?.hasRunning() || promptQueue?.hasRunning()))throw new Error("当前项仍在生成，请暂停队列并等待当前项完成");
    await purgeProfile(profileId);
    emitToRenderer("chat:event", { type: "state-changed" });
    return workbenchState();
  });
  /** 档案重命名:专用于 ProfileSwitcher 下拉里改任意档案(包括非活跃)。
   * 与 workbench:update-profile 区别:后者只改活跃档案,且会被强写 active id。 */
  secureHandle("profiles:rename", async (_e, profileId: string, name: string) => {
    const trimmed = name.trim().slice(0, 50);
    if (!trimmed) throw new Error("档案名不能为空");
    const all = await listProfiles();
    const target = all.find((p) => p.id === profileId);
    if (!target) throw new Error("档案不存在");
    const updated = { ...target, name: trimmed, updatedAt: Date.now() } as typeof target;
    await saveProfile(updated);
    emitToRenderer("chat:event", { type: "state-changed" });
    return workbenchState();
  });

  secureHandle("profiles:discard-draft", async () => {
    if((hasActiveGenerations() || mediaQueue?.hasRunning() || promptQueue?.hasRunning()))throw new Error("请等待当前素材生成完成后再重建工作空间");
    await discardUnconfirmedStrategy();
    emitToRenderer("chat:event", { type: "state-changed" });
    return workbenchState();
  });

  // URL marketing reuses the current plan, provider, media queue and publish review.
  const marketingLocks = new Set<string>();
  async function marketingContext(taskId: string, kind: import('./media/video/marketingVideo').MarketingKind = 'video') {
    const profileId = getActiveProfileId();
    const task = await getPlanTask(taskId);
    if (!profileId || !task || (kind === 'video' ? task.format !== 'video_script' : task.format === 'video_script')) throw new Error('请选择当前工作空间中对应类型的任务');
    const issue = await draftTaskError(task);
    if (issue) throw new Error(issue);
    const content = task.contentId ? await getContent(task.contentId) : null;
    if (task.contentId && (!content || content.taskId !== task.id)) throw new Error('任务内容已变化，请重新打开');
    assertSessionWork();
    if (profileId !== getActiveProfileId()) throw new Error('工作空间已切换');
    const profile=await getActiveProfile();
    if(profile?.id!==profileId)throw Error("工作空间已切换");
    return { profileId, profile, task, content };
  }
  secureHandle('marketing:research', (_e, url: string) => trackGeneration(async () => {
    const profileId = getActiveProfileId();
    if (!profileId) throw new Error('请先选择工作空间');
    const result = await researchProduct(validateProductUrl(url));
    assertSessionWork();
    if (getActiveProfileId() !== profileId) throw new Error('工作空间已切换，请重新读取网址');
    return result;
  })());
  secureHandle('marketing:generate', (_e, input: import('./media/video/marketingVideo').MarketingVideoInput) => trackGeneration(async () => {
    validateMarketingInput(input);
    if (!hasRealProvider()) throw new Error(NO_PROVIDER_MSG);
    const before = await marketingContext(input.taskId, input.kind);
    const lock = `${before.profileId}:${input.taskId}`;
    if (marketingLocks.has(lock)) throw new Error('正在准备营销方案，请稍候');
    if ((before.content?.variants.length ?? 0) > 17) throw new Error('当前任务方案过多，请另建任务后继续');
    marketingLocks.add(lock);
    try {
      const drafts = await generateMarketingVariants(currentProvider(), before.task, input, before.profile);
      const variants = await reviewComplianceVariants(currentProvider(), drafts.map(draft => ({ ...draft, id: genId('marketing'), ...(input.kind === 'copy' ? {} : { mediaKind: input.kind === 'image' ? 'images' as const : 'video' as const }), notes: `${draft.notes}\n来源：${input.url}` })), before.task.channel);
      const after = await marketingContext(input.taskId, input.kind);
      if (before.profile.updatedAt !== after.profile.updatedAt || before.profileId !== after.profileId || before.task.contentId !== after.task.contentId || JSON.stringify(before.content) !== JSON.stringify(after.content)) throw new Error('内容在生成期间已变化，请重新生成；已有内容未覆盖');
      const content: GeneratedContent = before.content ? { ...before.content, variants: [...before.content.variants, ...variants] } : {
        id: genId('cont'), taskId: before.task.id, channel: before.task.channel, format: before.task.format, variants, usedAssetIds: [], createdAt: Date.now(),
      };
      if (before.content) await updateContent(content.id, { variants: content.variants, expectedRevision: before.content.revision });
      else await saveContent(content);
      assertSessionWork();
      if (getActiveProfileId() !== before.profileId) throw new Error('工作空间已切换，请回原任务查看已保存的方案');
      await setTaskStatus(before.task.id, 'review', content.id);
      emitToRenderer('plan:event', { type: 'changed' });
      return await getContent(content.id) ?? content;
    } finally { marketingLocks.delete(lock); }
  })());
  secureHandle('marketing:select', (_e, jobId: string) => trackGeneration(async () => {
    const profileId = getActiveProfileId();
    const job = profileId ? mediaQueue?.list(profileId).find(item => item.id === jobId) : undefined;
    const page = job && job.pages[0];
    const imageJob = job?.scope === 'marketing:image' && job.kind === 'image';
    if (!job || (!imageJob && (job.scope !== 'marketing' || job.kind !== 'explain')) || job.pages.length !== 1 || page?.state !== 'succeeded' || !page.result?.assetId || page.result.placeholder) throw new Error('请选择已完成的真实营销素材');
    const { task, content } = await marketingContext(job.taskId, imageJob ? 'image' : 'video');
    const variant = content?.variants.find(item => item.id === job.variantId);
    if (!content || !variant || (imageJob ? variant.coverIdea !== page.input.prompt : variant.body !== page.input.script || variant.title !== page.input.title)) throw new Error('方案已修改，请重新制作对应作品后选用');
    const assets = await listAssets();
    const selected = assets.find(asset => asset.id === page.result!.assetId && asset.taskId === task.id && asset.tags?.includes(`media-job:${job.id}`));
    if (!selected || selected.type !== (imageJob ? 'image' : 'video')) throw new Error('素材已移除，请重新生成');
    await checkedAssetPath(join(app.getPath('userData'), 'assets', profileId!), selected.filePath);
    const current = await marketingContext(task.id, imageJob ? 'image' : 'video');
    if (profileId !== getActiveProfileId() || JSON.stringify(current.content) !== JSON.stringify(content)) throw new Error('内容已变化，请重新选择成片');
    await updateContent(content.id, { variants: [variant, ...content.variants.filter(item => item.id !== variant.id)], usedAssetIds: [...content.usedAssetIds.filter(id => assets.some(asset => asset.id === id && asset.type !== (imageJob ? 'image' : 'video'))), selected.id], expectedRevision: content.revision });
    emitToRenderer('plan:event', { type: 'changed' });
    return { taskId: task.id, filePath: selected.filePath };
  })());

  secureHandle('marketing:select-copy', (_e, input: { taskId: string; variantId: string }) => trackGeneration(async () => {
    const { content } = await marketingContext(input?.taskId, 'copy');
    const variant = content?.variants.find(item => item.id === input.variantId && item.notes?.startsWith('网址营销文案'));
    if (!content || !variant) throw new Error('请选择已保存的文案方案');
    await updateContent(content.id, { variants: [variant, ...content.variants.filter(item => item.id !== variant.id)], expectedRevision: content.revision });
    emitToRenderer('plan:event', { type: 'changed' });
    return { taskId: input.taskId };
  })());

  // ---- 计划与内容 ----
  secureHandle("plan:get", () => getActivePlanBundle());
  secureHandle('creation:rename',(_e,id:string,title:string)=>runSessionWork(()=>renameIndependentCreation(id,title)));
  secureHandle('creation:delete',(_e,ids:string[])=>runSessionWork(()=>deleteIndependentCreations(ids)));
  secureHandle('creation:list', () => listIndependentCreations());
  secureHandle('creation:tasks', () => getCreativeTasks());
  secureHandle('creation:create', (_e,input) => runSessionWork(() => createIndependentCreation(input)));

  // §3 M2 段(Plan F Phase 5):ContentWorkshop 选 task 后,根据 plan_task(topic/angle/goal/channel)
  // 生成 image / video prompt 字符串。复用已有 createLLMProvider(deepseek | mock)路径;
  // 无 deepseek BYOK key 时走 mockRun 模板拼接(0 成本 0 latency)。
  // 主体逻辑抽到 planGeneratePrompt.ts(纯函数,便于单测)。
  const executePrompt = trackGeneration(async (payload: PromptInput): Promise<PromptOutput> => {
      try {
        if (payload?.kind !== "image" && payload?.kind !== "video") return { ok: false, error: "不认识的生成类型" };
        if (payload.imagePurpose !== undefined && (payload.kind !== "image" || !["cover", "illustration"].includes(payload.imagePurpose))) return { ok: false, error: "请选择封面或插图" };
        if (payload.imageConcept !== undefined && (typeof payload.imageConcept !== "string" || payload.imageConcept.length > 50000)) return { ok: false, error: "已有构思不合法或过长" };
        if (payload.imageQuality !== undefined && !['quick','standard'].includes(payload.imageQuality)) return {ok:false,error:'图片质量档位无效'};
        if (payload.imageModelId !== undefined && !toImageModelId(payload.imageModelId)) return {ok:false,error:'不认识的图片模型'};
        if (payload.imageAspectRatio !== undefined && !['1:1','4:3','16:9','9:16'].includes(payload.imageAspectRatio)) return {ok:false,error:'图片画幅无效'};
        if (payload.imageReferenceId !== undefined && typeof payload.imageReferenceId!=='string') return {ok:false,error:'参考图无效'};
        if (payload.imageContext !== undefined && (typeof payload.imageContext !== "string" || payload.imageContext.length > 50000)) return {ok:false,error:"整组参考上下文过长或无效"};
        if (payload.imageStyle && !(IMAGE_STYLES as string[]).includes(payload.imageStyle)) return { ok: false, error: "不认识的图片画风" };
        if (payload.imageBrief && (payload.kind !== "image" || typeof payload.imageBrief.label !== "string" || !payload.imageBrief.label.trim() || payload.imageBrief.label.length > 1000 || typeof payload.imageBrief.sourceText !== "string" || payload.imageBrief.sourceText.length > 50000)) return { ok: false, error: "正文配图说明不完整或过长" };
        if (payload.videoDurationSec !== undefined && (!Number.isInteger(payload.videoDurationSec) || payload.videoDurationSec < 4 || payload.videoDurationSec > 15)) return { ok: false, error: "视频时长不在支持范围内" };
        if (payload.videoModelId && !toVideoModelId(payload.videoModelId)) return { ok: false, error: "不认识的视频模型" };
        if(payload.kind==='image'&&payload.imageConcept?.trim())await nameIndependentCreationFromIntent(payload.taskId,payload.imageConcept);
        const task = await getPlanTask(payload.taskId);
        if (!task) return { ok: false, error: "找不到该任务" };
        if (payload.kind === "video") await resolveVideoSource(payload.taskId, getPlanTask, getContent);
        const profile = await getActiveProfile();
        if (!profile) return { ok: false, error: "没有活跃档案" };
        const sourceText = await taskPromptSource(task, payload.variantId, getContent);
        const sourceContent = payload.imagePurpose === "cover" && !payload.imageConcept && task.contentId ? await getContent(task.contentId) : null;
        const imageConcept = payload.imageConcept ?? (payload.variantId ? sourceContent?.variants.find(v => v.id === payload.variantId) : sourceContent?.variants[0])?.coverIdea;
        // provider 由 planGeneratePrompt 内部走 llmProvider 的统一入口取(代理优先、
        // 不可用回退自有 Key);这里不再自己传 Key —— 2026-09-21 修掉最后一个漏网的调用点
        const creativeContext = creativeIntentContext(await listAssets(),profile.id,task.id);
        const result = await generatePromptForTask({
          creativeContext,
          task: payload.imageBrief && payload.imagePurpose !== "cover" ? { ...task, angle: `${task.angle}\n仅为正文素材位置“${payload.imageBrief.label}”设计一张配图，必须直接解释该位置的观点，不制作整篇文章封面或其他素材位置。` } : task, profile, kind: payload.kind,
          imageStyle: payload.imageStyle as ImageStyle | undefined,
          imageCount: payload.imageCount,
          imagePurpose: payload.imagePurpose,
          imageConcept,
          imageContext: payload.imageContext,
          imageQuality: payload.imageQuality,
          imageModelId: payload.kind === 'image' ? routeImageGeneration({
            quality: payload.imageQuality, modelId: payload.imageModelId, style: payload.imageStyle,
          }).modelId : undefined,
          imageAspectRatio: payload.imageAspectRatio,
          imageReferenceAvailable: payload.kind==='image'&&!!payload.imageReferenceId&&!!imageReferenceData(payload.imageReferenceId,profile.id),
          completedPrompts: payload.completedPrompts,
          videoDurationSec: payload.videoDurationSec,
          videoModelId: toVideoModelId(payload.videoModelId),
          sourceText: payload.imageBrief?.sourceText ?? sourceText,
        });
        assertSessionWork();
        if (creativeIntentContext(await listAssets(),profile.id,task.id)!==creativeContext) return {ok:false,error:'创作想法在规划期间已更新，请按最新要求重新生成；原描述已保留'};
        return result;
      } catch (err) {
        return { ok: false, error: sanitizeAndLog(err, "content:generate") };
      }
    });
  secureHandle("plan:generate-prompt", (_e,payload:PromptInput)=>executePrompt(payload));

  const validatePromptTask = async (taskId:string,variantId:string) => {
    const task=(await getCreativeTasks()).find(t=>t.id===taskId);
    if(!task||['published','skipped','generating'].includes(task.status))throw Error('请选择当前计划中可编辑的任务');
    const content=task.contentId?await getContent(task.contentId):null;
    return resolvePromptVariant(task,content,variantId) ?? 'default';
  };
  const createVideoScript=trackGeneration(async (request:VideoScriptRequest)=>{
    validateVideoScriptRequest(request);
    if(!hasRealProvider())throw new Error(NO_PROVIDER_MSG);
    const variantId=await validatePromptTask(request.taskId,request.variantId??'default');
    const task=await resolveVideoSource(request.taskId,getPlanTask,getContent);
    if(!task)throw new Error('请选择视频任务');
    const source=await taskPromptSource(task,variantId,getContent);
    const profileId=getActiveProfileId();
    if(!profileId)throw Error('请选择工作空间');
    const creativeContext=creativeIntentContext(await listAssets(),profileId,task.id);
    const draft=await generateVideoScript(currentProvider(),task,source,request,creativeContext);
    assertSessionWork();
    if(getActiveProfileId()!==profileId||creativeIntentContext(await listAssets(),profileId,task.id)!==creativeContext)throw Error('创作想法在生成期间已更新，请按最新要求重新生成；原草稿已保留');
    await validatePromptTask(request.taskId,variantId);
    const current=await getPlanTask(request.taskId);
    if(!current||current.contentId!==task.contentId||await taskPromptSource(current,variantId,getContent)!==source)throw new Error('文案在生成期间发生变化，请重新生成；原草稿已保留');
    return {draft,variantId};
  });
  secureHandle('video:generate-script',(_e,request:VideoScriptRequest)=>createVideoScript(request));
  promptQueue = new PromptQueue({file:join(app.getPath('userData'),'prompt-jobs.json'),profile:getActiveProfileId,execute:executePrompt,changed:()=>emitToRenderer('prompt-jobs:changed',{})});
  secureHandle('prompt-jobs:list',()=>{const p=getActiveProfileId();return p?promptQueue!.list(p):[];});
  secureHandle('prompt-jobs:start',async(_e,r:PromptRequest)=>{const p=getActiveProfileId();if(!p)throw Error('没有工作空间');if(!Array.isArray(r?.pages)||r.pages.some(page=>page?.input?.variantId!==r.variantId))throw Error('优化参数无效');const variantId=await validatePromptTask(r?.taskId,r?.variantId);return {id:promptQueue!.start(p,{...r,variantId,pages:r.pages.map(page=>({...page,input:{...page.input,variantId}}))}).id};});
  secureHandle('prompt-jobs:resume',async(_e,id:string)=>{const p=getActiveProfileId();if(!p)throw Error('没有工作空间');const job=promptQueue!.list(p).find(j=>j.id===id);if(!job)throw Error('找不到优化任务');const variantId=await validatePromptTask(job.taskId,job.variantId);promptQueue!.resume(p,id,variantId);});
  secureHandle('prompt-jobs:cancel',(_e,id:string)=>{const p=getActiveProfileId();if(p)promptQueue!.cancel(p,id);});

  secureHandle("plan:update-task-status", async (_e, payload: { taskId: string; status: TaskStatus }) => {
    await setTaskStatus(payload.taskId, payload.status);
    emitToRenderer("plan:event", { type: "changed" });
    return true;
  });
  secureHandle("plan:repair-legacy-answer", async (_e, taskId: string) => {
    if (typeof taskId !== "string" || !taskId.trim()) throw new Error("任务编号不合法");
    const result = await repairLegacyZhihuAnswer(taskId);
    emitToRenderer("plan:event", { type: "changed" });
    return result;
  });
  setTaskManagementActivityReader((profileId, taskId) =>
    [...(mediaQueue?.list(profileId) ?? []), ...(promptQueue?.list(profileId) ?? [])].some(job => job.taskId === taskId &&
      (['queued', 'running'].includes(job.state) || job.pages.some(page => page.state === 'running'))));
  const proposeTask = trackGeneration(proposeReplacementTask);
  secureHandle('plan:propose-replacement', (_e, taskId: string, revision: string, preference?: string) => {
    if (hasActiveGenerations()) throw Error('请等待当前制作结束后再换题');
    return proposeTask(taskId, revision, preference);
  });
  secureHandle('plan:manage-task', (_e, input) => {
    if (hasActiveGenerations()) throw Error('请等待当前制作结束后再操作任务');
    return runSessionWork(() => manageSingleTask(input));
  });
  secureHandle('plan:revise-task', (_e, input: unknown) => {
    if (hasActiveGenerations()) throw Error('请等待当前制作结束后再修改任务');
    return runSessionWork(() => reviseSingleTask(input));
  });
  secureHandle("plan:add-task", async (_e, input: Pick<PlanTask, "date" | "channel" | "format" | "topic" | "angle" | "goal">) => {
    const task = await addPlanTask(input);
    emitToRenderer("plan:event", { type: "changed" });
    return task;
  });
  /** 评审 §3 段"清理任务":清空某计划的所有任务,plan 本身保留可重生成。
   *  body 是 planId,返 { ok, deleted }。
   *  跨档案保护由 localRepo.clearPlanTasks 内部做(校验 plan 属于当前档案)。 */
  secureHandle("plan:clear-tasks", async (_e, planId: string) => {
    if (!planId) throw new Error("缺少 planId");
    const res = await clearPlanTasks(planId);
    emitToRenderer("plan:event", { type: "changed" });
    return res;
  });

  const copyHistory=new ContentHistory(join(app.getPath("userData"),"copy-history.json"));
  secureHandle("content:generation-state", async (_e, taskId: string) => {
    if (!(await getCreativeTasks()).some(task => task.id === taskId)) throw Error('请选择当前计划中的任务');
    return draftRunState(taskId);
  });
  secureHandle("content:stop-generation", (_e, taskId: string) => runSessionWork(async () => {
    const profileId = getActiveProfileId();
    const task = (await getCreativeTasks()).find(task => task.id === taskId);
    if (!task || !profileId || getActiveProfileId() !== profileId) throw Error('请选择当前计划中的任务');
    if (stopDraftRun(taskId)) return {stopping:true};
    if (task.status === 'generating') {
      // 本机没有运行记录的历史任务:草稿确实还在才回到 review,否则回到 todo。
      const restore = await interruptedDraftRestore(task, getContent);
      await setTaskStatus(taskId, restore.status, restore.contentId);
    }
    emitToRenderer('plan:event', {type:'changed'});
    return {stopping:false};
  }));
  secureHandle("content:generate",async(_e,taskId:string,format?:"note"|"video_script",instruction?:string,materialReply?:{question:string;answer:string})=>{
    if (materialReply !== undefined && (!materialReply || typeof materialReply.question !== 'string' || !materialReply.question.trim() || materialReply.question.length > 240 || typeof materialReply.answer !== 'string' || materialReply.answer.length > 2000)) return {ok:false,error:'素材补充格式不正确'};
    if (instruction !== undefined && (typeof instruction !== "string" || instruction.length > 4000)) return { ok: false, error: "文案要求过长或格式不正确" };
    const profileId=getActiveProfileId();
    const task=(await getCreativeTasks()).find(item=>item.id===taskId);
    const previous=task?.contentId?await getContent(task.contentId):null;
    if(profileId && previous && getActiveProfileId()===profileId)copyHistory.capture(profileId,{...previous,taskId},[],"regenerate");
    return generateContentForTask(taskId,{format, askForMaterial:true, materialReply, instruction: instruction?.trim() || undefined});
  });
  secureHandle("content:optimize-variant", async (_e, input: { taskId: string; contentId: string; variantId: string; instruction: string }) => {
    try {
      if (!hasRealProvider()) return { ok: false, error: NO_PROVIDER_MSG };
      const profileId = getActiveProfileId();
      const draft = await optimizeCopy(input, {
        getTask: getPlanTask, getContent, getProfile: getActiveProfile, provider: currentProvider(),
        getCreativeContext: async task => creativeIntentContext(await listAssets(),profileId!,task.id),
        guard: async task => !profileId || profileId !== getActiveProfileId() ? "工作空间已切换，请重新打开任务" : draftTaskError(task),
      });
      return { ok: true, draft };
    } catch (err) { return { ok: false, error: sanitizeAndLog(err, "content:optimize-variant") }; }
  });
  secureHandle("content:rewrite-compliance", async (_e, input: { taskId: string; contentId: string; variantId: string }) => {
    try {
      if (!hasRealProvider()) return { ok: false, error: NO_PROVIDER_MSG };
      const result = await rewriteForCompliance(input, { getTask: getPlanTask, getContent, getProfile: getActiveProfile, update: updateContent, provider: currentProvider() });
      emitToRenderer("plan:event", { type: "changed" });
      return result;
    } catch (err) { return { ok: false, error: sanitizeAndLog(err, "content:rewrite-compliance") }; }
  });

  secureHandle("content:get", (_e, contentId: string) => getContent(contentId));

  secureHandle("content:history",async(_e,contentId:string)=>{
    const profileId=getActiveProfileId();
    const task=(await getCreativeTasks()).find(task=>task.contentId===contentId);
    if(!profileId || !task)return [];
    return copyHistory.list(profileId,contentId,task.id);
  });
  secureHandle("content:update",async(_e,contentId:string,patch:{variants:GeneratedContent["variants"];usedAssetIds?:string[];expectedRevision?:string})=>{
    const profileId=getActiveProfileId();
    const current=await getContent(contentId);
    if(!profileId || !current)throw new Error("内容不存在或工作空间已切换，请重新打开任务");
    const checkedVariants = normalizeVariants(patch.variants);
    if (!checkedVariants.ok) throw new Error(checkedVariants.reason);
    const reviewedVariants = await reviewComplianceVariants(currentProvider(), checkedVariants.value, current.channel);
    const belongsToPlan=(await getCreativeTasks()).some(task=>task.contentId===contentId);
    if(getActiveProfileId()!==profileId)throw new Error("工作空间已切换，请重新打开任务");
    const latestCopy = await getContent(contentId);
    if (!latestCopy || JSON.stringify(latestCopy.variants) !== JSON.stringify(current.variants)) throw new Error("上下文检查期间文案已变化，请重新打开后保存");
    if(belongsToPlan)copyHistory.capture(profileId,current,patch.variants);
    const saved = await updateContent(contentId,{...patch, variants: reviewedVariants});
    emitToRenderer("plan:event",{type:"changed"});
    return {...saved, variants: reviewedVariants};
  });

  secureHandle("content:list", () => listContents());
  secureHandle("content:page", async (_e, options: { query?: string; cursor?: string } = {}) => {
    if (apiBaseUrl()) return apiV1.listContentPage(options);
    const query = (options.query ?? "").trim().toLowerCase();
    const rows = (await listContents()).filter(c => c.variants.some(v => [v.title, v.body, ...v.hashtags].join(" ").toLowerCase().includes(query)));
    const start = Math.max(0, Number(options.cursor) || 0);
    return { contents: rows.slice(start, start + 60), total: rows.length, nextCursor: start + 60 < rows.length ? String(start + 60) : null };
  });
  secureHandle("image:pick-reference", async () => {
    try {
      const profileId = getActiveProfileId();
      if (!profileId) throw new Error("请先选择工作空间");
      const reference = await pickImageReference(profileId);
      if (profileId !== getActiveProfileId()) {
        if (reference) releaseImageReference(reference.id, profileId);
        throw new Error("工作空间已切换，请重新选择参考图");
      }
      return { ok: true, reference };
    } catch (err) { return { ok: false, error: sanitizeAndLog(err, "image:pick-reference") }; }
  });
  secureHandle("image:release-reference", (_event, id: string) => {
    const profileId = getActiveProfileId();
    if (profileId) releaseImageReference(id, profileId);
  });

  /** 硬删除一条生成内容(素材库「生成内容」tab 用)。返 true = 删了,false = 没找到/无权限 */
  secureHandle("content:remove", (_e, contentId: string) => removeContent(contentId));

  /** 一键打包导出套图/成片 + 发布文案.txt 到本地文件夹（Windows/macOS 通用） */
  secureHandle(
    "content:export-bundle",
    async (
      _e,
      payload: {
        title: string;
        copyText?: string;
        mediaItems: Array<{ path: string; label?: string }>;
        openFolder?: boolean;
      },
    ) => {
      const { exportContentBundleToDirectory } = await import("./contentBundleExport");
      const res = await dialog.showOpenDialog({
        title: "选择导出文件夹（将自动创建作品子目录）",
        properties: ["openDirectory", "createDirectory"],
      });
      if (res.canceled || res.filePaths.length === 0) {
        return { canceled: true };
      }
      const profileId = getActiveProfileId() || "default";
      const allowedAssetRoot = join(app.getPath("userData"), "assets", profileId);
      const out = await exportContentBundleToDirectory({
        destRoot: res.filePaths[0],
        allowedAssetRoot,
        title: payload.title || "gravity_post",
        copyText: payload.copyText,
        mediaItems: Array.isArray(payload.mediaItems) ? payload.mediaItems : [],
      });
      if (payload.openFolder !== false) {
        void shell.openPath(out.folderPath);
      }
      return { canceled: false, ...out };
    },
  );

  /** 自由画布送审确认通过：持久化到独立创作任务（status=approved），跨设备/清缓存不回退 */
  secureHandle("content:approve-canvas", async (_e, contentId: string) => {
    const content = await getContent(contentId);
    if (!content) return { ok: false, error: "内容不存在" };
    const profileId = getActiveProfileId() || content.profileId || "default";
    const firstVariant = content.variants[0];
    const title = firstVariant?.title?.trim() || "画布作品";
    const task = await createIndependentCreation({
      profileId,
      topic: title,
      goal: "画布作品已审核通过",
      channel: content.channel,
      format: content.format,
    });
    await setTaskStatus(task.id, "ready", content.id);
    emitToRenderer("plan:event", { type: "changed", taskId: task.id });
    emitToRenderer("chat:event", { type: "state-changed" });
    return { ok: true, taskId: task.id };
  });

  // ---- Image / Video 生成(mock 链路,真 BYOK 等上游 PR 合 main 后替换 provider 内部即可)----
  // 设计:走 mock provider → 写真实到 userData/assets/<profileId>/ → 写 assets 表 + contents 表
  // (双表:assets 给素材库渲染,contents 给 ContentWorkshop「最近生成」列表)
  const executeImage = trackGeneration(async (
      payload: {
        prompt: string;
        card?: ImageCardCopy;
        taskId?: string;
        referenceImageId?: string;
        imagePurpose?: "cover" | "illustration";
        /** 模型(image-01 / image-01-live);不传 = 默认档 */
        quality?: "quick" | "standard";
        modelId?: string;
        aspectRatio?: "1:1" | "3:4" | "4:3" | "16:9" | "9:16";
        /** 画风(用户自选);只有 image-01-live 吃它 */
        style?: string;
      },
      meta?: MediaExecutionContext,
    ): Promise<{ ok: boolean; assetId?: string; contentId?: string; filePath?: string; mimeType?: string; placeholder?: boolean; notice?: string; qualityRejected?: boolean; error?: string }> => {
      try {
        if (!payload?.prompt?.trim()) return { ok: false, error: "prompt 不能为空" };
        const imageProfileId = (await getActiveProfile())?.id ?? null;
        let imageTask = payload.taskId === undefined ? null : await getPlanTask(payload.taskId);
        if (payload.taskId !== undefined && (!imageTask || !(await getCreativeTasks()).some(task => task.id === payload.taskId) || ["published", "skipped", "generating"].includes(imageTask.status))) {
          return { ok: false, error: "来源任务不在当前计划中或已结束，请重新选择任务" };
        }
        if (imageTask) {
          await nameIndependentCreationFromIntent(imageTask.id,payload.prompt);
          imageTask = await getPlanTask(imageTask.id);
          if (!imageTask) throw Error("图片所属任务已不存在");
        }
        if (payload.imagePurpose !== undefined && !["cover", "illustration"].includes(payload.imagePurpose)) return { ok: false, error: "请选择封面或插图" };
        const card = payload.card === undefined ? undefined : validateImageCard(payload.card);
        // 长度在进 provider 之前拦掉:MiniMax 不收超过上限的描述,超了白花一次调用
        // 换来一个含糊的 2013。这里直说超了多少、上限多少。
        if (payload.prompt.length > IMAGE_PROMPT_MAX) {
          return {
            ok: false,
            error: `描述太长了(${payload.prompt.length} 字符,上限 ${IMAGE_PROMPT_MAX})—— 精简一下再生成。`,
          };
        }
        // 画风只收白名单里的值:放行陌生值会让 provider 拿去拼请求体,报回来的是平台侧错误
        const style = (IMAGE_STYLES as string[]).includes(payload.style ?? "")
          ? (payload.style as ImageStyle)
          : undefined;
        if (payload.style && !style) return { ok: false, error: `不认识的画风:${payload.style}` };
        // 模型同理只收白名单;没选就是 undefined,由 provider 落到默认档。
        const routeModel = routeImageGeneration(payload);
        const modelId: ImageModelId | undefined = payload.quality ? routeModel.modelId : toImageModelId(payload.modelId);
        if (payload.modelId && !modelId) return { ok: false, error: `不认识的图片模型:${payload.modelId}` };
        // 「指定了不支持画风的模型 + 又带了画风」是自相矛盾的组合。provider 那边以画风为准
        // (否则画风会被平台静默忽略,用户以为选了却没生效),但那属于悄悄改了用户的选择 ——
        // 在边界上报出来更好。
        if (style && modelId && !imageModelSupportsStyle(modelId)) {
          return {
            ok: false,
            error: `画风只在 ${IMAGE_MODEL_STYLED} 上生效,而模型选的是 ${modelId} —— 换一档模型,或去掉画风。`,
          };
        }
        const profile = await getActiveProfile();
        if (!profile) return { ok: false, error: "没有活跃档案" };
        if (payload.referenceImageId && card) return { ok: false, error: "参考图仅用于模型绘图，请切换图片表现方式" };
        const resolvedModel = resolveImageModel(modelId, style);
        const referenceImageDataUrl = meta?.referenceDataUrl ?? (payload.referenceImageId ? imageReferenceData(payload.referenceImageId, profile.id) : undefined);
        const minimaxKey = getMiniMaxKey();
        const isPlaceholder = !minimaxKey;

        // 额度闸门(2026-09-22,见 docs/30-plan-entitlements.md §5.4)。
        //
        // **只拦真生成**:没配 Key 时出的是 1×1 占位图,没有真实成本 —— 拦它只会让还没配
        // Key 的用户连占位产物都看不到,凭空多一道墙。占位图也因此不计入用量。
        //
        // 额度来自服务端的档位权益(管理员在 /admin/plans 可改),`loadImageQuota` 负责
        // 拉取与「拉不到就用缓存 / 免费档兜底」。**这不是安全边界**:图片走 BYOK、请求不
        // 经过服务端,改本地 DB 或断网就能绕过 —— 所以文案只说额度,不承诺「服务端会拦」。
        if (!isPlaceholder) {
          const quota = await loadImageQuota();
          const used = imagesUsedToday();
          if (used >= quota.dailyQuota) {
            return {
              ok: false,
              error:
                `今天的图片额度用完了(已生成 ${used} 张,额度 ${quota.dailyQuota} 张/天)。` +
                `${describeQuotaSource(quota)}。额度按订阅档位给,升档可以多生成;已生成的内容不受影响。`,
            };
          }
        }

        const provider = minimaxKey
          ? createMiniMaxImageProvider(minimaxKey)
          : createImageProvider("mock");
        const artPrompt = imageArtworkPrompt(payload.prompt, card, payload.imagePurpose, Boolean(referenceImageDataUrl));
        const visualPrompt = prepareImageVisualPrompt(artPrompt);
        if (visualPrompt.length > IMAGE_PROMPT_MAX) throw new Error(`画面描述加上文字与数量约束后超出 ${IMAGE_PROMPT_MAX} 字符，请精简描述后重试。`);
        const reviewRunId = genId("review");
        const generated = await generateReviewedImage(provider, {
          prompt: visualPrompt,
          quality: routeModel.quality,
          modelId,
          aspectRatio: payload.aspectRatio,
          style,
          referenceImageDataUrl,
        }, async bytes => { if (!isPlaceholder) {
          assertUsableGeneratedImage(bytes);
          await assertNoGeneratedText(bytes, Boolean(referenceImageDataUrl));
        } }, minimaxKey ? createMiniMaxImageReviewer(minimaxKey) : undefined, (image,attempt,error) => {
          // Local diagnostic only, never register rejected candidates as usable assets.
          // Fixed filenames bound storage to the latest rejected attempt per profile.
          try {
            const diagnosticDir = join(app.getPath("userData"),"image-review",profile.id);
            mkdirSync(diagnosticDir,{recursive:true});
            writeFileSync(join(diagnosticDir,"last-rejected-image"),image.buffer);
            writeFileSync(join(diagnosticDir,"last-rejected-review.json"),JSON.stringify({runId:reviewRunId,attempt,mimeType:image.mimeType,brief:visualPrompt,checkedAt:Date.now(),error:error.message,review:"review" in error ? error.review : undefined}));
          } catch(diagnosticError) { console.warn("[image:review-diagnostic] unable to save",diagnosticError); }
        }, stage=>meta?.onProgress?.(stage), async repair => { if (!isPlaceholder) reserveGeneration(profile.id, payload.taskId ?? "standalone", repair ? "repair" : "image", await loadGenerationLimits()); });
        meta?.onProgress?.(card?"排版并保存图片":"保存图片与素材记录");
        const result = card ? {buffer:await renderImageCard(card,payload.aspectRatio === "9:16",`data:${generated.mimeType};base64,${Buffer.from(generated.buffer).toString("base64")}`),mimeType:"image/png",prompt:artPrompt} : generated;
        // 写真实到 userData/assets/<profileId>/
        assertSessionWork();
        if (getActiveProfileId() !== imageProfileId) throw new Error("生成期间切换了工作空间，请回到原任务重试");
        const profileId = imageProfileId ?? "_orphan";
        const dir = join(app.getPath("userData"), "assets", profileId);
        mkdirSync(dir, { recursive: true });
        const assetId = genId("asset");
        const ext = result.mimeType === "image/jpeg" ? ".jpg" : ".png";
        const dest = join(dir, `${assetId}${ext}`);
        writeFileSync(dest, result.buffer);
        if (!isPlaceholder) writeFileSync(join(dir, `${assetId}.review.json`), JSON.stringify({attempts:generated.attempts,visualReview:generated.visualReview,checkedAt:Date.now()}));
        // 写 assets 表(kind=generated, type=image)
        await addAsset({
          id: assetId,
          kind: "generated",
          type: "image",
          ...(imageTask ? { taskId: imageTask.id, channel: imageTask.channel } : {}),
          title: card?.heading ?? result.prompt.slice(0, 50),
          filePath: dest,
          // 占位产物打个 tag:素材库据此**不摆预览**而是说明它是什么 —— 1×1 的图摆上去
          // 是个点,看起来像界面坏了(与图片创作面板里的处理一致)
          tags: [...(isPlaceholder ? ["generated", "placeholder"] : ["generated"]), ...mediaTags(meta)],
          createdAt: Date.now(),
        });
        // 写 contents 表(让 ContentWorkshop「最近生成」能看到)
        const contentId = genId("cont");
        const variantId = genId("var");
        if(!meta?.storyboard)await saveContent({
          id: contentId,
          channel: imageTask?.channel ?? "xiaohongshu",
          ...(imageTask ? { taskId: imageTask.id } : {}),
          format: "note",
          variants: [
            {
              id: variantId,
              title: card?.heading ?? result.prompt.slice(0, 50),
              body: result.prompt,
              hashtags: [],
            },
          ],
          usedAssetIds: [assetId],
          createdAt: Date.now(),
        });
        // 记账放在**成功之后**:失败的那次不该消耗额度。记的是实际用的那一档
        // (与 provider 用同一个 `resolveImageModel` 算,不各写一遍)。
        if (!isPlaceholder) recordUsage(resolvedModel);
        return { ok: true, assetId, ...(meta?.storyboard?{}:{contentId}), filePath: dest, mimeType: result.mimeType, placeholder: isPlaceholder, notice: visualReviewNotice(generated.visualReview) };
      } catch (err) {
        // 标签是 image:generate,不是 content:generate —— 额度门槛 / 写盘 / 写库哪一步炸的,
        // 日志里得能直接对上这次调用
        return { ok: false, error: sanitizeAndLog(err, "image:generate"), qualityRejected: err instanceof GeneratedImageTextError || err instanceof ImageVisualDefectError };
      }
    });
  secureHandle("image:generate", (_e, payload) => executeImage(payload));
  registerProductionStudioIpc((input,referenceDataUrl)=>executeImage({...input,quality:'standard'}, {storyboard:true,jobId:'storyboard_'+genId('frame'),variantId:'storyboard',index:0,referenceDataUrl}));

  const executeVideo = trackGeneration(async (
      payload: {
        prompt: string;
        audio?: boolean;
        taskId?: string;
        /** 模型(目前只有 MiniMax-H3);不传 = 默认档 */
        modelId?: string;
        /** "768P" / "2K";不传 = 768P */
        resolution?: string;
        /** 秒(整数);不传 = 5 */
        duration?: number;
        ratio?: "16:9" | "9:16";
      },
      meta?: MediaExecutionContext,
    ): Promise<{
      ok: boolean;
      assetId?: string;
      contentId?: string;
      filePath?: string;
      mimeType?: string;
      placeholder?: boolean;
      /** 平台回读的成片时长,UI 显示用 */
      durationSec?: number;
      error?: string;
    }> => {
      try {
        // 模型 / 分辨率 / 时长的白名单校验抽在 videoRequest.ts(那里能单测)
        const sourceTask = await resolveVideoSource(payload.taskId, getPlanTask, getContent);
        const checked = checkVideoRequest(payload);
        if (!checked.ok) return { ok: false, error: checked.error };
        const profile = await getActiveProfile();
        if (!profile) return { ok: false, error: "没有活跃档案" };

        if (meta?.resumeTaskId && meta.resumeTaskId.startsWith("vedmax-")) {
          return {ok:false,error:"此任务属于已停用的旧生成后台，请重新发起生成。"};
        }
        const minimaxKey = getMiniMaxKey();
        const isPlaceholder = !minimaxKey && checked.modelId !== "wan3.0-video";

        // 额度闸门(2026-09-23,见 docs/30 §5.5)。同样是**只拦真生成**:
        // 没配 Key 时出的是占位文件、没有成本,拦它只会凭空多一道墙。
        const billingUnit=meta?.videoUnit??{key:genId('video')+':standalone',phase:'standalone' as const};
        if (!isPlaceholder && !meta?.resumeTaskId && !hasVideoSuccess(billingUnit)) {
          const platform=minimaxKey===PLATFORM_MINIMAX?await platformVideoUsage():undefined;
          const quota=platform?{...platform,source:'server' as const}:await loadVideoQuota();
          const used=platform?.usedToday??(videosUsedToday()+videoSuccessesToday());
          if (used >= quota.dailyQuota) {
            return { ok: false, error: quotaExceededMessage(quota, VIDEO_QUOTA_SPEC, used) };
          }
        }

        // 按**模型**选真 provider(H3 走 v2、海螺走 v1,不是同一套接口,见 videoProviders/index.ts)
        const referenceImageUrl = meta?.referenceDataUrl ?? meta?.previousFrame;
        if (referenceImageUrl && checked.modelId !== "wan3.0-video" && checked.ratio) {
          const { width, height } = nativeImage.createFromDataURL(referenceImageUrl).getSize();
          const [w, h] = checked.ratio.split(":").map(Number);
          if (!height || Math.abs(width / height - w / h) > 0.02) {
            throw Error("H3 的输出跟随首帧比例，当前首帧与所选画幅不一致。");
          }
        }
        const provider = isPlaceholder
          ? createVideoProvider("mock")
          : createRealVideoProvider(checked.modelId, minimaxKey ?? "", {
              resumeTaskId: meta?.resumeTaskId,
              onSubmitted: meta?.onSubmitted,
              ...(referenceImageUrl ? { referenceImageUrl } : {}),
            });
        const result = await videoBillingScope.run({...billingUnit,requestKey:meta?(meta.requestKey??`${meta.jobId}_${meta.index}`):billingUnit.key.replaceAll(':','_')},()=>provider.generate({
          prompt: payload.prompt,
          referenceVideoDataUrl:meta?.referenceVideoDataUrl,
          referenceImageDataUrls:meta?.referenceImageDataUrls,
          modelId: checked.modelId,
          resolution: checked.resolution,
          duration: checked.duration,
          ratio: checked.ratio,
          audio: checked.audio,
          // H3 是分钟级异步任务,轮询过程通过事件冒到渲染层 —— 否则面板只能干转圈,
          // 用户看不出「还在跑」还是「卡死了」
          onProgress: (p) => { emitToRenderer("video:progress", { status: p.status, elapsedMs: p.elapsedMs }); meta?.onProgress?.(`${p.status === "queued" ? "排队中" : "生成中"} · 已等 ${Math.round(p.elapsedMs/1000)} 秒`); },
        }));

        assertSessionWork();
        if (getActiveProfileId() !== profile.id) throw new Error("工作空间已切换，请回到原任务核对结果");
        const profileId = profile.id;
        const dir = join(app.getPath("userData"), "assets", profileId);
        mkdirSync(dir, { recursive: true });
        if(!result.buffer.byteLength)throw Error("视频下载结果为空，未计入额度，请恢复原任务重试下载");
        const assetId = genId("asset");
        const dest = join(dir, `${assetId}.mp4`);
        writeFileSync(dest, result.buffer);

        const contentId = genId("cont");
        const variantId = genId("var");
        await addAsset({
          id: assetId,
          kind: "generated",
          type: "video",
          ...(sourceTask ? { taskId: sourceTask.id, channel: sourceTask.channel } : {}),
          title: result.prompt.slice(0, 50),
          filePath: dest,
          // 占位产物打 tag:素材库据此说明「这是占位产物」,而不是摆一个什么都播不出来的黑播放器
          tags: [...(isPlaceholder ? ["generated", "placeholder"] : ["generated"]), ...(meta ? mediaTags(meta) : [`variant:${variantId}`])],
          createdAt: Date.now(),
        });
        await saveContent({
          id: contentId,
          channel: sourceTask?.channel ?? "douyin",
          ...(sourceTask ? {taskId:sourceTask.id} : {}),
          format: "video_script",
          variants: [
            {
              id: variantId,
              title: result.prompt.slice(0, 50),
              body: result.prompt,
              hashtags: [],
            },
          ],
          usedAssetIds: [assetId],
          createdAt: Date.now(),
        });

        // 记账放在**成功之后**:失败的那次不该消耗额度(旧代码记在写盘之前,而且占位也记)。
        if (!isPlaceholder && billingUnit.phase!=='final') await recordVideoSuccess(minimaxKey,billingUnit,checked.modelId,result.taskId?[result.taskId]:[]);

        return {
          ok: true,
          assetId,
          contentId,
          filePath: dest,
          mimeType: result.mimeType,
          placeholder: isPlaceholder,
          durationSec: result.durationSec,
        };
      } catch (err) {
        // 标签是 video:generate,不是 content:generate —— 轮询 / 下载 / 写盘哪一步炸的,
        // 日志里得能直接对上这次调用(ChatPanel 那边别的事故也提示过这个坑)
        if(err instanceof VideoTaskRejectedError)meta?.onTerminalFailure?.();
        return { ok: false, error: sanitizeAndLog(err, "video:generate") };
      }
    });
  secureHandle("video:generate", (_e, payload) => executeVideo(payload));
  registerCreativeWorkspace(async (media) => {
    const meta={jobId:media.id,variantId:'independent-work',index:0,requestKey:media.id};
    return media.kind==='image'
      ? executeImage({prompt:media.prompt,aspectRatio:media.ratio,quality:'standard'},meta)
      : executeVideo({prompt:media.prompt,audio:creativeAudioEnabled(validateCreativeAudio(media.audio)),ratio:media.ratio,duration:media.duration},meta);
  });
  const storyCompositions = new Set<string>();
  secureHandle("video:compose-story", (_e, jobId: string) => trackGeneration(async () => {
    const profileId=getActiveProfileId();
    if(!profileId || typeof jobId!=='string')return {ok:false,error:'请选择当前任务的分镜批次'};
    const lock=profileId+':'+jobId;
    if(storyCompositions.has(lock))return {ok:false,error:'该故事正在拼接，请等待完成'};
    storyCompositions.add(lock);
    try {
      const job=mediaQueue?.list(profileId).find(j=>j.id===jobId);
      if(!job||job.kind!=='video'||job.scope!=='story'||job.pages.length<2||job.pages.length>6||job.pages.some(p=>p.state!=='succeeded'||!p.result?.assetId||p.result.placeholder))throw new Error('请先完成当前故事的全部分镜，不能拼接占位视频');
      await assertGuidedAccepted(job);
      const task=await resolveVideoSource(job.taskId,getPlanTask,getContent);
      if(!task||['published','skipped','generating'].includes(task.status))throw new Error('此任务当前不可制作视频');
      const assets=await listAssets();
      const tag='story-job:'+job.id;
      const previous=assets.find(a=>a.taskId===task.id&&a.tags?.includes(tag));
      const settle=async()=>{const unit=videoUnit(job);const ids=job.pages.map(p=>p.input.videoProviderTaskId).filter((id):id is string=>typeof id==='string');await recordVideoSuccess(getMiniMaxKey(),unit,'story',ids);};
      if(previous){await settle();return {ok:true,filePath:await checkedAssetPath(join(app.getPath('userData'),'assets',profileId),previous.filePath),mimeType:'video/mp4'};}
      const paths:string[]=[];
      for(const asset of storyAssets(job,assets)) {
        paths.push(await checkedAssetPath(join(app.getPath('userData'),'assets',profileId),asset.filePath));
      }
      const assetId=genId('asset'),dir=join(app.getPath('userData'),'assets',profileId,assetId);mkdirSync(dir,{recursive:true});
      const result=await renderStoryVideo(paths,dir,job.pages[0].input.ratio==='9:16',job.pages[0].input.resolution==='2K');
      assertSessionWork();if(getActiveProfileId()!==profileId)throw new Error('工作空间已切换，请返回原任务');
      await addAsset({id:assetId,kind:'generated',type:'video',taskId:task.id,channel:task.channel,title:task.topic+' · 分镜故事',filePath:result.filePath,tags:['generated','story',tag],createdAt:Date.now()});
      await saveContent({id:genId('cont'),taskId:task.id,channel:task.channel,format:'video_script',variants:[{id:genId('var'),title:task.topic,body:job.pages.map(p=>String(p.input.prompt)).join('\n\n'),hashtags:[]}],usedAssetIds:[assetId],createdAt:Date.now()});
      await settle();
      return {ok:true,...result,mimeType:'video/mp4'};
    }catch(error){return {ok:false,error:sanitizeAndLog(error,'video:compose-story')};}
    finally{storyCompositions.delete(lock);}
  })());


  /**
   * 今日图片额度(面板上那行「今日剩余」)。
   *
   * 与闸门**共用** `loadImageQuota` + `imagesUsedToday` —— 显示多少就按多少拦,不留两套数。
   * `enforced` 说明这道额度现在管不管用:没配 Key 时生成的是占位图、不占额度,面板据此
   * 把话说明白,而不是让人对着一个永远不动的数字猜。
   */
  secureHandle(
    "quota:get",
    async (
      _e,
      kind: "image" | "video",
    ): Promise<{
      dailyQuota: number;
      usedToday: number;
      remaining: number;
      planId: string | null;
      source: ImageQuotaSource;
      enforced: boolean;
    }> => {
      // 图片 / 视频各取各的额度与用量 —— 差别只在这两行,其余(缓存 / 兜底 / 文案来源)共用
      if(kind==='video'&&getMiniMaxKey()===PLATFORM_MINIMAX){const value=await platformVideoUsage();return {...value,remaining:Math.max(0,value.dailyQuota-value.usedToday),source:'server',enforced:true};}
      const quota = kind === "video" ? await loadVideoQuota() : await loadImageQuota();
      const usedToday = kind === "video" ? videosUsedToday()+videoSuccessesToday() : imagesUsedToday();
      return {
        dailyQuota: quota.dailyQuota,
        usedToday,
        remaining: Math.max(0, quota.dailyQuota - usedToday),
        planId: quota.planId,
        source: quota.source,
        enforced: hasMiniMaxKey(),
      };
    },
  );

  // `image:getModels` 已删(2026-09-22):它还在报 M2 时代的 mock 清单 —— 一个模型
  // (id: "mock"、isMock: true)、一份写死的配额 5/50,而真实的 MiniMax 早就接进来了,
  // 渲染层也从来没人调过它(问了一圈:只有测试里的 mock)。图片模型清单现在只有一处
  // 真源 —— `@gravity/core` 的 `IMAGE_MODELS`,面板直接读它渲染下拉。

  /** 评审 PR-A:动态构造 video 模型列表(从 VIDEO_MODEL_QUOTAS 读真实配额 + 当日用量)。
   *  每个模型返 { id, displayName, basicDaily, proDaily, usedToday, remaining, cap, isMock }。 */
  // `video:getModels` 已删(2026-09-23):它报的是本地 VIDEO_MODEL_QUOTAS 那套基本/高级配额,
  // 而那套随「视频额度迁到服务端档位权益」一起废了(docs/30 §5.5)。视频模型清单现在只有一处
  // 真源 —— `@gravity/core` 的 `VIDEO_MODELS`,面板直接读它渲染下拉(与图片同一套做法)。

  // ---- 素材库 ----
  secureHandle("video:pick-presenter-media", async (_e, purpose: "portrait" | "cutaway") => {
    try {
      const profileId = getActiveProfileId();
      if (!profileId || !["portrait", "cutaway"].includes(purpose)) throw new Error("请先选择有效档案与素材类型");
      return { ok: true, files: await pickPresenterMedia(purpose, profileId) };
    } catch (error) { return { ok: false, files: [], error: sanitizeAndLog(error, "video:pick-presenter-media") }; }
  });
  const executeExplain = trackGeneration(async (payload: { taskId: string; script: string; title: string; targetSeconds: number; voice: "male" | "female"; presenter?: PresenterOptions; previewToken?: string }, meta?:MediaExecutionContext):Promise<MediaResult> => {
    return {ok:false,error:"旧讲解和口播生成后台已停用。当前可在视频创作或创作画布中生成分镜视频。"};
  });
  secureHandle("video:explain", (_e,payload)=>executeExplain(payload));

  mediaQueue = new MediaQueue({
    file: join(app.getPath("userData"), "media-jobs.json"), profile: getActiveProfileId,
    changed: () => emitToRenderer("media-jobs:changed", null),
    execute: async (job,page) => {
      const meta:MediaExecutionContext={jobId:job.id,variantId:job.variantId,index:page.index,referenceDataUrl:!page.input.videoProviderTaskId && typeof page.input.referenceSnapshot==='string'?readFileSync(page.input.referenceSnapshot,'utf8'):undefined,onProgress:message=>mediaQueue?.progress(job.profileId,job.id,message)};
      if (job.kind === "image") return executeImage(page.input as Parameters<typeof executeImage>[0], meta);
      if (job.kind === "video") {
        if (!page.input.videoProviderTaskId) {
          meta.referenceVideoDataUrl=await readEffectReference(job.profileId,page.input);
          meta.referenceImageDataUrls=await readEffectReferenceImages(job.profileId,page.input);
          const task=await getPlanTask(job.taskId);
          if (!task) throw Error('分镜所属任务已不存在');
          if (typeof page.input.referenceVideoId === "string") {
            const asset=(await listAssets()).find(a=>a.id===page.input.referenceVideoId && a.taskId===job.taskId && a.type==="video");
            if (!asset) throw Error("本任务的参考视频已被移除");
            const file=await checkedAssetPath(join(app.getPath("userData"),"assets",job.profileId),asset.filePath);
            if (!file.toLowerCase().endsWith(".mp4") || statSync(file).size>20*1024*1024) throw Error("请选择 20 MB 以内的 MP4 参考片段");
            const seconds=await referenceDuration(file);
            if(seconds<2 || seconds>15) throw Error("请选择 2–15 秒的参考片段");
            meta.referenceVideoDataUrl="data:video/mp4;base64,"+readFileSync(file).toString("base64");
          }
        }
        meta.videoUnit=videoUnit(job,page.index);
        meta.requestKey=typeof page.input.videoAttemptKey==='string'?page.input.videoAttemptKey:`${job.id}_${page.index}`;
        meta.onTerminalFailure=()=>mediaQueue!.checkpoint(job.profileId,job.id,page.index,{videoProviderTaskId:null,videoAttemptKey:genId('attempt')});
        {
          meta.resumeTaskId=typeof page.input.videoProviderTaskId==='string'?page.input.videoProviderTaskId:undefined;
          meta.onSubmitted=id=>mediaQueue!.checkpoint(job.profileId,job.id,page.index,{videoProviderTaskId:id});
        }
        return executeVideo(page.input as Parameters<typeof executeVideo>[0], meta);
      }
      return executeExplain(page.input as Parameters<typeof executeExplain>[0], meta);
    },
  });
  registerProductionVideoIpc();
  const assertGuidedAccepted=registerGuidedVideoIpc(() => mediaQueue!);
  registerReferenceReplicaIpc(() => mediaQueue!);
  function budgetContext(taskId: string) {
    const profile = getActiveProfileId();
    if (!profile || typeof taskId !== "string" || !taskId || taskId.length > 200) throw new Error("请选择当前工作空间任务");
    // These are local preferences/counters, scoped by the active profile, not access to task content.
    // They must remain available when the cloud plan cannot be read.
    return profile;
  }
  secureHandle("generation-budget:get", async (_e, taskId: string) => {const profileId=budgetContext(taskId);return getGenerationBudget(profileId, taskId, await loadGenerationLimits());});
  secureHandle("media-jobs:list", async () => {
    const profileId=getActiveProfileId(); if(!profileId)return [];
    if(mediaQueue!.list(profileId).some(job=>job.pages.some(page=>page.state==='interrupted')))mediaQueue!.reconcile(profileId,await listAssets());
    return mediaQueue!.list(profileId).map(job=>({...job,pages:job.pages.map(page=>{const {referenceSnapshot:_,...input}=page.input;return {...page,input};})}));
  });
  secureHandle("media-jobs:start", async (_e,request:MediaJobRequest) => {
    const profileId=getActiveProfileId(); if(!profileId)throw new Error("没有活跃工作空间");
    const task=await getPlanTask(request?.taskId);
    if(!task || !(await getCreativeTasks()).some(t=>t.id===task.id) || ['published','skipped','generating'].includes(task.status))throw new Error("请选择当前计划中可创作的任务");
    const content=task.contentId?await getContent(task.contentId):null;
    const variant=content?.taskId===task.id ? (request.variantId==='default'?content.variants[0]:content.variants.find(v=>v.id===request.variantId)) : undefined;
    if(content && !variant)throw new Error("方案不属于当前任务，请重新打开任务");
    if(!Array.isArray(request.pages)||request.pages.length<1||request.pages.length>9||JSON.stringify(request).length>200000)throw new Error("生成批次参数无效");
    const allowed=request.kind==='image'?['prompt','card','referenceImageId','imagePurpose','quality','modelId','aspectRatio','style']:request.kind==='video'?['prompt','modelId','resolution','duration','ratio','referenceImageId','referenceVideoId']:['script','title','targetSeconds','voice','presenter','previewToken'];
    if(request.baseJobId && mediaQueue!.list(profileId).find(j=>j.id===request.baseJobId)?.pages.some(p=>(typeof p.input.guidedPlanId==='string'||typeof p.input.replicaPlanId==='string')))throw Error('请回到视频逐步引导中，按具体差异修改方案');
    if(request.scope==='story' && (request.kind!=='video'||request.pages.length<2||request.pages.length>6||!getMiniMaxKey()))throw new Error("分镜故事需要 2–6 个镜头及有效的 MiniMax 密钥");
    const referenceSnapshots=new Map<string,string>();
    const pages=request.pages.map(page=>{
      if(!page.input || typeof page.input!=='object')throw new Error("画面参数无效");
      const input:Record<string,unknown>=Object.fromEntries(Object.entries(page.input).filter(([key])=>allowed.includes(key)));
      input.taskId=task.id;
      if((request.kind==='image'||request.kind==='video')&&typeof input.referenceImageId==='string'){
        let snapshot=referenceSnapshots.get(input.referenceImageId);
        if(!snapshot){const data=imageReferenceData(input.referenceImageId,profileId);const dir=join(app.getPath('userData'),'media-references',profileId);mkdirSync(dir,{recursive:true});snapshot=join(dir,genId('reference')+'.data');writeFileSync(snapshot,data,{mode:0o600});referenceSnapshots.set(input.referenceImageId,snapshot);}
        input.referenceSnapshot=snapshot;
      }
      return {index:page.index,input};
    });
    const job=mediaQueue!.start(profileId,{taskId:task.id,kind:request.kind,scope:request.scope,baseJobId:request.baseJobId,replaceAll:request.replaceAll,sampleIndex:request.sampleIndex,variantId:variant?.id??request.variantId,pages});
    return {id:job.id};
  });
  secureHandle("media-jobs:cancel", (_e,id:string)=> { const p=getActiveProfileId();if(!p)throw new Error("没有工作空间");mediaQueue!.cancel(p,id); });
  secureHandle("media-jobs:pause", (_e,id:string)=> { const p=getActiveProfileId();if(!p)throw new Error("没有工作空间");mediaQueue!.pause(p,id); });
  secureHandle("media-jobs:resume", async (_e,id:string)=> { const p=getActiveProfileId();if(!p)throw new Error("没有工作空间");const job=mediaQueue!.list(p).find(j=>j.id===id);
    if(job?.scope==='replica')throw Error('请回到按参考复刻，继续当前镜头');
    const task=job ? await getPlanTask(job.taskId) : null;
    if(!job || !task || !(await getCreativeTasks()).some(t=>t.id===task.id) || ['published','skipped','generating'].includes(task.status))throw new Error("此任务当前不可继续生成");
    const content=task.contentId?await getContent(task.contentId):null;
    if(content && (content.taskId!==task.id || !content.variants.some(v=>v.id===job.variantId)))throw new Error("原方案已变更，请结束旧批次后重新生成");
    mediaQueue!.reconcile(p,await listAssets());await assertGuidedAccepted(mediaQueue!.list(p).find(j=>j.id===id)!);mediaQueue!.resume(p,id); });

  registerAssetsIpc(__dirname);

  // ---- 发布记录与数据 ----
  secureHandle("external-works:discover", (_e, accountId: string) => discoverExternalWorks(accountId));
  secureHandle("external-works:import", (_e, accountId: string, works: { url: string; title?: string }[]) => importExternalWorks(accountId, works));
  secureHandle("publish:record", async (_e, payload: { taskId: string; url: string; utmCampaign?: string; variantId?: string }) => {
    const task = await getPlanTask(payload.taskId);
    if (!task) throw new Error("任务不存在");
    if (!payload.url?.trim()) throw new Error("请填写发布链接");
    const record: PublishRecord = {
      id: genId("pub"),
      taskId: task.id,
      channel: task.channel,
      url: payload.url.trim(),
      utmCampaign: payload.utmCampaign,
      publishedAt: Date.now(),
      variantId: payload.variantId,
    };
    await addPublishRecord(record);
    await setTaskStatus(task.id, "published");
    emitToRenderer("plan:event", { type: "changed" });
    return listPublishRecordsForTask(task.id);
  });

  secureHandle("publish:list", (_e, taskId: string) => listPublishRecordsForTask(taskId));

  secureHandle("publish:confirm-deleted", async (_e, id: string, opts?: { retireTask?: boolean }) => {
    await confirmPublishDeleted(id, opts ?? {});
    emitToRenderer("plan:event", { type: "changed" });
    return { ok: true };
  });

  secureHandle("publish:overview", () => listPublishOverview());

  /**
   * 评审 #154 真实 dogfooding(2026-08-24):用户从 Zhihu / 小红书等平台
   * 自己删内容,本地 record 还在 = 数据不一致。
   * 这里对当前 profile 的所有 publish_records 主动 HEAD 检查,状态见 checkPublishLinkStatus。
   * 2026-09-23:小红书走 LINK_CHECK_UNVERIFIABLE —— 对它探测等于恒定地说谎。
   * 注意:不是后台轮询,只在用户主动点「检查链接」时跑,避免无谓的网络请求。
   * 单个请求 5s timeout(避免 IP 不可达时整个检查 hang 几分钟)。
   */
  secureHandle("publish:checkLinks", async (_e, taskId: string) => {
    const records = await listPublishRecordsForTask(taskId);
    const checks = await Promise.all(
      records.filter(r => !r.deletedAt).map(async (r) => {
        const status = await checkPublishLinkStatus(r.url, r.channel);
        return { id: r.id, url: r.url, status };
      }),
    );
    return checks;
  });

  /** 删除一条 publish_record(级联删其 metric_entries)。
   * 用户在「检查链接」看到 broken 后,主动确认删除。 */
  secureHandle("publish:remove", async (_e, id: string) => {
    // 评审 #182 §2:必须 await,让 api 模式 throw 的错误经 invoke reject
    // 传到渲染层(假成功 → 真错误)
    await deletePublishRecord(id);
    return { ok: true };
  });

  // 评审 #177:媒体账号中心 + 自动发布队列(②段打通平台)
  secureHandle("accounts:list", (_e, scope?: "profile" | "all") => listMediaAccounts(scope === "all" ? "all" : "profile"));
  secureHandle("accounts:link", (_e, id: string, action: "link" | "default" | "unlink") => linkMediaAccount(id, action));
  secureHandle("accounts:add", (_e, input) => addMediaAccount(input));
  secureHandle("accounts:update", (_e, id, patch) => updateMediaAccount(id, patch));
/** 评审 §3 段:刷新账号级数据(粉丝/关注/笔记/总获赞)。
   *  小红书经已配对插件读取本人主页 → 写回服务端 media_accounts。
   *  失败 ok:false,UI 提示但不抛(对齐 healthCheck 语义)。 */
  secureHandle("accounts:refresh-stats", (_e, id: string) => refreshAccountStats(id));

  /** 订阅与账单(用户侧)。
   *
   *  **直接调 apiV1 而不走 repo 层**:订阅 / 账单 / 用量聚合只有服务端有 —— 本地模式
   * 没有账号体系与计费概念,repo 那层「API 模式 vs 本地模式」的分支在这里没有对应物,
   * 套一层只会是空转。渲染层在调用前会先看 `settings.apiUrl().effective` 判断模式,
   * 本地模式下不调这些 method(未配置 GRAVITY_API_URL 时 request() 会抛)。 */
  secureHandle("billing:subscription", () => apiV1.getSubscription());
  secureHandle("billing:usage", () => apiV1.getBillingUsage());
  secureHandle("billing:local-usage", () => getLocalMonthlyUsage());
  secureHandle("billing:invoices", () => apiV1.getBillingInvoices());
  secureHandle("billing:plans", () => apiV1.getBillingPlans());
  secureHandle("billing:checkout", (_e, planId: string) => apiV1.startCheckout(planId));
  secureHandle("billing:cancel-checkout", (_e, intentId: string) => apiV1.cancelCheckout(intentId));

  // 评审 §3 M2 段:用户点「升级」按钮后,主进程下载新版本并退出安装。
  // 实际下载 + quitAndInstall 逻辑在 autoUpdate.ts,
  // 这里只是 IPC 桥(渲染层 preload 暴露给 UI 调用)。
  secureHandle("auto-update:check", () => checkForUpdatesNow());
  secureHandle(
    "auto-update:download-and-install",
    async (): Promise<{ ok: boolean; error?: string }> => {
      registerUpdateGuard("generation", () => isGenerating() || Boolean(hasActiveGenerations() || mediaQueue?.hasRunning() || promptQueue?.hasRunning()));
      return downloadAndInstallUpdate();
    },
  );
/** 真删账号元数据(已停用后用户确认才用,不可恢复)。
   *  cookie 文件本体**不**自动清 — 由渲染层在 accounts:delete 成功后调 accounts:purge-cookie,
   *  原因:部分场景(批量迁移 / 临时下线回收)需要保留 cookie 重新启用,
   *  强制耦合会让"软停用 → 重启"路径变难。 */
  secureHandle("accounts:delete", (_e, id: string) => deleteMediaAccount(id));
  /** 真删账号目录 userData/accounts/<id>/(cookies.json + chromium-profile/ 一起 rm -rf)。
   *  AccountsCenter 走「已停用 → 永久删除」路径时,在 accounts:delete 后调本接口,
   *  失败不阻塞 UI(cookie 文件是软资产,DB 已删就算账清了;残留文件下次升级清理)。 */
  secureHandle("accounts:purge-cookie", (_e, id: string) => {
    deleteAccountDir(id);
    return { ok: true };
  });
  /** 评审 M1 段:完整账号绑定 — 建元数据 + 拉 chromium + 等用户扫码 + 写真实 cookie。
   *  失败回滚元数据,避免空行残留。详见 ./accountBind.ts。 */
  secureHandle("accounts:bind", async (_e, input) => {
    return bindAccount(input);
  });
  /** 评审:M1 绑定 5 分钟超时后账号被永久标 autoDisabled,没入口恢复
   * → 用户必须删账号重建。本 IPC 复用现有 cookie profileDir 重跑 M1 流程,
   * 成功 → 清 autoDisabled,失败 → 保持可再点。
   * 走 local 模式(跟原 bindAccount 一致):API 模式还没支持浏览器自动化。 */
  secureHandle("accounts:retry-bind", (_e, id: string) => retryBindAccount(id));

  secureHandle("publish:change-schedule", async (_e, id:string, at:number|null) => { await changePublishSchedule(id,at); return {ok:true}; });
  async function reviewVideoDigest(taskId:string,path:string){
    const profile=getActiveProfileId();
    const asset=(await listAssets()).find(a=>a.type==='video'&&a.filePath===path&&!a.deletedAt&&(!a.taskId||a.taskId===taskId)&&(!a.profileId||a.profileId===profile));
    if(!profile||!asset||asset.source==='reference'||asset.tags?.some(t=>['placeholder','production-trial','preview'].includes(t)))throw Error('请选择当前任务可发布的完整视频');
    const file=await checkedAssetPath(join(app.getPath('userData'),'assets'),path);
    if(statSync(file).size>60*1024*1024)throw Error('视频不能超过 60 MiB');
    const digest=videoDigest(await readVideoBytes(file));
    if(profile!==getActiveProfileId())throw Error('工作空间已切换，请重新核对');
    return digest;
  }
  secureHandle('publish:video-version',(_e,taskId:string,path:string)=>reviewVideoDigest(taskId,path));
  secureHandle('publish:confirm-video',async(_e,taskId:string,accountId:string,input:PublishJobPayload,version:string)=>{
    const account=(await listMediaAccounts()).find(a=>a.id===accountId);
    if(!account)throw Error('请选择发布账号');
    const payload=validatePublishPayload(input,account.channel);
    if(!payload.videoPath||await reviewVideoDigest(taskId,payload.videoPath)!==version)throw Error('视频已经变化，请重新查看成片');
    confirmVideoReview(taskId,accountId,payload,version);
  });
  secureHandle("publish:enqueue", async (_e, input) => {
    validatePublishTime(input?.scheduledAt);
    // 合规闸门第 2 层:渲染层的检查只防误操作,防不住 IPC 被直接调用(评审 #181)
    const account = (await listMediaAccounts()).find((a) => a.id === input.accountId);
    if (!account) throw new Error("账号不存在,无法入队");
    if(input.payload?.videoPath)requireVideoReview(input.taskId,input.accountId,input.payload,await reviewVideoDigest(input.taskId,input.payload.videoPath));
    const blocking = await findContextualBlockingIssues(input.payload, account.channel);
    if (blocking.length > 0) throw new Error(complianceRejectMessage(blocking));
    // 这条任务该由**谁**发:入队时就定下来(docs/41 §3.2)—— 之后改设置不该把它变成另一种东西。
    // 判据走 core 的 `unattendedExecutorOf`(两条路都算,一条都没有就不标,按 adapter 解释)。
    const dispatch = unattendedExecutorOf(account.channel);
    if (dispatch === "extension") validatePublishPayload(input.payload, account.channel);
    return addPublishJob({ ...input, payload: { ...input.payload, ...(dispatch ? { dispatch } : {}) } });
  });
  secureHandle("publish:list-jobs", () => listPublishJobs());
  secureHandle("publish:list-jobs-by-status", (_e, statuses: PublishJobStatusName[]) =>
    listJobsByStatus(statuses),
  );
  secureHandle('publish:recover-adapter', (_e,id:string,input:AdapterRecovery)=>runSessionWork(async()=>{
    if(input?.outcome==='not_published' && getSetting(`publish_receipt:${id}`))throw new Error('平台已返回成功凭据，请补录作品链接，不能再次发布');
    await recoverAdapterPublish(id,input);
    emitToRenderer('plan:event',{type:'changed'});
    return {ok:true};
  }));
  secureHandle("publish:update-job", (_e, id, patch) => updatePublishJobStatus(id, patch));
  secureHandle("publish:remove-job", async (_e, id: string) => {
    await deletePublishJob(id);
    return { ok: true };
  });

  /**
   * 辅助预填在账号所属的内置浏览器执行。填写前检查合规，草稿交回用户复核。
   * 此入口不入队，不申请提交许可，也不创建发布记录。
   */
  secureHandle(
    "publish:prefill",
    async (
      _e,
      payload: { accountId: string; content: PublishJobPayload },
    ): Promise<{ ok: boolean; error?: string; needsUserAction?: string }> => {
      const account = (await listMediaAccounts()).find(
        (a) => a.id === payload.accountId,
      );
      if (!account) {
        return { ok: false, error: "账号不存在" };
      }
      // 合规闸门第 2 层(评审 #181):prefill 也得过 —— 用户复核也是发
      const blocking = await findContextualBlockingIssues(payload.content, account.channel);
      if (blocking.length > 0) {
        return { ok: false, error: complianceRejectMessage(blocking) };
      }
      return runPrefillNote(payload.accountId, payload.content);
    },
  );

  // 读写两侧都走 AUTO_PUBLISH_KEYS,不再各抄一份键名
  secureHandle("settings:get-auto-publish", () => {
    const K = AUTO_PUBLISH_KEYS;
    const D = AUTO_PUBLISH_DEFAULTS;
    return {
      /**
       * **逐渠道**的开关(2026-09-22)。UI 按它给每个渠道各渲染一个。
       *
       * 从前这里只有一个 `xhsEnabled`,而 `publisher` 拿它当**全局**开关用 ——
       * 于是「开了小红书」会连带把知乎的排队任务也发出去,而用户从没对知乎点过同意。
       * 自动发布是逐平台的知情同意(PRD §6),开关就必须逐平台。
       *
       * **过一道能力闸门**:渠道不支持全自动发布时一律报 `false`,哪怕设置里还留着历史值。
       * 不闸的话,一个遗留的 `auto_publish_zhihu="1"` 会让卡片徽章显示「已启用」,而调度器
       * 那边永远不会跑它 —— 界面在撒谎(徽章判的是 `Object.values(...).some(Boolean)`)。
       *
       * ⚠️ 闸门要用 `unattendedAutoPublishAllowed`(**两条路任一**),不能用
       * `adapterAutoPublishAllowed`。后者是能力位拆成两条(4966f1d)时留下的漏改:知乎的
       * adapter 位是 `false`,于是这一栏对知乎**恒为 false** —— 用户打开开关、设置里确实
       * 写进了 `auto_publish_zhihu=1`、调度器也真的在发,而界面 5 秒后把开关弹回「关」,
       * 调度视图还会说「等开关:该渠道的自动发布没开」。**撒的是反向的谎**
       * (2026-09-24 实机:知乎无人值守发布成功,同一时刻这一页显示它没开)。
       */
      enabledByChannel: {
        xiaohongshu: unattendedAutoPublishAllowed("xiaohongshu", getSetting(K.xhsEnabled)),
        zhihu: unattendedAutoPublishAllowed("zhihu", getSetting(K.zhihuEnabled)),
        bilibili: unattendedAutoPublishAllowed("bilibili", getSetting(K.bilibiliEnabled)),
        douyin: unattendedAutoPublishAllowed("douyin", getSetting(K.douyinEnabled)),
      },
      /**
       * **逐渠道**的同意记录(2026-09-22)。原先是一个 `risk_consent_xhs` ——
       * 开知乎自动发布时写进去的同意记录落在 `_xhs` 键上,和小红书共用。
       * 解析在 core(`parseConsentRecord`),这里只负责按键取出来。
       */
      riskConsentByChannel: {
        xiaohongshu: parseConsentRecord(getSetting(K.riskConsentXhs)),
        zhihu: parseConsentRecord(getSetting(K.riskConsentZhihu)),
        bilibili: parseConsentRecord(getSetting(K.riskConsentBilibili)),
        douyin: parseConsentRecord(getSetting(K.riskConsentDouyin)),
      },
      freqPerDay: Number(getSetting(K.freqPerDay) ?? D.freqPerDay),
      humanizeMin: Number(getSetting(K.humanizeMin) ?? D.humanizeMin),
      humanizeMax: Number(getSetting(K.humanizeMax) ?? D.humanizeMax),
      consecutiveFailureThreshold: Number(
        getSetting(K.consecutiveFailureThreshold) ?? D.consecutiveFailureThreshold,
      ),
      healthDropPct: Number(getSetting(K.healthDropPct) ?? D.healthDropPct),
      /**
       * 「前提不满足最多等多久」(小时,docs/41 §3.3)。**没配就是 null**,不折成数字 ——
       * `Number("")` 是 0,而 0 的语义是「等 0 小时」(一到点就转人工),与「用默认(当天结束)」
       * 正好相反。界面要能区分这两件事才说得对。
       */
      deadlineHoursByChannel: {
        xiaohongshu: nullableHours(getSetting(K.deadlineHoursXhs)),
        zhihu: nullableHours(getSetting(K.deadlineHoursZhihu)),
        bilibili: nullableHours(getSetting(K.deadlineHoursBilibili)),
        douyin: nullableHours(getSetting(K.deadlineHoursDouyin)),
      },
    };
  });
  secureHandle("settings:set-auto-publish", (_e, payload: Record<string, string | null>) => {
    const unknown: string[] = [];
    for (const [k, v] of Object.entries(payload)) {
      const key = settingKeyFor(k);
      if (!key) {
        unknown.push(k);
        continue;
      }
      // 注意:"0" 是有效值(开关关闭),不能当空值删掉
      if (v === null || v === "") deleteSetting(key);
      else setSetting(key, v);
    }
    if (unknown.length > 0) {
      console.warn(`[gravity] settings:set-auto-publish 收到未知键,已忽略:${unknown.join(", ")}`);
    }
    return { ok: true };
  });

  // §3 段(PR-C):评论跟进 settings,镜像 AUTO_PUBLISH 同套结构
  secureHandle("settings:get-comment-followup", () => {
    const K = COMMENT_FOLLOWUP_KEYS;
    const D = COMMENT_FOLLOWUP_DEFAULTS;
    return {
      enabled: getSetting(K.enabled) === "1",
      intervalMin: Number(getSetting(K.intervalMin) ?? D.intervalMin),
      staleDays: Number(getSetting(K.staleDays) ?? D.staleDays),
      llmConsent: getSetting(K.llmConsent) === "1",
      // 评审 §3 段(PR-F 后续):关过的 recordId 列表,JSON 数组。
      // 读侧 parse + 裁剪到 DISMISSED_RECORDS_MAX,防止长期使用 settings 单行膨胀。
      // 容错:解析失败 / 非数组 / 元素非字符串 → 返空数组(降级而非抛错)。
      dismissedRecords: parseDismissedRecords(getSetting(K.dismissedRecords)),
    };
  });
  secureHandle(
    "settings:set-comment-followup",
    (_e, payload: Record<string, string | null>) => {
      const unknown: string[] = [];
      for (const [k, v] of Object.entries(payload)) {
        const key = commentFollowupSettingKeyFor(k);
        if (!key) {
          unknown.push(k);
          continue;
        }
        if (v === null || v === "") deleteSetting(key);
        else setSetting(key, v);
      }
      if (unknown.length > 0) {
        console.warn(
          `[gravity] settings:set-comment-followup 收到未知键,已忽略:${unknown.join(", ")}`,
        );
      }
      // 配置改完要重启调度器(评审 #186 🟡2)。
      //
      // 不做的话:用户在 Settings 关掉 enabled,setting 是写进去了,但 timer 还挂着 ——
      // 调度器照跑、照调 LLM,关不掉;stopCommentFollowup() 因此成了没人调用的死代码。
      // 反过来开启也一样,得等下次重启应用才生效。
      // 先 stop 再 start:start 内部读 enabled,关的时候它会自己 return 不挂 timer。
      stopCommentFollowup();
      startCommentFollowup();
      return { ok: true };
    },
  );

  registerReviewMetricsIpc();

  // ---- 评审 §3 段:评论与互动(roadmap §7)----
  // 列评论(自动 + 手动录入)
  secureHandle("comments:list", async (_e, recordId: string) => {
    return listComments(recordId);
  });
  // 手动录入(过渡入口,见 docs/28 §4):用户从平台复制评论贴进来。
  // 没有平台评论 id —— 按设计不参与判重(用户主动贴的,归用户管)。
  secureHandle(
    "comments:add",
    async (
      _e,
      payload: { recordId: string; items: Array<{ authorName?: string; content: string }> },
    ): Promise<{ ok: boolean; added: number; error?: string }> => {
      const items = (payload.items ?? []).filter((i) => i.content?.trim());
      if (items.length === 0) return { ok: false, added: 0, error: "没有可录入的内容" };
      try {
        let added = 0;
        for (const item of items) {
          await addComment({
            recordId: payload.recordId,
            authorName: item.authorName?.trim() || "（未署名）",
            content: item.content.trim(),
            // 平台评论时间拿不到,用录入时刻 —— 与「source=manual」语义一致:
            // 这条是我们记下来的,不是从平台读回来的
            publishedAt: Date.now(),
            likes: 0,
            source: "manual",
            isHighIntent: false,
          });
          added++;
        }
        return { ok: true, added };
      } catch (err) {
        return { ok: false, added: 0, error: err instanceof Error ? err.message : String(err) };
      }
    },
  );
  // 读回评论(浏览器自动化;小红书已实现,其余渠道返「即将开放」)
  secureHandle("comments:collect", async (_e, recordId: string) => {
    return collectCommentsForRecord(recordId);
  });
  // 跑 LLM 聚类 + 高意向识别(pro 档,后台跑):返回 clusters + 高意向 id 列表,
  // 同时把 is_high_intent 回写到 note_comments 表(渲染层可立即用)
  secureHandle(
    "comments:cluster",
    async (
      _e,
      payload: { recordId: string; channel: Channel },
    ): Promise<{ ok: boolean; clusters: CommentCluster[]; highIntentIds: string[] }> => {
      // 没有真实 provider 就不跑:mock 的聚类结果会经 saveCommentClusters 真实落库、
      // 高意向 flag 会真实回写,页面把它们当 AI 结论显示 —— 用户配了 Key 却看到
      // 「(Mock 示例)」文案时会一头雾水。与调度器 commentFollowup.makeProvider()
      // 同一口径(那里 2026-08-27 修过同一个坑)。
      if (!hasRealProvider()) throw new Error(NO_PROVIDER_MSG);
      const provider = currentProvider();
      // 评审 §3.L 联动:env 开启时 fire-and-forget 跑 cluster smoke test
      // (同 provider、同 CORPUS,跑全 4 个 prompt 变体看有没有回归)。
      // 不阻塞生产 —— regression 走 console.warn,日志捞取即可。
      if (process.env.GRAVITY_EVAL_SMOKE === "1") {
        void runClusterEvalSmokeTest(provider)
          .then((result) => {
            if (result.regressionVariants.length === 0) {
              console.log(
                `[comments:cluster] smoke test OK: ${result.totalVariants} 变体,最快 ${result.topVariant.name}(${result.topVariant.latencyMs}ms)`,
              );
            } else {
              console.warn(
                `[comments:cluster] smoke test 回归: ${result.regressionVariants.length}/${result.totalVariants} 变体不达标:`,
                result.regressionVariants
                  .map((v) => `${v.name}: ${v.regressions.join("; ")}`)
                  .join("\n  "),
              );
            }
          })
          .catch((err) => {
            console.warn("[comments:cluster] smoke test 跑失败:", err);
          });
      }
      const comments = await listComments(payload.recordId);
      if (comments.length === 0) {
        return { ok: true, clusters: [], highIntentIds: [] };
      }
      const result = await clusterComments(provider, {
        channel: payload.channel,
        comments: comments.map((c) => ({
          id: c.id,
          content: c.content,
          likes: c.likes,
          authorFollowers: c.authorFollowers,
        })),
      });
      // 持久化:聚类 + 高意向回写
      await saveCommentClusters(
        payload.recordId,
        result.clusters.map((c) => ({
          topic: c.topic,
          count: c.count,
          sampleIds: c.sampleIds,
          sentiment: c.sentiment,
          highIntentCount: c.highIntentCount,
        })),
      );
      // 高意向 flag 回写:批量更新(并发数小,串行即可)
      const highIntentSet = new Set(result.highIntentIds);
      for (const c of comments) {
        const want = highIntentSet.has(c.id);
        if (want !== c.isHighIntent) {
          await updateCommentHighIntent(c.id, want);
        }
      }
      return { ok: true, clusters: result.clusters, highIntentIds: result.highIntentIds };
    },
  );
  // 单条评论 AI 回复草稿(pro 档):跑完后写回 ai_reply 字段
  secureHandle(
    "comments:draft-reply",
    async (
      _e,
      payload: {
        commentId: string;
        channel: Channel;
        productContext?: string;
      },
    ): Promise<{ ok: boolean; draft: string; disclaimer: string }> => {
      const comment = await getComment(payload.commentId);
      if (!comment) {
        return { ok: false, draft: "", disclaimer: "评论不存在" };
      }
      // 同上:不挡的话 mock 草稿会经 updateCommentReply 真实写进 note_comments.ai_reply
      if (!hasRealProvider()) throw new Error(NO_PROVIDER_MSG);
      const provider = currentProvider();
      const reply = await draftReply(provider, {
        channel: payload.channel,
        comment: {
          id: comment.id,
          content: comment.content,
          authorName: comment.authorName,
          authorFollowers: comment.authorFollowers,
        },
        productContext: payload.productContext,
      });
      await updateCommentReply(comment.id, reply.draft);
      return { ok: true, draft: reply.draft, disclaimer: reply.disclaimer };
    },
  );
  // 列已生成的聚类(只读)
  secureHandle("comments:list-clusters", async (_e, recordId: string) => {
    return listCommentClusters(recordId);
  });
  // 列单条评论的跟进草稿历史(PR-C — 供 DataCenter 历史面板)
  secureHandle("comments:list-followups", async (_e, commentId: string) => {
    return listCommentFollowups(commentId);
  });
  // PR-F(评审 #185):列「待应用」跟进草稿(applied_at IS NULL)—— DataCenter 跟进面板
  secureHandle("comments:list-pending-followups", async () => {
    return listPendingCommentFollowups();
  });
  // PR-F:把一条跟进草稿应用回 note_comments.ai_reply + 标记 followup.applied_at
  secureHandle("comments:apply-followup", async (_e, followupId: string) => {
    return applyCommentFollowup(followupId);
  });
  // §3.J(评审 §3):全量评论 —— DataCenter 评论概览 + 跟进面板「原评论」上下文共用
  // (评审 PR-F review 补漏:PR-F preload 已绑 listAll 但主进程没 handler,
  // 跟进面板只能显示「原始评论未加载」,本 commit 把这条链路打通)
  secureHandle("comments:list-all", async () => {
    return listCommentsForActiveProfile();
  });
}
