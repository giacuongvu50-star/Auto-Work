// @gravity/core 公共出口。
// 注意:db/schema 走独立子路径 "@gravity/core/db"(仅主进程使用,避免 drizzle 进渲染包)。

export * from "./types";
export * from "./media/video/explainer";
export * from "./research/topics/external-works";
export * from "./chat/context/chat-context";
export * from "./workspace/profile/profile-guard";
export * from "./workspace/tasks/activity";
export * from "./analytics/growth/metrics-series";
export { HELP_TOPICS, helpIndex, helpTopicById, searchHelp, type HelpTopic } from "./help/topics";
export * from "./publishing/schedule/publish-display";
export * from "./publishing/schedule/publish-schedule";
export * from "./tracks";
export * from "./publishing/review/compliance";
export * from "./providers";
export { describeFetchError, isAbortError } from "./network";
export { AGENT_SYSTEM_PROMPT } from "./prompts/system";
export { CHANNEL_SPECS, channelSpecPrompt } from "./prompts/channels";
export { buildCompliancePrompt } from "./prompts/compliance";
export { imagePromptTemplate, imageSystemPrompt, IMAGE_SYSTEM_PROMPT, DOUYIN_IMAGE_SYSTEM_PROMPT } from "./prompts/imagePromptTemplate";
export { videoPromptTemplate, VIDEO_SYSTEM_PROMPT, DOUYIN_VIDEO_SYSTEM_PROMPT } from "./prompts/videoPromptTemplate";
export { VIDEO_VISUAL_RULES, prepareVideoVisualPrompt } from "./prompts/videoVisualRules";
export {
  PRODUCT_DIAGNOSIS_FRAMEWORK,
  TRACK_MATCHING_FRAMEWORK,
  PERSONAL_POSITIONING_FRAMEWORK,
  PRODUCT_STRATEGY_FRAMEWORK,
  PLAN_30D_FRAMEWORK,
  WEEKLY_REVIEW_FRAMEWORK,
  CONTENT_QUOTES_WORDING_FRAMEWORK,
} from "./prompts/frameworks";
export { completeStructured, stripMeta } from "./engine/structured";
export * from './accounts/coaching/account-coach';
export { accountCoachPrompt } from './prompts/accountCoach';
export { clusterComments, draftReply, type ClusterCommentsInput, type DraftReplyInput } from "./engine/comments";
// 评审 §3 段:批量催更草稿(单 LLM 生成聚合回复,scheduler 用)
export { draftBatchReply, type BatchDraftReplyInput, type ReplyDraft } from "./engine/comments";
// 评审 §3 段:催更 pattern 识别 + 按 recordId 聚合
export { isNudgeComment, groupNudgeByRecord, NUDGE_PATTERNS, type NudgeGroup } from "./engine/nudge";
export { parseManualComments, type ManualCommentInput } from "./collection/comments/comments-import";
export {
  CONVERSATION_TIMEOUT_MS,
  TURN_BUDGET_MS,
  TOOL_HEARTBEAT_MS,
  TOOL_IDLE_TIMEOUT_MS,
} from "./engine/timeouts";
export { diagnoseProduct, type ProductDiagnosisResult } from "./engine/diagnose";
export { recommendTracks, type TrackMatchResult } from "./engine/tracks-match";
export { draftPositioning, type PositioningDraft } from "./engine/positioning";
export { draftProductStrategy, type ProductStrategyDraft } from "./engine/strategy";
export {
  buildCommentInsight,
  formatCommentInsight,
  type CommentInsight,
  type CommentInsightInput,
} from "./engine/comment-insight";
export { addDays, draftPlan, type PlanDraft } from "./engine/plan";
export { summarizePlanDiscussion } from './engine/planDiscussion';
export { reviseVariant, type ReviseInput } from "./engine/revise";
export { computeStaleness, type StaleFlags, type StalenessInput } from "./engine/staleness";
export { buildComplianceReport, generateVariants, DraftMaterialQuestion, type VariantsDraft } from "./engine/generate";
export {
  complianceGuidanceSignature,
  assessVariantCompliance,
  complianceFindingVerdict,
  locateComplianceForVariant,
  reviewComplianceVariants,
} from "./engine/complianceGuidance";
export {
  draftWeeklyReview,
  normalizeWeeklyReviewDraft,
  type WeekDataSnapshot,
  type WeeklyReviewDraft,
} from "./engine/review";
// 评审 §3.L A/B eval:smoke test 联动 production 入口(IPC 层 fire-and-forget 调)
// 注:完整 runCommentsEval 不导出 — 它是 dev/advisory 工具,公开会增加 API surface
export {
  runClusterEvalSmokeTest,
  CLUSTER_SMOKE_THRESHOLDS,
  type ClusterSmokeResult,
  type ClusterSmokeVariant,
} from "./engine/eval/comments-eval";

export * from "./collection/accounts/collection";
export * from "./collection/accounts/account-collection";
export * from "./media/reference/reference-list";
export * from "./publishing/schedule/extension-publish";
export * from "./creative/materials/material-slots";
export * from "./creative/materials/creative-materials";
export * from "./publishing/schedule/zhihu-body";
export * from "./workspace/permissions/consent";
export * from "./chat/memory/chat-memory";
export * from "./prompts/chat-memory";
export * from "./publishing/schedule/published-note";

export * from './accounts/coaching/creator-overview';
export { SHANHAI_DEMO_ID, shanhaiDemoRows } from './workspace/profile/demo-workspace';

export { latestAvailableMetric } from "./analytics/growth/latest-metrics";
export { validateImageCard, imageCardDisplayPoints, fallbackImageCard, type ImageCardCopy } from "./prompts/imageCard";

export { scanImageBrief, type ImageBriefScan } from "./prompts/imageBrief";

export { imageObjectCounts, prepareImageVisualPrompt, assertImageCountsPreserved } from "./prompts/imageVisualConstraints";
export { coverConcept, visualOnlyConcept, requiresImageReference, assertDrawableImageConcept } from './prompts/singleImageBrief';

export { miniProgramCostScene, upgradeLegacyCostConcept } from "./prompts/mediaTaskContext";
export { isTaskMedia, requiresTaskMedia } from "./workspace/tasks/task-media";

export { publishDisplayState } from "./publishing/schedule/publish-display";

export { normalizeVariants, readableVariants } from "./creative/workspace/content-variants";

export { normalizeAsset, normalizeReferenceSource, readableAsset, safeReferenceUrl } from "./creative/materials/asset-input";
export { readableCompliance } from "./publishing/review/compliance-input";

export { adapterRecovery, samePublishedWork, type AdapterRecovery } from './platforms/browser/adapter-recovery';

export * from "./providers/mediaQuality";
export { imageInputIssue } from "./media/images/image-input-readiness";

export { currentImagePageConcept, imagePageVisualConcept } from "./prompts/currentImagePage";
export * from './prompts/videoScript';

export * from './creative/workspace/content-handoff';
export { CONTENT_HANDOFF_FORMAT_POLICY } from './prompts/contentHandoff';

export * from './help/workbench-guide';
export { workbenchGuidePrompt, STRATEGY_CONFIRMED_CONTINUATION, STRATEGY_CONFIRMATION_REQUEST } from './prompts/workbench-guide';
export { guideHelp, type GuideHelp } from './help/guide-help';

export * from "./providers/textModel";
export * from "./workspace/profile/workspace";

export { IMAGE_DIRECTION_RULES, VIDEO_SHOT_DIRECTION_RULES, STORY_CONTINUITY_RULES } from "./prompts/mediaDirection";
export { parsePlanRevisions, planTaskRevision, assertPlanTaskRevisable } from './creative/planning/plan-revision';
export type { PlanTaskRevision, PlanTaskChanges } from './creative/planning/plan-revision';
export { parseTaskMutation, parseReplacementTopic, assertTaskManageable, replacementTask, TASK_BUSY_PUBLISH_STATES } from './workspace/tasks/task-management';
export type { TaskMutation, ReplacementTopic } from './workspace/tasks/task-management';
export { COPY_APPROACHES, COPY_LENGTHS, buildCopyGenerationInstruction, copyGenerationChoices, type CopyGenerationContext } from "./prompts/copyGenerationGuide";
export { PLAN_DIRECTIONS, PLAN_FORMATS, parsePlanPreferences, type PlanPreferences, type PlanPreferencesRequest } from './creative/planning/plan-preferences';

export * from "./prompts/referenceCreative";
export * from "./prompts/creativeResultRecovery";
export * from './providers/creativeSearch';
export * from './prompts/creativeRecommendation';

export { adoptedCreativeAssets } from "./creative/feedback/creative-adoption";

export * from './creative/planning/creative-guidance';
export * from './providers/creativeHotlists';
export * from './prompts/creativeWorks';
export * from './prompts/creativeConversation';
export * from './accounts/tasks/account-task';

export * from "./prompts/guidedVideo";
export * from "./prompts/guidedSpeech";
export * from "./prompts/videoEffect";
export * from './providers/referenceVideos';

export { TASK_REPLACEMENT_PROMPT } from './prompts/taskReplacement';

export { creativeVideoLayout, creativeMotionGeometry, creativeMotionAt } from './media/video/creative-motion';
export type { CreativeMotion, CreativeMotionGeometry } from './media/video/creative-motion';
export * from './research/topics/hot-signal';
export * from './research/topics/topic-discovery';
export * from './research/topics/topic-analysis';
export * from './prompts/topicDiscovery';

export * from "./creative/feedback/creative-feedback";

export * from './creative/workspace/creative-workspace';
export { planningRequest, planningAdjustmentOptions, planningAdjustmentRequest, type PlanningAdjustment } from './prompts/planning';

export * from './media/images/creative-image-brief';
export * from './analytics/growth/growth-learning';
export { analyzeGrowthLearning } from './prompts/growthLearning';

export * from './analytics/growth/growth-diagnosis';
export { CREATIVE_INTENT_TAG, readCreativeIntent } from './creative/planning/creative-intent';
export { creativeIntentContext, selectedCreativeReference } from './prompts/creativeIntent';
export { playbackReference, type PlaybackReference } from './media/reference/playback-reference';
export { playbackReferenceVisionPrompt } from './prompts/playbackReference';
export * from './media/reference/reference-replica';
export * from './prompts/referenceReplica';

export * from "./creative/planning/creative-understanding";
export * from "./prompts/creativeUnderstanding";
export * from "./engine/creativeUnderstanding";

export * from "./prompts/copyOptimization";

export * from "./creative/planning/creative-perspective";
export * from "./prompts/creativePerspective";
export { SCREENPLAY_PERFORMANCE_METHOD } from './prompts/videoDirection';
export { productionStyles, type ProductionStyle } from './production/workflow/production-styles';
export * from './production/workflow/production-video';
export * from './media/reference/reference-region';
export * from './prompts/videoReferenceBrief';

export * from './production/direction/video-script-safety';

export type { ProductionWorkspace, ProductionPreparationView, ProductionJobView, ProductionPrepareInput, ProductionServices } from './production/workflow/production-workspace';
export {productionProgress} from './production/workflow/production-workspace';
export type {ProductionStep} from './production/workflow/production-workspace';
export {videoIdeaSuggestions,videoIdeaPlaceholder,type VideoIdeaSuggestion} from './prompts/videoIdeaSuggestions';

export { blockingActionReview } from './production/workflow/production-review-helpers';

export * from './production/workflow/production-video-prompt';

export { parseMarketingProfile, marketingContext, type MarketingProfile } from './workspace/profile/marketing-profile';
export { MARKETING_GROUNDING_RULES, ORIGINAL_VIDEO_MARKETING_RULES } from './prompts/marketingMethods';
export { productContentBatchPrompt, productContentDraftPrompt, parseProductContentBatchPlan, parseProductContentDraft, PRODUCT_CONTENT_BATCH_LIMIT } from './prompts/productContentBatch';
export type { ProductContentFactSheet, ProductContentMatrixItem, ProductContentBatchPlan, ProductContentDraft } from './prompts/productContentBatch';

export * from './production/direction/production-directing';
export * from './platforms/browser/browser-vision';
export { draftProductionDirecting,directingFramePrompt } from './prompts/productionDirecting';
export * from './production/direction/video-creation-plan';

export * from './creative/workspace/independent-creation';

export { MEDIA_SERVICE_MESSAGES } from './providers/mediaServiceErrors';

export * from './production/workflow/h3-shooting-plan';
export * from './canvas';
export { buildCanvasDirectorPrompt, type CanvasDirectorPromptInput } from './prompts/canvasDirector';

export { selectProductionConcept,reviewPromotionDraft } from './prompts/productionConcept';
