import { contextBridge, ipcRenderer, webUtils } from "electron";

// Windows 无边框一体化标题栏：标记宿主形态并同步深/浅色窗口控制按钮配色（不暴露额外控制接口）
if (process.platform === "win32" && process.isMainFrame) {
  window.addEventListener("DOMContentLoaded", () => {
    const root = document.documentElement;
    root.dataset.windowChrome = "win32-frameless";
    const syncCaptionTheme = () => {
      ipcRenderer.send("gravity:caption-theme", root.dataset.theme === "dark");
    };
    new MutationObserver(syncCaptionTheme).observe(root, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    syncCaptionTheme();
  }, { once: true });
}
// type-only 导入:编译期擦除,不会把 core 打进 preload 包
import type {
  AdapterRecovery,
  Asset,
  Channel,
  ChatMessage,
  Comment,
  CommentCluster,
  CommentFollowup,
  GeneratedContent,
  ImageCardCopy,
  MediaAccount,
  Plan,
  PlanTask,
  Profile,
  PublishJob,
  PublishJobStatusName,
  PublishOverviewItem,
  PublishRecord,
  WeeklyReview,
  WorkbenchState,
} from "@gravity/core";

export interface KeyStatus {
  configured: boolean;
  encrypted: boolean;
  envFallback: boolean;
  accessError?: string;
}

export interface TestKeyResult {
  ok: boolean;
  message: string;
}

export interface AppInfo {
  version: string;
  platform: string;
  userData: string;
}

export interface AuthSessionView {
  email: string | null;
}

export interface ChatMessageView {
  id: string;
  sessionId: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  toolName?: string;
  createdAt: number;
  /** 发这条消息时用户在看什么(只有 user 消息会有);历史里的徽章读它 */
  viewContext?: import("@gravity/core").ChatViewContext;
}

/** P2-3 附件信息(主进程返回,渲染层渲染 chip + LLM 时读 filePath 拿内容) */
export interface ChatAttachmentView {
  id: string;
  name: string;
  size: number;
  ext: string;
  filePath: string;
}

export type ChatEventView =
  | { type: "delta"; text: string }
  | { type: "segment"; content: string }
  | { type: "tool-start"; name: string; label: string; args?: string }
  | {
      type: "tool-end";
      name: string;
      label: string;
      ok: boolean;
      summary: string;
      result?: string;
      errorMessage?: string;
    }
  | {
      /** 评审 #154 真实 dogfooding:长工具执行期间(抓页 / 落库可能 30s+)每 10s
       * 由主进程发送一次心跳,渲染层收到后重置 60s 流超时定时器,避免「流实际在跑
       * 但 60s 没事件」被用户侧误报「对话等待超时」。 */
      type: "tool-progress";
      name: string;
    }
  | { type: "state-changed"; chatReset?: boolean }
  | { type: "workspace-started"; sessionId: string; messages: ChatMessage[] }
  | {
      /** 评审 #XXX:strategy / plan 显式重算进度(全局 RecomputeIndicator 订阅)。
       * status=null 表示任务结束(成功);status.error 表示失败。 */
      type: "recompute-status-changed";
      status:
        | { kind: "strategy" | "plan"; status: "running" }
        | { kind: "strategy" | "plan"; status: "error"; error: string }
        | null;
    }
  | { type: "done"; content: string;
      /** 本次对话累计 token 用量(本轮 response 跑完为止) */
      usage?: { prompt: number; completion: number; total: number };
      /** 模型推理过程(只 reasoning 模型如 deepseek-v4-pro 有)。前端折叠展示 */
      reasoning?: string }
  | { type: "error"; message: string };

// 评审 #177:②段打通平台——自动发布事件订阅
export type PublishEventView =
  | { type: "job-queued"; job: { id: string; taskId: string; accountId: string; channel: string; status: string; scheduledAt: number; createdAt: number } }
  | { type: "job-started"; jobId: string }
  | { type: "job-progress"; jobId: string; status: string; message?: string }
  | { type: "job-success"; jobId: string; noteUrl: string }
  | { type: "job-failed"; jobId: string; error: string; willRetry: boolean }
  | { type: "health-degraded"; accountId: string; dropPct: number; noteUrl?: string }
  | { type: "consent-needed"; accountId: string; message: string }
  | { type: "record-verification"; recordId: string; taskId: string; suspected: boolean };

const api = {
  creativeWorkspace: {
    restore: (profileId:string,id:string,revision:number,versionId:string):Promise<import('../shared/creativeWorkspace').CreativeWork> => ipcRenderer.invoke('creative-work:restore',profileId,id,revision,versionId),
    list: (profileId:string):Promise<import('../shared/creativeWorkspace').CreativeWork[]> => ipcRenderer.invoke('creative-work:list',profileId),
    create: (profileId:string):Promise<import('../shared/creativeWorkspace').CreativeWork> => ipcRenderer.invoke('creative-work:create',profileId),
    send: (profileId:string,id:string,revision:number,message:string):Promise<import('../shared/creativeWorkspace').CreativeWork> => ipcRenderer.invoke('creative-work:send',profileId,id,revision,message),
    stop: (profileId:string,id:string):Promise<void> => ipcRenderer.invoke('creative-work:stop',profileId,id),
    generate: (profileId:string,id:string,revision:number,mediaId:string):Promise<import('../shared/creativeWorkspace').CreativeWork> => ipcRenderer.invoke('creative-work:generate',profileId,id,revision,mediaId),
    openMedia: (profileId:string,id:string,mediaId:string):Promise<void> => ipcRenderer.invoke('creative-work:open-media',profileId,id,mediaId),
  },
  browserWorkspace: {
    xhsDraft: (profileId: string, taskId: string, variantId: string, expectedId?: string):
      Promise<{ name: string; id: string; count: number }> =>
      ipcRenderer.invoke('browser-workspace:xhs-draft', profileId, taskId, variantId, expectedId),
    onReveal: (callback: (request: { profileId: string }) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, request: { profileId: string }) => callback(request);
      ipcRenderer.on('browser-workspace:reveal', listener);
      return () => ipcRenderer.removeListener('browser-workspace:reveal', listener);
    },
    state: (profileId: string): Promise<import('../shared/browserWorkspace').BrowserWorkspaceState> => ipcRenderer.invoke('browser-workspace:state', profileId),
    command: (profileId: string, command: import('../shared/browserWorkspace').WorkspaceCommand): Promise<import('../shared/browserWorkspace').BrowserWorkspaceState> => ipcRenderer.invoke('browser-workspace:command', profileId, command),
    bounds: (profileId: string, bounds: import('../shared/browserWorkspace').WorkspaceBounds, visible: boolean): Promise<void> => ipcRenderer.invoke('browser-workspace:bounds', profileId, bounds, visible),
    hide: (): Promise<void> => ipcRenderer.invoke('browser-workspace:hide'),
    onState: (callback: (state: import('../shared/browserWorkspace').BrowserWorkspaceState) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: import('../shared/browserWorkspace').BrowserWorkspaceState) => callback(state);
      ipcRenderer.on('browser-workspace:state', listener);
      return () => ipcRenderer.removeListener('browser-workspace:state', listener);
    },
  },
  topics: {
    state: (profileId:string):Promise<import('@gravity/core').TopicDiscovery> => ipcRenderer.invoke('topics:state',profileId),
    turn: (profileId:string,revision:string,requestId:string,message:string):Promise<import('@gravity/core').TopicDiscovery> => ipcRenderer.invoke('topics:turn',profileId,revision,requestId,message),
    confirm: (profileId:string,revision:string,refresh?:boolean):Promise<import('@gravity/core').TopicDiscovery> => ipcRenderer.invoke('topics:confirm',profileId,revision,refresh),
    createTask: (profileId:string,revision:string,suggestionId:string):Promise<{taskId:string;kind:'image'|'video'}> => ipcRenderer.invoke('topics:createTask',profileId,revision,suggestionId),
    createHotspotTask: (profileId:string,revision:string,itemId:string):Promise<{taskId:string;kind:'image'|'video'}> => ipcRenderer.invoke('topics:createHotspotTask',profileId,revision,itemId),
    /** 临时查看另一平台的热点；只读，不改变方向，也不写入选题状态。 */
    platformHot: (profileId:string,revision:string,platform:'xiaohongshu'|'douyin'):Promise<import('@gravity/core').TopicPlatformHot> => ipcRenderer.invoke('topics:platform-hot',profileId,revision,platform),
  },
  settings: {
    creationAccess: (): Promise<{ text: "mock" | "deepseek" | "proxy"; minimax: boolean }> =>
      ipcRenderer.invoke("settings:creation-access"),
    avatar: (): Promise<{ dataUrl: string | null }> => ipcRenderer.invoke("settings:get-avatar"),
    pickAvatar: (): Promise<{ dataUrl: string } | null> => ipcRenderer.invoke("settings:pick-avatar"),
    clearAvatar: (): Promise<{ dataUrl: null }> => ipcRenderer.invoke("settings:clear-avatar"),
    retryKeyAccess: (provider: "deepseek" | "minimax"): Promise<KeyStatus> => ipcRenderer.invoke("settings:retry-key-access", provider),
    keyStatus: (): Promise<KeyStatus> => ipcRenderer.invoke("settings:key-status"),
    setKey: (key: string): Promise<KeyStatus> => ipcRenderer.invoke("settings:set-key", key),
    clearKey: (): Promise<KeyStatus> => ipcRenderer.invoke("settings:clear-key"),
    /** MiniMax(海螺)Key:图片生成用的 BYOK key,与 DeepSeek 分开存 */
    minimaxKeyStatus: (): Promise<KeyStatus> => ipcRenderer.invoke("settings:minimax-key-status"),
    minimaxSetKey: (key: string): Promise<KeyStatus> => ipcRenderer.invoke("settings:minimax-set-key", key),
    minimaxClearKey: (): Promise<KeyStatus> => ipcRenderer.invoke("settings:minimax-clear-key"),
    minimaxTestKey: (): Promise<TestKeyResult> => ipcRenderer.invoke("settings:minimax-test-key"),
    /** 评审 #4:启动 safeStorage 检查状态(Settings 显示警告徽章用) */
    localMedia: (): Promise<string> => ipcRenderer.invoke("settings:local-media"),
    closeMode: (mode?: string): Promise<string> => ipcRenderer.invoke("settings:close-mode", mode),
    safeStorageStatus: (): Promise<{ available: boolean; required: boolean }> =>
      ipcRenderer.invoke("settings:safe-storage-status"),
    testKey: (): Promise<TestKeyResult> => ipcRenderer.invoke("settings:test-key"),
    apiUrl: (): Promise<{ stored: string | null; effective: string | null }> =>
      ipcRenderer.invoke("settings:get-api-url"),
    setApiUrl: (url: string): Promise<{ stored: string | null; effective: string | null }> =>
      ipcRenderer.invoke("settings:set-api-url", url),
    storageStats: (): Promise<{ dataDir: string; assetsBytes: number; canvasBytes: number; cacheBytes: number }> =>
      ipcRenderer.invoke("settings:storage-stats"),
    clearCache: (): Promise<{ removedFiles: number; freedBytes: number }> =>
      ipcRenderer.invoke("settings:clear-cache"),
    openDataDir: (): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke("settings:open-data-dir"),
  },
  app: {
    info: (): Promise<AppInfo> => ipcRenderer.invoke("app:info"),
    /**
     * 用系统默认程序打开一个素材文件(视频的「用系统播放器打开」)。
     * 主进程只放行**素材目录内**的路径 —— 这是个能拉起外部程序的入口,不能敞开。
     */
    openPath: (filePath: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke("shell:open-path", filePath),
  },
  privacy: {
    status: ():Promise<{request:{id:string;status:string;updatedAt:string}|null}> => ipcRenderer.invoke("privacy:status"),
    action: (action:"export"|"request"|"cancel",password:string):Promise<{ok?:boolean;cancelled?:boolean;message?:string}> => ipcRenderer.invoke("privacy:action",action,password),
  },
  auth: {
    requestPasswordReset: (email:string):Promise<void> => ipcRenderer.invoke("auth:forgot-password",email),
    session: (): Promise<AuthSessionView> => ipcRenderer.invoke("auth:session"),
    signIn: (email: string, password: string): Promise<AuthSessionView> =>
      ipcRenderer.invoke("auth:sign-in", email, password),
    register: (email: string, password: string): Promise<AuthSessionView> =>
      ipcRenderer.invoke("auth:register", email, password),
    signOut: (): Promise<AuthSessionView> => ipcRenderer.invoke("auth:sign-out"),
  },
  chat: {
    acceptContentHandoff: (sessionId:string,messageId:string):Promise<{taskId:string;variantId:string;profileId:string;reused:boolean}|{blocked:'strategy-confirmation'|'strategy-missing';profileId:string}> => ipcRenderer.invoke('chat:accept-content-handoff',sessionId,messageId),
    autoArchive: (sessionId: string): Promise<{ count: number; lastAt?: number } | null> =>
      ipcRenderer.invoke("chat:auto-archive", sessionId),
    memory: (sessionId: string): Promise<import("@gravity/core").ChatMemorySnapshot & { offline?: boolean }> =>
      ipcRenderer.invoke("chat:memory", sessionId),
    archive: (sessionId: string): Promise<import("@gravity/core").ChatMemorySnapshot> =>
      ipcRenderer.invoke("chat:archive", sessionId),
    updateMemory: (sessionId: string, command: import("@gravity/core").MemoryCommand): Promise<import("@gravity/core").ChatMemorySnapshot> =>
      ipcRenderer.invoke("chat:update-memory", sessionId, command),
    startLine: (line: "product" | "personal"): Promise<{ sessionId: string; messages: ChatMessageView[] }> =>
      ipcRenderer.invoke("chat:start-line", line),
    send: (
      text: string,
      attachments?: ChatAttachmentView[],
      /** 发这句话时用户在看什么(docs/43 §2.2);主进程会 sanitize 后入库 + 拼进本轮系统消息 */
      viewContext?: import("@gravity/core").ChatViewContext,
    ): Promise<{ accepted: boolean }> => ipcRenderer.invoke("chat:send", text, attachments, viewContext),
    /** P2-3:弹文件选择器,把选中的文本文件复制到 userData/attachments/<profileId>/,返回元数据 */
    pickMedia: (): Promise<ChatAttachmentView[]> => ipcRenderer.invoke("chat:pick-media"),
    pickAttachments: (): Promise<ChatAttachmentView[]> => ipcRenderer.invoke("chat:pick-attachments"),
    /** P2-5:弹保存对话框,把内容写到用户选择的路径;用户取消返回 null */
    exportMarkdown: (payload: { defaultName: string; content: string }): Promise<string | null> =>
      ipcRenderer.invoke("chat:export-markdown", payload),
    cancel: (): Promise<void> => ipcRenderer.invoke("chat:cancel"),
    isGenerating: (): Promise<boolean> => ipcRenderer.invoke("chat:is-generating"),
    history: (): Promise<{ sessionId: string | null; messages: ChatMessageView[] }> =>
      ipcRenderer.invoke("chat:history"),
    listSessions: (): Promise<{ id: string; title: string; createdAt: number }[]> =>
      ipcRenderer.invoke("chat:list-sessions"),
    newSession: (): Promise<{ sessionId: string; title: string }> =>
      ipcRenderer.invoke("chat:new-session"),
    switchSession: (sessionId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("chat:switch-session", sessionId),
    deleteSession: (sessionId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("chat:delete-session", sessionId),
    onEvent: (handler: (event: ChatEventView) => void): (() => void) => {
      const listener = (_e: unknown, payload: ChatEventView): void => handler(payload);
      ipcRenderer.on("chat:event", listener);
      return () => {
        ipcRenderer.removeListener("chat:event", listener);
      };
    },
  },
  planPreferences: {
    pending: (): Promise<import("@gravity/core").PlanPreferencesRequest | null> => ipcRenderer.invoke("plan:preferences:get"),
    answer: (id: string, value: import("@gravity/core").PlanPreferences | null): Promise<void> => ipcRenderer.invoke("plan:preferences:answer", id, value),
    subscribe: (handler: (value: import("@gravity/core").PlanPreferencesRequest | null) => void): (() => void) => {
      const listener = (_e: Electron.IpcRendererEvent, value: import("@gravity/core").PlanPreferencesRequest | null) => handler(value);
      ipcRenderer.on("plan:preferences", listener);
      return () => ipcRenderer.removeListener("plan:preferences", listener);
    },
  },
  growthLearning: {
    state: (profileId:string):Promise<import('@gravity/core').GrowthLearningState> => ipcRenderer.invoke('growth-learning:state',profileId),
    control: (profileId:string,command:'refresh'|'pause'|'resume'):Promise<void> => ipcRenderer.invoke('growth-learning:control',profileId,command),
    adopt: (input:import('@gravity/core').GrowthAdoption):Promise<{taskId:string}> => ipcRenderer.invoke('growth-learning:adopt',input),
    onChanged: (handler:()=>void):(()=>void) => {const listener=()=>handler();ipcRenderer.on('growth-learning:changed',listener);return ()=>ipcRenderer.removeListener('growth-learning:changed',listener);},
  },
  accountCoach: {
    automation:(profileId:string,command:'refresh'|'pause'|'resume'):Promise<void>=>ipcRenderer.invoke('account-coach:automation',profileId,command),
    onChanged:(handler:()=>void):(()=>void)=>{const listener=()=>handler();ipcRenderer.on('account-coach:changed',listener);return ()=>ipcRenderer.removeListener('account-coach:changed',listener);},
    state:(profileId:string):Promise<import('@gravity/core').AccountCoachState>=>ipcRenderer.invoke('account-coach:state',profileId),
    run:(input:import('@gravity/core').AccountCoachInput):Promise<import('@gravity/core').AccountCoachResult>=>ipcRenderer.invoke('account-coach:run',input),
    saveKnowledge:(input:{profileId:string;title:string;body:string;sourceRecordId?:string}):Promise<string>=>ipcRenderer.invoke('account-coach:knowledge',input),
    completeStep:(profileId:string,step:number):Promise<import('@gravity/core').AccountJourney>=>ipcRenderer.invoke('account-coach:step',profileId,step),
  },
  workbench: {
    createAccountTask: (input:import('@gravity/core').AccountTaskInput):Promise<{taskId:string;profileId:string;reused:boolean}> => ipcRenderer.invoke('workbench:create-account-task',input),
    guide: (request?:{taskId?:string;variantId?:string}):Promise<import("@gravity/core").WorkbenchGuide> => ipcRenderer.invoke("workbench:guide",request),
    state: (): Promise<WorkbenchState> => ipcRenderer.invoke("workbench:state"),
    updateProfile: (fields: Record<string, unknown>): Promise<WorkbenchState> =>
      ipcRenderer.invoke("workbench:update-profile", fields),
    reset: (): Promise<WorkbenchState> => ipcRenderer.invoke("workbench:reset"),
    confirmStrategy: (expectedId?:string): Promise<WorkbenchState> => ipcRenderer.invoke("workbench:confirm-strategy",expectedId),
    /** 编辑已存在策略(评审 §3 段"策略可改"):传入完整 strategy 对象,服务端整体覆盖保存,
     *  confirmedAt 保留(编辑不改"已确认"状态)。返新 workbench state。 */
    updateStrategy: (id: string, strategy: unknown): Promise<WorkbenchState> =>
      ipcRenderer.invoke("workbench:update-strategy", { id, strategy }),
    /** 评审 #XXX:档案/诊断/策略/计划 四者时间戳的 stale 标记 */
    staleInfo: (): Promise<import("@gravity/core").StaleFlags> => ipcRenderer.invoke("workbench:stale-info"),
    /** 显式重算 strategy(走 LLM + 落库 + emit state-changed),fire-and-forget */
    recomputeStrategy: (): Promise<{ started: boolean }> => ipcRenderer.invoke("workbench:recompute-strategy"),
    /** 显式重算 plan(走 LLM + 落库 + emit plan:event changed),fire-and-forget */
    recomputePlan: (discussion?: {profileId: string; instructions: string}): Promise<{ started: boolean }> => ipcRenderer.invoke("workbench:recompute-plan", discussion),
    /** 当前重算进度(running / error / null) */
    recomputeStatus: (): Promise<import("../main/recomputeStatus").RecomputeStatus | null> => ipcRenderer.invoke("workbench:recompute-status"),
  },
  profiles: {
    create: (input: import("@gravity/core").WorkspaceStartInput): Promise<{ profileId: string; sessionId: string }> => ipcRenderer.invoke("profiles:create", input),
    recoverable: (): Promise<import("@gravity/core").RecoverableWorkspace[]> => ipcRenderer.invoke("profiles:recoverable"),
    createDemo: (): Promise<{ profileId: string }> => ipcRenderer.invoke("profiles:create-demo"),
    list: (): Promise<Profile[]> => ipcRenderer.invoke("profiles:list"),
    /** M2 起推荐用 archive:语义「移到回收站」(软删,15 天后自动清除) */
    archive: (profileId: string): Promise<WorkbenchState> => ipcRenderer.invoke("profiles:archive", profileId),
    /** 兼容旧名 = archive;语义已变为归档 */
    remove: (profileId: string): Promise<WorkbenchState> => ipcRenderer.invoke("profiles:delete", profileId),
    /** 重命名任意档案(可改非活跃);空名 / 超 50 字抛错。 */
    rename: (profileId: string, name: string): Promise<WorkbenchState> =>
      ipcRenderer.invoke("profiles:rename", profileId, name),
    /** 列出归档中的档案(回收站 UI) */
    listArchived: (): Promise<Profile[]> => ipcRenderer.invoke("profiles:list-archived"),
    /** 还原归档档案 */
    restore: (profileId: string): Promise<WorkbenchState> => ipcRenderer.invoke("profiles:restore", profileId),
    /** 永久清除档案(回收站「永久删除」按钮) */
    purge: (profileId: string): Promise<WorkbenchState> => ipcRenderer.invoke("profiles:purge", profileId),
    switch: (profileId: string): Promise<{ ok: boolean; profileId: string }> => ipcRenderer.invoke("profiles:switch", profileId),
    discardDraft: (): Promise<WorkbenchState> => ipcRenderer.invoke("profiles:discard-draft"),
  },
  creations: {
    rename: (id:string,title:string):Promise<import('@gravity/core').PlanTask> => ipcRenderer.invoke('creation:rename',id,title),
    remove: (ids:string[]):Promise<{deleted:number}> => ipcRenderer.invoke('creation:delete',ids),
    list: (): Promise<import('@gravity/core').PlanTask[]> => ipcRenderer.invoke('creation:list'),
    tasks: (): Promise<import('@gravity/core').PlanTask[]> => ipcRenderer.invoke('creation:tasks'),
    create: (input: {profileId:string;topic:string;goal:string;channel:import('@gravity/core').Channel;format:import('@gravity/core').ContentFormat}): Promise<import('@gravity/core').PlanTask> => ipcRenderer.invoke('creation:create',input),
  },
  plan: {
    reviseTask: (input: import('@gravity/core').PlanTaskRevision): Promise<void> =>
      ipcRenderer.invoke('plan:revise-task', input),
    proposeReplacement: (taskId: string, revision: string, preference?: string): Promise<import('@gravity/core').TaskMutation> =>
      ipcRenderer.invoke('plan:propose-replacement', taskId, revision, preference),
    manageTask: (input: Omit<import('@gravity/core').TaskMutation, 'profileId'> & {profileId?: string}): Promise<{taskId?: string}> =>
      ipcRenderer.invoke('plan:manage-task', input),
    get: (): Promise<{ plan: Plan; tasks: PlanTask[] } | null> => ipcRenderer.invoke("plan:get"),
    addTask: (input: { date: string; channel: string; format: string; topic: string; angle?: string; goal: string }): Promise<PlanTask> =>
      ipcRenderer.invoke("plan:add-task", input),
    updateTaskStatus: (taskId: string, status: string): Promise<boolean> =>
      ipcRenderer.invoke("plan:update-task-status", { taskId, status }),
    /** 旧计划知乎问答 → 长文；服务端/本地同时改任务、内容并去掉素材占位。 */
    repairLegacyZhihuAnswer: (taskId: string): Promise<{ contentId?: string | null }> =>
      ipcRenderer.invoke("plan:repair-legacy-answer", taskId),
    /** 评审 §3 段"清理任务":清空某计划的所有任务(plan 保留)。返 { ok, deleted }。 */
    clearTasks: (planId: string): Promise<{ ok: boolean; deleted: number }> =>
      ipcRenderer.invoke("plan:clear-tasks", planId),
    /**
     * §3 M2 段(Plan F Phase 5):根据 plan_task(topic/angle/goal/channel)生成 image
     * 或 video prompt 字符串。无 deepseek BYOK key 时走模板拼接 mock fallback。
     * ContentWorkshop 选 task 后调,预填 ImageStudio / VideoStudio 的 prompt textarea。 */
    generatePrompt: (payload: {
      taskId: string;
      variantId?: string;
      kind: "image" | "video";
      imageStyle?: string;
      imageModelId?: string;
      imageAspectRatio?: import('@gravity/core').ImageAspectRatio;
      imageReferenceId?: string;
      imageCount?: number;
      imagePurpose?: "cover" | "illustration";
      imageConcept?: string;
      imageContext?: string;
      imageQuality?: import("@gravity/core").ImageQuality;
      imageBrief?: { label: string; sourceText: string };
      videoDurationSec?: number;
      videoModelId?: import("@gravity/core").VideoModelId;
    }): Promise<{
      ok: boolean;
      prompt?: string;
      card?: ImageCardCopy;
      analysis?: import("@gravity/core").ImageBriefScan;
      prompts?: { title: string; prompt: string; card?: ImageCardCopy }[];
      error?: string;
      /** ok:true 但正文来自模板兜底(模型没给出可用输出)—— UI 提示「可手动改」 */
      usedTemplate?: boolean;
      notice?: string;
    }> => ipcRenderer.invoke("plan:generate-prompt", payload),
    onCreated: (handler: (event: {profileId:string;planId:string}) => void): (() => void) => {
      const listener = (_event: unknown, payload: {created?: {profileId:string;planId:string}}): void => { if (payload?.created) handler(payload.created); };
      ipcRenderer.on("plan:event", listener);
      return () => { ipcRenderer.removeListener("plan:event", listener); };
    },
    onEvent: (handler: () => void): (() => void) => {
      const listener = (): void => handler();
      ipcRenderer.on("plan:event", listener);
      return () => {
        ipcRenderer.removeListener("plan:event", listener);
      };
    },
  },
  content: {
    page: (options: { query?: string; cursor?: string }): Promise<{ contents: import("@gravity/core").GeneratedContent[]; total: number; nextCursor: string | null }> => ipcRenderer.invoke("content:page", options),
    history: (contentId:string):Promise<import("../main/analytics/growth/contentHistory").CopyRevision[]> => ipcRenderer.invoke("content:history",contentId),
    optimizeVariant: (payload: { taskId: string; contentId: string; variantId: string; instruction: string }): Promise<{ ok: boolean; draft?: { title: string; body: string; hashtags: string[]; coverIdea?: string; mediaPlan?: string[] }; error?: string }> => ipcRenderer.invoke("content:optimize-variant", payload),
    rewriteCompliance: (payload: { taskId: string; contentId: string; variantId: string }): Promise<{ ok: boolean; contentId?: string; variantId?: string; error?: string }> => ipcRenderer.invoke("content:rewrite-compliance", payload),
    generationState: (taskId: string): Promise<import('../main/creative/drafts/draftGeneration').DraftRunState> => ipcRenderer.invoke('content:generation-state', taskId),
    stopGeneration: (taskId: string): Promise<{stopping:boolean}> => ipcRenderer.invoke('content:stop-generation', taskId),
    generate: (taskId: string, format?: "note" | "video_script", instruction?: string, materialReply?: {question:string;answer:string}): Promise<import("@gravity/core").ContentGenerationResult> =>
      ipcRenderer.invoke("content:generate", taskId, format, instruction, materialReply),
    get: (contentId: string): Promise<GeneratedContent | null> => ipcRenderer.invoke("content:get", contentId),
    update: (
      contentId: string,
      patch: { variants: unknown[]; usedAssetIds?: string[]; expectedRevision?: string },
    ): Promise<GeneratedContent | null> => ipcRenderer.invoke("content:update", contentId, patch),
    list: (): Promise<GeneratedContent[]> => ipcRenderer.invoke("content:list"),
    /** 硬删除一条生成内容(素材库「生成内容」tab 用)。返 true=删了 / false=未找到。 */
    remove: (contentId: string): Promise<boolean> =>
      ipcRenderer.invoke("content:remove", contentId),
    /** 一键打包导出套图/成片与发布文案到本地文件夹 */
    exportBundle: (payload: {
      title: string;
      copyText?: string;
      mediaItems: Array<{ path: string; label?: string }>;
      openFolder?: boolean;
    }): Promise<import("../main/contentBundleExport").ExportBundleResult> =>
      ipcRenderer.invoke("content:export-bundle", payload),
    /** 自由画布作品确认审核通过并持久化落库 */
    approveCanvas: (contentId: string): Promise<{ ok: boolean; taskId?: string; error?: string }> =>
      ipcRenderer.invoke("content:approve-canvas", contentId),
  },
  // 评审 #XXX:image / video 生成(mock 链路;真 BYOK 由上游 PR 合 main 后替换 provider 实现)
  promptJobs: {
    list: ():Promise<import('../main/media/usage/promptQueue').PromptJob[]> => ipcRenderer.invoke('prompt-jobs:list'),
    start: (request:import('../main/media/usage/promptQueue').PromptRequest):Promise<{id:string}> => ipcRenderer.invoke('prompt-jobs:start',request),
    resume: (id:string):Promise<void> => ipcRenderer.invoke('prompt-jobs:resume',id),
    cancel: (id:string):Promise<void> => ipcRenderer.invoke('prompt-jobs:cancel',id),
    onChanged: (handler:()=>void):(()=>void) => {const listener=()=>handler();ipcRenderer.on('prompt-jobs:changed',listener);return ()=>ipcRenderer.removeListener('prompt-jobs:changed',listener);},
  },
  generationBudget: {
    get: (taskId:string): Promise<import("../main/media/usage/generationBudget").GenerationBudget> => ipcRenderer.invoke("generation-budget:get", taskId),
  },
  mediaJobs: {
    list: (): Promise<import("../main/media/usage/mediaQueue").MediaJob[]> => ipcRenderer.invoke("media-jobs:list"),
    start: (request: import("../main/media/usage/mediaQueue").MediaJobRequest): Promise<{id:string}> => ipcRenderer.invoke("media-jobs:start",request),
    cancel: (id:string):Promise<void> => ipcRenderer.invoke("media-jobs:cancel",id),
    pause: (id:string):Promise<void> => ipcRenderer.invoke("media-jobs:pause",id),
    resume: (id:string):Promise<void> => ipcRenderer.invoke("media-jobs:resume",id),
    onChanged: (handler:()=>void): (()=>void) => { const listener=()=>handler();ipcRenderer.on("media-jobs:changed",listener);return ()=>ipcRenderer.removeListener("media-jobs:changed",listener); },
  },
  image: {
    pickReference: (): Promise<{ ok: boolean; reference?: { id: string; name: string; preview: string } | null; error?: string }> => ipcRenderer.invoke("image:pick-reference"),
    releaseReference: (id: string): Promise<void> => ipcRenderer.invoke("image:release-reference", id),
    generate: (payload: {
      prompt: string;
      taskId?: string;
      referenceImageId?: string;
      imagePurpose?: "cover" | "illustration";
      card?: ImageCardCopy;
      quality?: "quick" | "standard";
      /** 模型(image-01 / image-01-live);不传 = 默认档。清单见 core 的 IMAGE_MODELS */
      modelId?: string;
      aspectRatio?: "1:1" | "3:4" | "4:3" | "16:9" | "9:16";
      /** 画风(用户自选);只有 image-01-live 吃它 */
      style?: string;
    }): Promise<{
      ok: boolean;
      assetId?: string;
      contentId?: string;
      filePath?: string;
      mimeType?: string;
      /** true = 这次是 Mock 占位产物(真图片模型未接),界面要如实说明而不是假装成功 */
      placeholder?: boolean;
      error?: string;
      notice?: string;
      qualityRejected?: boolean;
    }> => ipcRenderer.invoke("image:generate", payload),
    // 今日额度走的是共用的 `quota.get(kind)`(见下面的 quota 命名空间)——
    // 图片与视频的取数、缓存、兜底是同一套,只是数不同。
    // 原先这里还有 getModels —— 已删:它返的是 M2 时代的 mock 清单,渲染层从没调用过。
    // 模型清单现在只从 @gravity/core 的 IMAGE_MODELS 读(那是 UI 与主进程共用的唯一真源)。
  },
  replica: {
    configuration: ():Promise<import('../main/media/reference/replicaAnalysis').VideoAnalysisAvailability & {generationConfigured:boolean}> => ipcRenderer.invoke('replica:configuration'),
    state: (taskId:string):Promise<import('../main/media/reference/referenceReplica').ReplicaState> => ipcRenderer.invoke('replica:state',taskId),
    plan: (taskId:string,referenceId:string,options:import('@gravity/core').ReplicaOptions,manual:boolean):Promise<import('@gravity/core').ReplicaPlan> => ipcRenderer.invoke('replica:plan',taskId,referenceId,options,manual),
    revise: (taskId:string,planId:string,edit:Pick<import('@gravity/core').ReplicaPlan,'options'|'continuity'|'shots'> & {cuts?:number[]}):Promise<import('@gravity/core').ReplicaPlan> => ipcRenderer.invoke('replica:revise',taskId,planId,edit),
    generate: (taskId:string,planId:string,shotId:string,redoFrom?:string):Promise<import('../main/media/usage/mediaQueue').MediaJob> => ipcRenderer.invoke('replica:generate',taskId,planId,shotId,redoFrom),
    resume: (taskId:string,planId:string,jobId:string,confirmedNotSubmitted?:boolean):Promise<import('../main/media/usage/mediaQueue').MediaJob> => ipcRenderer.invoke('replica:resume',taskId,planId,jobId,confirmedNotSubmitted),
    render: (taskId:string,planId:string,shotId:string):Promise<import('../main/media/reference/referenceReplica').ReplicaOutput> => ipcRenderer.invoke('replica:render',taskId,planId,shotId),
    cutFrames: (taskId:string,planId:string):Promise<import('../main/media/reference/replicaCutFrames').ReplicaCutFrames[]> => ipcRenderer.invoke('replica:cutFrames',taskId,planId),
    preview: (taskId:string,assetId:string):Promise<string> => ipcRenderer.invoke('replica:preview',taskId,assetId),
    review: (taskId:string,planId:string,shotId:string,outputId:string):Promise<import('../main/media/reference/referenceReplica').ReplicaReview> => ipcRenderer.invoke('replica:review',taskId,planId,shotId,outputId),
    judge: (taskId:string,planId:string,shotId:string,outputId:string,accepted:boolean,note?:string):Promise<void> => ipcRenderer.invoke('replica:judge',taskId,planId,shotId,outputId,accepted,note),
    compose: (taskId:string,planId:string):Promise<import('@gravity/core').Asset> => ipcRenderer.invoke('replica:compose',taskId,planId),
    handoffCanvas: (taskId:string,planId:string,autoRun?:boolean):Promise<string> => ipcRenderer.invoke('replica:handoff-canvas',taskId,planId,autoRun),
  },
  productionStudio: {
    state: (taskId:string):Promise<{record:import('@gravity/core').DirectingRecord|null;characters:import('@gravity/core').ProductionCharacter[];images:{id:string;title:string;filePath?:string}[]}> => ipcRenderer.invoke('production-studio:state',taskId),
    save: (taskId:string,revision:string|null,plan:import('@gravity/core').ProductionDirecting):Promise<import('@gravity/core').DirectingRecord> => ipcRenderer.invoke('production-studio:save',taskId,revision,plan),
    character: (taskId:string,character:import('@gravity/core').ProductionCharacter):Promise<import('@gravity/core').ProductionCharacter> => ipcRenderer.invoke('production-studio:character',taskId,character),
    draft: (taskId:string,intent:string,plan:import('@gravity/core').ProductionDirecting,scriptType?:'story'|'demo'):Promise<import('@gravity/core').ProductionDirecting> => ipcRenderer.invoke('production-studio:draft',taskId,intent,plan,scriptType),
    frame: (taskId:string,revision:string,shotId:string,ratio:'9:16'|'16:9'):Promise<import('@gravity/core').DirectingRecord> => ipcRenderer.invoke('production-studio:frame',taskId,revision,shotId,ratio),
  },
  productionVideo: {
    adoptVoice:(taskId:string,id:string):Promise<import('@gravity/core').Asset>=>ipcRenderer.invoke('production-video:adopt-voice',taskId,id),
    redub:(taskId:string,originalId:string,baseId:string,line:import('../main/media/voice/redub').RedubLine):Promise<import('@gravity/core').Asset>=>ipcRenderer.invoke('production-video:redub',taskId,originalId,baseId,line),
    review:(taskId:string,id:string,sha256:string):Promise<import('@gravity/core').ProductionJobView>=>ipcRenderer.invoke('production-video:review',taskId,id,sha256),
    rewriteSpeech:(taskId:string,input:{preparationId:string;shot:number;kind:'dialogue'|'voiceover';speaker:string;listener?:string;text:string;direction:'spoken'|'concise'|'warmer'|'faithful'}):Promise<string>=>ipcRenderer.invoke('production-video:rewrite-speech',taskId,input),
    expandIntent:(taskId:string,intent:string,mode:'idea'|'reference'):Promise<string>=>ipcRenderer.invoke('production-video:expand-intent',taskId,intent,mode),
    repairShot:(taskId:string,id:string,version:string,index:number,instruction:string,requestKey:string):Promise<import('@gravity/core').ProductionJobView>=>ipcRenderer.invoke('production-video:repair-shot',taskId,id,version,index,instruction,requestKey),
    services:():Promise<import('@gravity/core').ProductionServices>=>ipcRenderer.invoke('production-video:services'),
    resume:(taskId:string,id:string):Promise<import('@gravity/core').ProductionJobView>=>ipcRenderer.invoke('production-video:resume',taskId,id),
    state:(taskId:string):Promise<import('@gravity/core').ProductionWorkspace>=>ipcRenderer.invoke('production-video:state',taskId),
    prepare:(taskId:string,input:import('@gravity/core').ProductionPrepareInput):Promise<import('@gravity/core').ProductionPreparationView>=>ipcRenderer.invoke('production-video:prepare',taskId,input),
    handoff:(taskId:string,id:string,version:string,destination?:'draft'|'canvas'):Promise<string>=>ipcRenderer.invoke('production-video:handoff',taskId,id,version,destination),
    start:(taskId:string,preparationId:string,version:string):Promise<import('@gravity/core').ProductionJobView>=>ipcRenderer.invoke('production-video:start',taskId,preparationId,version),
    receive:(taskId:string,id:string):Promise<import('@gravity/core').Asset>=>ipcRenderer.invoke('production-video:receive',taskId,id),
    approve:(taskId:string,id:string,version:string,acknowledgeReview:boolean):Promise<import('@gravity/core').ProductionJobView>=>ipcRenderer.invoke('production-video:approve',taskId,id,version,acknowledgeReview),
  },
  guidedVideo: {
    inspectReference:(taskId:string,referenceId:string,selection:import('@gravity/core').VideoEffectSelection,refresh=false):Promise<import('../main/research/references/guidedReference').GuidedReferenceRecord>=>ipcRenderer.invoke('guided-video:inspect-reference',taskId,referenceId,selection,refresh),
    draftSpeech:(taskId:string,planId:string,shot:number,brief:import('@gravity/core').GuidedSpeechBrief):Promise<import('../main/media/video/guidedVideo').GuidedVideoPlan>=>ipcRenderer.invoke('guided-video:draft-speech',taskId,planId,shot,brief),
    confirmSpeech:(taskId:string,planId:string,shot:number,draftId:string|null,text:string|null):Promise<import('../main/media/video/guidedVideo').GuidedVideoPlan>=>ipcRenderer.invoke('guided-video:confirm-speech',taskId,planId,shot,draftId,text),
    judge:(taskId:string,planId:string,jobId:string,aspect:import('@gravity/core').VideoEffectAspect,verdict:'close'|'different'|'uncertain',note?:string):Promise<import('../main/media/video/guidedVideo').GuidedVideoJudgment>=>ipcRenderer.invoke('guided-video:judge',taskId,planId,jobId,aspect,verdict,note),
    review:(taskId:string,planId:string,jobId:string):Promise<import('../main/media/video/guidedVideo').GuidedVideoReview>=>ipcRenderer.invoke('guided-video:review',taskId,planId,jobId),
    preview: (taskId:string,assetId:string,region?:import('@gravity/core').ReferenceRegion):Promise<string> => ipcRenderer.invoke('guided-video:preview',taskId,assetId,region),
    saveWorkspace: (taskId:string,value:import('../main/media/video/guidedVideo').GuidedVideoWorkspace):Promise<void> => ipcRenderer.invoke('guided-video:save-workspace',taskId,value),
    state: (taskId:string):Promise<{productionTrials?:Array<Pick<import('@gravity/core').Asset,'id'|'title'|'body'|'createdAt'> & {filePath:string}>;referenceAnalyses?:import('../main/research/references/guidedReference').GuidedReferenceRecord[];workspace?:import('../main/media/video/guidedVideo').GuidedVideoWorkspace;script?:import('@gravity/core').ContentVariant;plan?:import('../main/media/video/guidedVideo').GuidedVideoPlan;judgments?:import('../main/media/video/guidedVideo').GuidedVideoJudgment[];review?:import('../main/media/video/guidedVideo').GuidedVideoReview;progress?:string;stale:boolean;finished?:string;jobs:import('../main/media/usage/mediaQueue').MediaJob[]}> => ipcRenderer.invoke('guided-video:state',taskId),
    plan: (taskId:string,referenceId:string,preference:string,previousId?:string,feedback?:string,selection?:import('@gravity/core').VideoEffectSelection):Promise<import('../main/media/video/guidedVideo').GuidedVideoPlan> => ipcRenderer.invoke('guided-video:plan',taskId,referenceId,preference,previousId,feedback,selection),
    start: (taskId:string,planId:string,modelId?:'MiniMax-H3'|'MiniMax-H3-Lite'|'wan3.0-video'):Promise<import('../main/media/usage/mediaQueue').MediaJob> => ipcRenderer.invoke('guided-video:start',taskId,planId,modelId),
    continue: (taskId:string,planId:string,jobId:string,approved:boolean):Promise<import('../main/media/usage/mediaQueue').MediaJob> => ipcRenderer.invoke('guided-video:continue',taskId,planId,jobId,approved),
  },
  creative: {
    preview: (taskId:string,draftId:string):Promise<{filePath:string;filePaths?:string[]}> => ipcRenderer.invoke('creative:preview',taskId,draftId),
    conversation: (taskId:string,kind:'image'|'video'):Promise<import('@gravity/core').CreativeConversation> => ipcRenderer.invoke('creative:conversation',taskId,kind),
    conversationTurn: (taskId:string,kind:'image'|'video',revision:string,requestId:string,message:string):Promise<import('@gravity/core').CreativeConversation> => ipcRenderer.invoke('creative:conversationTurn',taskId,kind,revision,requestId,message),
    confirmConversation: (taskId:string,kind:'image'|'video',revision:string):Promise<import('@gravity/core').CreativeConversation> => ipcRenderer.invoke('creative:confirmConversation',taskId,kind,revision),
    openReference: (taskId:string,kind:'image'|'video',url:string):Promise<void> => ipcRenderer.invoke('creative:openReference',taskId,kind,url),
    previewWork: (taskId:string,kind:'image'|'video',setId:string,workId:string):Promise<import('@gravity/core').CreativeWork> => ipcRenderer.invoke('creative:previewWork',taskId,kind,setId,workId),
    clearWork: (taskId: string, kind: 'image' | 'video'): Promise<void> => ipcRenderer.invoke('creative:clearWork', taskId, kind),
    workState: (taskId:string,kind:'image'|'video'):Promise<{set?:import('@gravity/core').CreativeWorkSet;choice?:import('@gravity/core').CreativeWorkChoice;error?:string}> => ipcRenderer.invoke('creative:workState',taskId,kind),
    recommendWorks: (taskId:string,kind:'image'|'video',platformOnly=false):Promise<import('@gravity/core').CreativeWorkSet> => ipcRenderer.invoke('creative:recommendWorks',taskId,kind,platformOnly),
    chooseWork: (taskId:string,kind:'image'|'video',setId:string,workId:string,borrow:import('@gravity/core').CreativeBorrow):Promise<import('@gravity/core').CreativeWorkChoice> => ipcRenderer.invoke('creative:chooseWork',taskId,kind,setId,workId,borrow),
    hotStatus: ():Promise<{douyin:boolean;wellbyte:boolean}> => ipcRenderer.invoke('creative:hotStatus'),
    hotCredentials: (provider:'douyin'|'wellbyte',value:{clientKey?:string;secret:string}|null):Promise<void> => ipcRenderer.invoke('creative:hotCredentials',provider,value),
    hotState: (taskId:string,kind:'image'|'video'):Promise<{snapshots:import('@gravity/core').CreativeHotSnapshot[];selected?:import('@gravity/core').CreativeHotEvidence;selectionError?:string}> => ipcRenderer.invoke('creative:hotState',taskId,kind),
    hotRefresh: (taskId:string,kind:'image'|'video',source:import('@gravity/core').CreativeHotSource,query?:string):Promise<import('@gravity/core').CreativeHotSnapshot> => ipcRenderer.invoke('creative:hotRefresh',taskId,kind,source,query),
    hotSelect: (taskId:string,kind:'image'|'video',snapshotId:string|null,itemId?:string):Promise<import('@gravity/core').CreativeHotEvidence|null> => ipcRenderer.invoke('creative:hotSelect',taskId,kind,snapshotId,itemId),
    capturePlayback: (taskId:string,url:string):Promise<string> => ipcRenderer.invoke('creative:capturePlayback',taskId,url),
    recordPlayback: (taskId:string,url:string):Promise<string> => ipcRenderer.invoke('creative:recordPlayback',taskId,url),
    referencePreview: (taskId:string,assetId:string):Promise<string> => ipcRenderer.invoke('creative:referencePreview',taskId,assetId),
    saveIntent: (taskId:string,kind:'image'|'video',text:string):Promise<void> => ipcRenderer.invoke('creative:saveIntent',taskId,kind,text),
    saveReflection: (taskId:string,kind:'image'|'video',note:string):Promise<void> => ipcRenderer.invoke('creative:saveReflection',taskId,kind,note),
    saveGuidance: (taskId:string,kind:'image'|'video',value:import('@gravity/core').CreativeGuidance):Promise<import('@gravity/core').CreativeGuidance> => ipcRenderer.invoke('creative:saveGuidance',taskId,kind,value),
    onChanged: (handler:()=>void):(()=>void) => {const listener=()=>handler();ipcRenderer.on('creative:changed',listener);return ()=>ipcRenderer.removeListener('creative:changed',listener);},
    allJobs: ():Promise<import('../main/media/usage/mediaQueue').MediaJob[]> => ipcRenderer.invoke('creative:allJobs'),
    documentPages: (taskId:string,kind:'image'|'video',documentId:string):Promise<import('@gravity/core').Asset[]> => ipcRenderer.invoke('creative:documentPages',taskId,kind,documentId),
    selectDocuments: (taskId:string,kind:'image'|'video',ids:string[]):Promise<void> => ipcRenderer.invoke('creative:selectDocuments',taskId,kind,ids),
    selectMaterials: (taskId:string,kind:'image'|'video',ids:string[],documentIds?:string[]):Promise<void> => ipcRenderer.invoke('creative:selectMaterials',taskId,kind,ids,documentIds),
    importOwn: (taskId:string,kind:'image'|'video'):Promise<string[]> => ipcRenderer.invoke('creative:importOwn',taskId,kind),
    jobs: (taskId:string,kind:'image'|'video'):Promise<import('../main/media/usage/mediaQueue').MediaJob[]> => ipcRenderer.invoke('creative:jobs',taskId,kind),
    start: (taskId:string,kind:'image'|'video',action:'prepare'|'render',draftId?:string):Promise<import('../main/media/usage/mediaQueue').MediaJob> => ipcRenderer.invoke('creative:start',taskId,kind,action,draftId),
    resume: (taskId:string,kind:'image'|'video',id:string):Promise<import('../main/media/usage/mediaQueue').MediaJob> => ipcRenderer.invoke('creative:resume',taskId,kind,id),
    discover: (taskId: string, kind: 'image' | 'video', query: string): Promise<import('@gravity/core').CreativeSearchResult[]> => ipcRenderer.invoke('creative:discover', taskId, kind, query),
    fetchReference: (taskId: string, kind: 'image' | 'video', url: string, title: string): Promise<string> => ipcRenderer.invoke('creative:fetchReference', taskId, kind, url, title),
    revise: (taskId: string, kind: 'image' | 'video', draftId: string, plan: import('@gravity/core').CreativePlan): Promise<import('../main/media/reference/referenceCreative').CreativeDraft> => ipcRenderer.invoke('creative:revise', taskId, kind, draftId, plan),
    state: (taskId: string, kind: 'image' | 'video'): Promise<import('../main/media/reference/referenceCreative').CreativeState> => ipcRenderer.invoke('creative:state', taskId, kind),
    search: (taskId: string, kind: 'image' | 'video', query: string): Promise<void> => ipcRenderer.invoke('creative:search', taskId, kind, query),
    import: (taskId: string, kind: 'image' | 'video', url: string): Promise<string | null> => ipcRenderer.invoke('creative:import', taskId, kind, url),
    analyze: (taskId: string, kind: 'image' | 'video', referenceId: string, materialIds: string[]): Promise<import('../main/media/reference/referenceCreative').CreativeDraft> => ipcRenderer.invoke('creative:analyze', taskId, kind, referenceId, materialIds),
    render: (taskId: string, kind: 'image' | 'video', draftId: string): Promise<import('@gravity/core').Asset> => ipcRenderer.invoke('creative:render', taskId, kind, draftId),
    review: (taskId: string, kind: 'image' | 'video', outputId: string, accepted: boolean, note: string, checks: string[]): Promise<void> => ipcRenderer.invoke('creative:review', taskId, kind, outputId, accepted, note, checks),
  },
  marketing: {
    selectCopy: (input: { taskId: string; variantId: string }): Promise<{ taskId: string }> => ipcRenderer.invoke('marketing:select-copy', input),
    research: (url: string): Promise<import('../main/research/product/productResearch').ProductResearch> => ipcRenderer.invoke('marketing:research', url),
    generate: (input: import('../main/media/video/marketingVideo').MarketingVideoInput): Promise<import('@gravity/core').GeneratedContent> => ipcRenderer.invoke('marketing:generate', input),
    select: (jobId: string): Promise<{ taskId: string; filePath: string }> => ipcRenderer.invoke('marketing:select', jobId),
  },
  video: {
    generateScript: (request:import('@gravity/core').VideoScriptRequest):Promise<{draft:import('@gravity/core').VideoScriptDraft;variantId:string}> => ipcRenderer.invoke('video:generate-script',request),
    composeStory: (jobId: string): Promise<{ok:boolean;filePath?:string;durationSec?:number;mimeType?:string;error?:string}> => ipcRenderer.invoke("video:compose-story",jobId),
    pickPresenterMedia: (purpose: "portrait" | "cutaway"): Promise<{ ok: boolean; files: { id: string; name: string }[]; error?: string }> => ipcRenderer.invoke("video:pick-presenter-media", purpose),
    explain: (payload: { taskId: string; script: string; title: string; targetSeconds: number; voice: "male" | "female"; presenter?: import("@gravity/core").PresenterOptions; previewToken?: string }): Promise<{
      ok: boolean; filePath?: string; durationSec?: number; previewToken?: string; mimeType?: string; error?: string;
    }> => ipcRenderer.invoke("video:explain", payload),
    onExplainProgress: (handler: (progress: { stage: string }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { stage: string }) => handler(payload);
      ipcRenderer.on("video:explain-progress", listener);
      return () => ipcRenderer.removeListener("video:explain-progress", listener);
    },
    generate: (payload: {
      prompt: string;
      taskId?: string;
      /** 模型(MiniMax-H3);不传 = 默认档。清单见 core 的 VIDEO_MODELS */
      modelId?: string;
      /** "768P" / "2K";不传 = 768P */
      resolution?: string;
      /** 秒(整数);不传 = 5 */
      duration?: number;
      ratio?: "16:9" | "9:16";
    }): Promise<{
      ok: boolean;
      assetId?: string;
      contentId?: string;
      filePath?: string;
      mimeType?: string;
      /** true = 占位产物(没配 MiniMax Key),界面要如实说明而不是摆一个黑播放器 */
      placeholder?: boolean;
      /** 平台回读的成片时长 */
      durationSec?: number;
      error?: string;
    }> => ipcRenderer.invoke("video:generate", payload),

    /**
     * 订阅生成进度(H3 是分钟级异步任务)。
     *
     * 主进程在轮询时推 `video:progress`,事件里只有**状态与已等时长** —— 没有百分比:
     * 平台不给进度,编一个假进度条不如老老实实显示「已等 1 分 20 秒」。
     */
    onProgress: (
      handler: (progress: { status: "queued" | "running"; elapsedMs: number }) => void,
    ): (() => void) => {
      const listener = (_e: unknown, payload: { status: "queued" | "running"; elapsedMs: number }): void =>
        handler(payload);
      ipcRenderer.on("video:progress", listener);
      return () => {
        ipcRenderer.removeListener("video:progress", listener);
      };
    },
    // 原先这里还有 getModels —— 已删:它报的是本地配额表那套(mock/即将开放),渲染层从没调用过。
    // 视频模型清单现在只从 @gravity/core 的 VIDEO_MODELS 读(UI 与主进程共用的唯一真源)。
  },
  /**
   * 今日额度(图片 / 视频共用一个入口 —— 取数逻辑在 main 的 `dailyQuota.ts` 里就共用)。
   *
   * `enforced: false` = 还没配 MiniMax Key,现在生成的是占位产物、不占额度 ——
   * 面板据此把话说清楚,而不是让人对着一个永远不动的数字猜。
   */
  quota: {
    get: (
      kind: "image" | "video",
    ): Promise<{
      dailyQuota: number;
      usedToday: number;
      pending?: number;
      serviceNotice?:string;
      remaining: number;
      planId: string | null;
      /** 额度从哪来的:server = 刚拉到 / cache = 上次同步值 / fallback = 免费档兜底 */
      source: "server" | "cache" | "fallback";
      enforced: boolean;
    }> => ipcRenderer.invoke("quota:get", kind),
  },
  assets: {
    syncWebsite:(id:string):Promise<string>=>ipcRenderer.invoke("assets:sync-website",id),
    onWebsiteSynced:(callback:(v:{id:string;message:string})=>void)=>{
      const listener=(_e:unknown,v:{id:string;message:string})=>callback(v);
      ipcRenderer.on("assets:website-synced",listener);
      return ()=>{ipcRenderer.removeListener("assets:website-synced",listener)};
    },
    exportImage: (id: string): Promise<{ canceled: boolean }> => ipcRenderer.invoke("assets:export-image", id),
    exportBatch: (ids: string[]): Promise<{ canceled: boolean; directory?: string; exportedCount: number; skippedCount: number }> =>
      ipcRenderer.invoke("assets:export-batch", ids),
    page: (options: { kind?: "real" | "generated"; query?: string; type?: string; libraryOnly?: string; cursor?: string }): Promise<{ assets: import("@gravity/core").Asset[]; total: number; nextCursor: string | null }> => ipcRenderer.invoke("assets:page", options),
    list: (kind?: string): Promise<Asset[]> => ipcRenderer.invoke("assets:list", kind),
    add: (payload: {
      type: string;
      title: string;
      body?: string;
      channel?: string;
      tags?: string[];
      shared?: boolean;
    }): Promise<Asset[]> => ipcRenderer.invoke("assets:add", payload),
    importDocuments: (): Promise<{ name: string; id?: string; warnings?: string[]; error?: string }[]> => ipcRenderer.invoke("assets:import-documents"),
    addFile: (options?: { single?: boolean }): Promise<Asset[]> => ipcRenderer.invoke("assets:add-file", options),
    importPaths: (filePaths: string[]): Promise<{ imported: number; skipped: number }> =>
      ipcRenderer.invoke("assets:import-paths", filePaths),
    getPathForFile: (file: File): string => {
      try {
        return webUtils.getPathForFile(file) || "";
      } catch {
        return "";
      }
    },
    remove: (id: string): Promise<Asset[]> => ipcRenderer.invoke("assets:delete", id),
    trash: (): Promise<Asset[]> => ipcRenderer.invoke("assets:trash"),
    restore: (id: string): Promise<Asset[]> => ipcRenderer.invoke("assets:restore", id),
    purge: (id: string): Promise<Asset[]> => ipcRenderer.invoke("assets:purge", id),
  },
  references: {
    /** 列出当前工作空间所选小红书/抖音账号的收藏参考作品 */
    list: (input: { platform: "xiaohongshu" | "douyin"; accountId: string }): Promise<unknown> =>
      ipcRenderer.invoke("references:list", input),
    /** 用户主动勾选后入库;每条 item 走 addAsset(source="reference") */
    collect: (input: { platform: "xiaohongshu" | "douyin"; accountId: string; noteIds: string[] }): Promise<{
      inserted: number;
      skipped: number;
      errors: string[];
    }> => ipcRenderer.invoke("references:collect", input),
  },
  contentCampaign: {
    review: (taskId:string,recordId:string):Promise<import('@gravity/core').GrowthLearningState> => ipcRenderer.invoke('content-campaign:review',taskId,recordId),
    state: (taskId:string):Promise<import('../main/analytics/growth/contentCampaign').CampaignState> => ipcRenderer.invoke('content-campaign:state',taskId),
    prepare: (taskId:string,targets:import('../main/analytics/growth/contentCampaign').CampaignTarget[]):Promise<import('../main/analytics/growth/contentCampaign').CampaignState> => ipcRenderer.invoke('content-campaign:prepare',taskId,targets),
    generate: (taskId:string):Promise<import('@gravity/core').ContentGenerationResult> => ipcRenderer.invoke('content-campaign:generate',taskId),
    comments: (taskId:string,recordId:string):Promise<import('../../../../packages/core/src/collection/comments/comment-collection').CommentReadResult> => ipcRenderer.invoke('content-campaign:comments',taskId,recordId),
  },
  publish: {
    videoVersion:(taskId:string,path:string):Promise<string>=>ipcRenderer.invoke('publish:video-version',taskId,path),
    confirmVideo:(taskId:string,accountId:string,payload:import('@gravity/core').PublishJobPayload,version:string):Promise<void>=>ipcRenderer.invoke('publish:confirm-video',taskId,accountId,payload,version),
    control: ():Promise<{paused:boolean}> => ipcRenderer.invoke("publish:control"),
    setPaused: (paused:boolean):Promise<{paused:boolean;message:string}> => ipcRenderer.invoke("publish:set-paused", paused),
    discoverExternalWorks: (accountId: string): Promise<{ url: string; title?: string }[]> => ipcRenderer.invoke("external-works:discover", accountId),
    importExternalWorks: (accountId: string, works: { url: string; title?: string }[]): Promise<{ imported: number; skipped: number }> => ipcRenderer.invoke("external-works:import", accountId, works),
    /** 读取浏览器里打开的作品。需要用户拍板时不落库，回一份待确认说明（见 core 的
     * PublishedNoteCapture）；用户确认后带 replacementConfirmed / titleConfirmed 重试。 */
    captureFromBrowser: (input: import("@gravity/core").PublishedNoteCaptureInput): Promise<import("@gravity/core").PublishedNoteCapture> => ipcRenderer.invoke("collection:published-note", input),
    viaExtension: (input: import("@gravity/core").PublishJobInput): Promise<import("@gravity/core").PublishJob> => ipcRenderer.invoke("extension-publish:start", input),
    inspectExtension: (id: string): Promise<import("@gravity/core").PublishJob> => ipcRenderer.invoke("extension-publish:inspect", id),
    confirmSubmittedDeleted: (id: string, executionId: string, retireTask: boolean): Promise<import("@gravity/core").PublishJob> => ipcRenderer.invoke("extension-publish:confirm-deleted", id, executionId, retireTask),
    resumeExtension: (id: string, verificationResolved?:boolean): Promise<import("@gravity/core").PublishJob> => ipcRenderer.invoke("extension-publish:resume", id, verificationResolved),
    retrySubmittedExtension: (id: string): Promise<import("@gravity/core").PublishJob> => ipcRenderer.invoke("extension-publish:retry-submitted", id),
    getExtension: (id: string): Promise<import("@gravity/core").PublishJob> => ipcRenderer.invoke("extension-publish:get", id),
    /** 取消这一趟发布。**只有还没点过发布的那一趟能取消** —— 由插件判断,拒了会带原因回来。 */
    cancelExtension: (id: string): Promise<{ ok: boolean; reason?: string }> => ipcRenderer.invoke("extension-publish:cancel", id),
    record: (payload: { taskId: string; url: string; utmCampaign?: string; variantId?: string }): Promise<PublishRecord[]> =>
      ipcRenderer.invoke("publish:record", payload),
    listForTask: (taskId: string): Promise<PublishRecord[]> => ipcRenderer.invoke("publish:list", taskId),
    /** 确认已从平台删除。`retireTask` = 「这篇不要了」(连任务一起收尾),缺省是「删了稍后重发」。 */
    confirmDeleted: (id: string, opts?: { retireTask?: boolean }): Promise<{ ok: boolean }> => ipcRenderer.invoke("publish:confirm-deleted", id, opts),
    overview: (): Promise<PublishOverviewItem[]> => ipcRenderer.invoke("publish:overview"),
    /** 评审 #154:对当前 task 的所有发布链接 HEAD 检查。
     * 返回 {id, url, status} 数组;status 见 core 的 PublishLinkStatus,
     * 其中 "unverifiable" 表示该渠道探测不出来(小红书),要用户自己确认。 */
    checkLinks: (
      taskId: string,
    ): Promise<{ id: string; url: string; status: import("@gravity/core").PublishLinkStatus }[]> =>
      ipcRenderer.invoke("publish:checkLinks", taskId),
    /** 评审 #154:用户点「清理失效」后,删除单条 publish_record(级联 metric_entries)。 */
    remove: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke("publish:remove", id),
    // 评审 #177:②段打通平台——自动发布队列
    enqueue: (input: {
      taskId: string;
      accountId: string;
      scheduledAt?: number;
      payload: {
        variantId: string;
        title: string;
        body: string;
        hashtags: string[];
        coverPaths: string[];
        utmLink?: string;
      };
    }): Promise<PublishJob> => ipcRenderer.invoke("publish:enqueue", input),
    /** 评审 M2 段:辅助发布预填 —— 开 Chrome + CDP 填表,**不**点发布,留给用户复核。
     * 与 enqueue 的关键区别:enqueue 是后台全自动,prefill 是同步半自动(用户最后点)。
     * 返回 { ok, error?, needsUserAction? } —— needsUserAction 表示 cookie 失效要扫码。 */
    prefill: (payload: { accountId: string; content: unknown }): Promise<{ ok: boolean; error?: string; needsUserAction?: string }> =>
      ipcRenderer.invoke("publish:prefill", payload),
    listJobs: (): Promise<PublishJob[]> => ipcRenderer.invoke("publish:list-jobs"),
    listJobsByStatus: (statuses: string[]): Promise<PublishJob[]> =>
      ipcRenderer.invoke("publish:list-jobs-by-status", statuses),
    changeSchedule: (id:string,at:number|null):Promise<{ok:boolean}> => ipcRenderer.invoke('publish:change-schedule',id,at),
    recoverAdapter: (id:string,input:AdapterRecovery):Promise<{ok:boolean}> => ipcRenderer.invoke('publish:recover-adapter',id,input),
    updateJob: (
      id: string,
      patch: {
        // 用联合类型而不是裸 string(评审 #180 B6):这个 patch 直接落库,
        // 打错一个字("publised")不会有任何报错,只会写进一个谁都匹配不上的状态,
        // 调度器和 UI 都当它不存在 —— job 静默卡死。
        status?: PublishJobStatusName;
        startedAt?: number;
        finishedAt?: number;
        scheduledAt?: number;
        attemptCount?: number;
        lastError?: string | null;
        publishRecordId?: string | null;
      },
    ): Promise<{ ok: boolean }> => ipcRenderer.invoke("publish:update-job", id, patch),
    removeJob: (id: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("publish:remove-job", id),
    /** 手动跑一轮已发布作品核实（自动核实仍由主进程定时器负责）。 */
    verifyRecords: (): Promise<{ canVerify: boolean; online: boolean }> => ipcRenderer.invoke("publish:verify-records"),
    subscribe: (handler: (event: PublishEventView) => void): (() => void) => {
      const listener = (_e: unknown, payload: PublishEventView): void => handler(payload);
      ipcRenderer.on("publish:event", listener);
      return () => {
        ipcRenderer.removeListener("publish:event", listener);
      };
    },
  },
  /**
   * 评审 §3 M2 段:自动更新桥(electron-updater)。
   * 主进程 silentCheckForUpdates 在启动后静默查 GitHub Releases,
   * 命中后通过这 4 个事件通道推给渲染层:
   * - onUpdateAvailable:有新版本,UI 可弹 toast「发现 v0.2.0」+ 跳设置
   * - onDownloadProgress:用户点「升级」后下载进度
   * - onUpdateDownloaded:下载完成,2s 后主进程会自动 quitAndInstall;UI 可提示即将重启
   * - onError:失败时透出错误(供 toast / 日志)
   * downloadAndInstall 是用户主动点「升级」按钮的入口。
   */
  autoUpdate: {
    onUpdateAvailable: (
      handler: (payload: { version: string; currentVersion: string }) => void,
    ): (() => void) => {
      const listener = (
        _e: unknown,
        payload: { version: string; currentVersion: string },
      ): void => handler(payload);
      ipcRenderer.on("auto-update:available", listener);
      return () => ipcRenderer.removeListener("auto-update:available", listener);
    },
    onDownloadProgress: (handler: (payload: { percent: number }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { percent: number }): void => handler(payload);
      ipcRenderer.on("auto-update:download-progress", listener);
      return () => ipcRenderer.removeListener("auto-update:download-progress", listener);
    },
    onUpdateDownloaded: (
      handler: (payload: { version: string }) => void,
    ): (() => void) => {
      const listener = (_e: unknown, payload: { version: string }): void => handler(payload);
      ipcRenderer.on("auto-update:downloaded", listener);
      return () => ipcRenderer.removeListener("auto-update:downloaded", listener);
    },
    onError: (handler: (payload: { message: string }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { message: string }): void => handler(payload);
      ipcRenderer.on("auto-update:error", listener);
      return () => ipcRenderer.removeListener("auto-update:error", listener);
    },
    check: (): Promise<{
      status: "dev" | "available" | "latest" | "error";
      currentVersion: string;
      latestVersion?: string;
      message: string;
    }> => ipcRenderer.invoke("auto-update:check"),
    downloadAndInstall: (): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke("auto-update:download-and-install"),
  },
  billing: {
    /** 订阅状态:当前档位 / 订阅状态 / 到期时间 / 活跃订阅 */
    subscription: (): Promise<unknown> => ipcRenderer.invoke("billing:subscription"),
    /** 本月用量(按 kind 聚合:token 数与调用次数) */
    usage: (): Promise<unknown> => ipcRenderer.invoke("billing:usage"),
    /** 本地自然月、整台设备的生成计数，与账号平台计费分开。 */
    localUsage: (): Promise<import("../main/media/usage/localUsage").LocalMonthlyUsage> => ipcRenderer.invoke("billing:local-usage"),
    /** 历史账单列表 */
    invoices: (): Promise<unknown> => ipcRenderer.invoke("billing:invoices"),
    /** 可选档位(升级用) */
    plans: (): Promise<unknown> => ipcRenderer.invoke("billing:plans"),
    /** 发起支付(预下单) */
    checkout: (planId: string): Promise<unknown> => ipcRenderer.invoke("billing:checkout", planId),
    /** 取消待支付订单(订阅页那条「待支付」提示上的按钮) */
    cancelCheckout: (intentId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("billing:cancel-checkout", intentId),
  },
  accounts: {
    // 评审 #177:媒体账号中心
    list: (scope?: "profile" | "all"): Promise<MediaAccount[]> => ipcRenderer.invoke("accounts:list", scope),
    link: (id: string, action: "link" | "default" | "unlink"): Promise<void> => ipcRenderer.invoke("accounts:link", id, action),
    add: (input: {
      channel: string;
      displayName: string;
      profileUrl?: string | null;
      consentAt?: number | null;
      consentVersion?: string | null;
    }): Promise<unknown> => ipcRenderer.invoke("accounts:add", input),
    /** 评审 M1 段:完整账号绑定(建元数据 + 拉 chromium + 等扫码 + cookie 写真实)。
     *  失败返 ok:false + needsUserAction(让用户重试,跟 M1 一致语义)。 */
    bind: (input: {
      channel: string;
      displayName: string;
      consentAt: number;
      consentVersion: string;
      timeoutMs?: number;
    }): Promise<{
      ok: boolean;
      accountId?: string;
      profileUrl?: string;
      error?: string;
      needsUserAction?: string;
    }> => ipcRenderer.invoke("accounts:bind", input),
    /** 评审:M1 绑定超时后重试(清 autoDisabled + 重跑 chromium 扫码流程)。
     *  成功 → 账号恢复,失败 → 保持停用可再点。 */
    retryBind: (id: string): Promise<unknown> => ipcRenderer.invoke("accounts:retry-bind", id),
    update: (
      id: string,
      patch: {
        displayName?: string;
        profileUrl?: string | null;
        consentAt?: number | null;
        consentVersion?: string | null;
        consecutiveFailures?: number;
        autoDisabled?: boolean;
        lastHealthCheckAt?: number | null;
      },
    ): Promise<{ ok: boolean }> => ipcRenderer.invoke("accounts:update", id, patch),
/** 评审 §3 段:刷新账号级数据(粉丝/关注/笔记数/总获赞)。
     *  小红书经插件读取并写回服务端;失败时 invoke 不会 reject(返 ok:false + error)。 */
    refreshStats: (id: string): Promise<{
      ok: boolean;
      followerCount?: number;
      followingCount?: number;
      noteCount?: number;
      totalLikes?: number;
      message?: string;
      error?: string;
    }> => ipcRenderer.invoke("accounts:refresh-stats", id),
    /** 硬删账号元数据(已停用确认后用,不可恢复)。cookie 文件不自动清 —
     *  调用方在成功后接着调 purgeCookieDir 走完整清理。 */
    delete: (id: string): Promise<unknown> => ipcRenderer.invoke("accounts:delete", id),
    /** 真删账号目录 userData/accounts/<id>/(cookies.json + chromium-profile/)。
     *  AccountsCenter「已停用 → 永久删除」路径在 delete() 成功后调。 */
    purgeCookieDir: (id: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("accounts:purge-cookie", id),
  },
  autoPublish: {
    // 评审 #177:PRD §6 风险控制配置(本地 settings KV 镜像)
    get: (): Promise<{
      /**
       * **逐渠道**的开关。原先这个类型写的是单个 `xhsEnabled`,而 ipc 早就在返回
       * `enabledByChannel`(开关按渠道拆开那次漏改了这里)—— 类型与实际返回不一致,
       * 属于「声明撒谎」,一并修正。
       */
      enabledByChannel: Record<string, boolean>;
      /** **逐渠道**的同意记录(2026-09-22):时间 + 当时签的那一版告知书 */
      riskConsentByChannel: Record<string, { at: number; version: string | null } | null>;
      freqPerDay: number;
      humanizeMin: number;
      humanizeMax: number;
      consecutiveFailureThreshold: number;
      healthDropPct: number;
      /** 「前提不满足最多等多久」(小时);`null` = 没配,走默认的「等到计划当天结束」 */
      deadlineHoursByChannel: Record<string, number | null>;
    }> => ipcRenderer.invoke("settings:get-auto-publish"),
    set: (payload: Record<string, string | null>): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("settings:set-auto-publish", payload),
  },
  commentFollowup: {
    // §3 段(PR-C):评论跟进调度开关 + LLM consent(本地 settings KV 镜像)
    get: (): Promise<{
      enabled: boolean;
      intervalMin: number;
      staleDays: number;
      llmConsent: boolean;
      // 评审 §3 段(PR-F 后续):用户关过的 recordId 列表,banner 推送时过滤
      dismissedRecords: string[];
    }> => ipcRenderer.invoke("settings:get-comment-followup"),
    set: (payload: Record<string, string | null>): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("settings:set-comment-followup", payload),
  },
  collection: {
    setBrowser: (source: 'embedded' | 'extension'): Promise<void> => ipcRenderer.invoke('collection:set-browser', source),
    scheduleState: (): Promise<import('../shared/collectionSchedule').CollectionScheduleState> => ipcRenderer.invoke('collection:schedule-state'),
    configureSchedule: (input: { enabled: boolean; intervalHours: 3 | 6 }): Promise<import('../shared/collectionSchedule').CollectionScheduleState> => ipcRenderer.invoke('collection:schedule-configure', input),
    /** 自动读取本机管道，不访问云端，也不暴露插件配对码。 */
    localService: (): Promise<{ supported: boolean; endpoint: string | null; listening: boolean; online: boolean; error: string }> => ipcRenderer.invoke("collection:local-service"),
    connectLocal: (): Promise<{ supported: boolean; endpoint: string | null; listening: boolean; online: boolean; error: string }> => ipcRenderer.invoke("collection:connect-local"),
    /** 返回**归一化后实际存下的**主页链接(主进程去掉 query / fragment) */
    setProfileUrl: (accountId: string, url: string): Promise<string> => ipcRenderer.invoke("collection:profile-url", accountId, url),
    /** `publishReady` = 内置浏览器可接收排期任务;`online` 只说明通信宿主连上了,两者不等价 */
    status: (): Promise<{ state: string; message: string; taskId: string | null; publishRecordId: string | null; noteId: string | null; online: boolean; pairCode: string; persistent: boolean; error: string; apiMode: boolean; authenticated: boolean; publishReady: boolean; embeddedChannels?: string[]; embeddedPublishChannels?: string[]; collectionBrowser?: 'embedded' | 'extension'; accountReadSupported: boolean; accountReadMessage?: string }> => ipcRenderer.invoke("collection:status"),
    /** 忘记这台浏览器：轮换配对码并断开当前插件，用户需要用新码重新配对。 */
    forgetPairing: (): Promise<{ listening: boolean; online: boolean; pairCode: string; persistent: boolean; error: string }> => ipcRenderer.invoke("collection:forget-pairing"),
    /** 只读探测浏览器里的平台登录 Cookie；老插件不回应时返回 known:false。 */
    loginStatus: (channel: Channel): Promise<{ known: boolean; loggedIn: boolean; message?: string }> => ipcRenderer.invoke("collection:login-status", channel),
    start: (accountId: string, recordId: string): Promise<void> => ipcRenderer.invoke("collection:start", accountId, recordId),
    cancel: (): Promise<void> => ipcRenderer.invoke("collection:cancel"),
    retry: (): Promise<void> => ipcRenderer.invoke('collection:retry'),
    /**
     * 通信宿主(Native Messaging)的安装状态。**Windows 专用** —— 其他平台 `supported: false`,
     * 面板据此整块不渲染(macOS 的注册走 `register-macos.sh`,见 docs/collection/macos.md)。
     */
    hostStatus: (): Promise<import("../main/collection/nativeHost").NativeHostStatus> => ipcRenderer.invoke("collection:host-status"),
    /** 一键注册:写宿主 manifest + HKCU 注册表。`ids` 是手填的扩展 ID(探测不到时用) */
    registerHost: (options: { ids?: string[]; force?: boolean } = {}): Promise<import("../main/collection/nativeHost").RegisterResult> =>
      ipcRenderer.invoke("collection:host-register", options),
    unregisterHost: (): Promise<import("../main/collection/nativeHost").NativeHostStatus> => ipcRenderer.invoke("collection:host-unregister"),
  },
  metrics: {
    record: (publishRecordId: string, values: Record<string, number | string | undefined>): Promise<PublishOverviewItem[]> =>
      ipcRenderer.invoke("metrics:record", { publishRecordId, values }),
    /** 某个账号的历史快照(升序)—— 账号趋势图用 */
    accountHistory: (accountId: string): Promise<import("@gravity/core").AccountStatSnapshot[]> =>
      ipcRenderer.invoke("accounts:stats-history", accountId),
    /** 某条作品的指标历史(升序)—— 趋势图用 */
    history: (publishRecordId: string): Promise<import("@gravity/core").MetricEntry[]> =>
      ipcRenderer.invoke("metrics:history", publishRecordId),
    exportCsv: (payload: {
      defaultName: string;
      content: string;
    }): Promise<{ canceled: boolean; savedPath?: string }> =>
      ipcRenderer.invoke("metrics:export-csv", payload),
  },
  review: {
    generate: (): Promise<{ ok: boolean; review?: WeeklyReview; error?: string }> =>
      ipcRenderer.invoke("review:generate"),
    list: (): Promise<WeeklyReview[]> => ipcRenderer.invoke("review:list"),
    exportMarkdown: (payload: {
      defaultName: string;
      content: string;
    }): Promise<{ canceled: boolean; savedPath?: string }> =>
      ipcRenderer.invoke("review:export-markdown", payload),
  },
  // 评审 §3 段:评论与互动中心(roadmap §7)
  // 包含 PR-B 的 UI 桥 + PR-C 加的 comments:list-followups 历史接口,
  // 两条独立分支合并时由 PR-B 让位(rebase 时 drop 重叠的 comments 块)。
  comments: {
    list: (recordId: string): Promise<Comment[]> => ipcRenderer.invoke("comments:list", recordId),
    listAll: (): Promise<Comment[]> => ipcRenderer.invoke("comments:list-all"),
    /** 手动录入评论(过渡入口):粘贴解析后的条目一次写入 */
    add: (
      payload: { recordId: string; items: Array<{ authorName?: string; content: string }> },
    ): Promise<{ ok: boolean; added: number; error?: string }> =>
      ipcRenderer.invoke("comments:add", payload),
    /** 读回评论:起浏览器自动化读已发布笔记的评论区(小红书已实现) */
    collect: (recordId: string): Promise<{
      ok: boolean;
      inserted: number;
      updated: number;
      fetched: number;
      truncated: boolean;
      error?: string;
      emptyHint?: string;
    }> => ipcRenderer.invoke("comments:collect", recordId),
    cluster: (payload: { recordId: string; channel: Channel }): Promise<{ ok: boolean; clusters: unknown[]; highIntentIds: string[] }> =>
      ipcRenderer.invoke("comments:cluster", payload),
    draftReply: (payload: { commentId: string; channel: Channel; productContext?: string }): Promise<{ ok: boolean; draft: string; disclaimer: string }> =>
      ipcRenderer.invoke("comments:draft-reply", payload),
    listClusters: (recordId: string): Promise<CommentCluster[]> => ipcRenderer.invoke("comments:list-clusters", recordId),
    /** PR-G(评审 #185):单条评论跟进草稿历史(供 DataCenter 跟进面板用) */
    listFollowups: (commentId: string): Promise<CommentFollowup[]> =>
      ipcRenderer.invoke("comments:list-followups", commentId),
    /** PR-F:列「待应用」跟进草稿(applied_at IS NULL) */
    listPendingFollowups: (): Promise<CommentFollowup[]> =>
      ipcRenderer.invoke("comments:list-pending-followups"),
    /** PR-F:应用一条跟进草稿到 note_comments.ai_reply + 标记 followup.applied_at */
    applyFollowup: (followupId: string): Promise<{ inserted: boolean; followup: unknown | null }> =>
      ipcRenderer.invoke("comments:apply-followup", followupId),
    /** 主进程 → 渲染层推送(单订阅者拿 typed payload),Banner 顶部摘要 */
    onFollowup: (handler: (payload: { items: Array<{ recordId: string; count: number; sampleCommentIds: string[]; oldestAt: number }>; totalPending: number }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { items: Array<{ recordId: string; count: number; sampleCommentIds: string[]; oldestAt: number }>; totalPending: number }): void => handler(payload);
      ipcRenderer.on("comment:followup", listener);
      return () => {
        ipcRenderer.removeListener("comment:followup", listener);
      };
    },
  },
  canvas: {
    list: (opts?: { taskId?: string; templatesOnly?: boolean }): Promise<import("@gravity/core").CanvasSummary[]> =>
      ipcRenderer.invoke("canvas:list", opts),
    get: (id: string): Promise<import("@gravity/core").CanvasDetail> =>
      ipcRenderer.invoke("canvas:get", id),
    create: (input?: {
      taskId?: string | null;
      name?: string;
      isTemplate?: boolean;
      nodes?: import("@gravity/core").CanvasNodeRecord[];
      edges?: import("@gravity/core").CanvasEdgeRecord[];
      viewport?: import("@gravity/core").CanvasViewport | null;
    }): Promise<import("@gravity/core").CanvasDetail> => ipcRenderer.invoke("canvas:create", input),
    update: (
      id: string,
      patch: {
        name?: string;
        nodes?: import("@gravity/core").CanvasNodeRecord[];
        edges?: import("@gravity/core").CanvasEdgeRecord[];
        viewport?: import("@gravity/core").CanvasViewport | null;
        runState?: import("@gravity/core").CanvasRunState | null;
        finalAssetId?: string | null;
      }
    ): Promise<import("@gravity/core").CanvasDetail> => ipcRenderer.invoke("canvas:update", id, patch),
    duplicate: (id: string): Promise<import("@gravity/core").CanvasDetail> =>
      ipcRenderer.invoke("canvas:duplicate", id),
    saveAsTemplate: (id: string, name?: string): Promise<import("@gravity/core").CanvasDetail> =>
      ipcRenderer.invoke("canvas:save-template", id, name),
    fromTemplate: (
      templateId: string,
      opts?: { taskId?: string | null; name?: string }
    ): Promise<import("@gravity/core").CanvasDetail> =>
      ipcRenderer.invoke("canvas:from-template", templateId, opts),
    remove: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke("canvas:delete", id),
    directorPlan: (input: {
      brief: string;
      style?: string;
      shotCount?: number;
    }): Promise<import("@gravity/core").DirectorPlan> =>
      ipcRenderer.invoke("canvas:director-plan", input),
    agentHistory: (canvasId: string): Promise<import("@gravity/core").CanvasAgentMessage[]> =>
      ipcRenderer.invoke("canvas:agent-history", canvasId),
    agentChat: (
      input: import("@gravity/core").CanvasAgentChatRequest
    ): Promise<import("@gravity/core").CanvasAgentChatResponse> =>
      ipcRenderer.invoke("canvas:agent-chat", input),
    agentClear: (canvasId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("canvas:agent-clear", canvasId),
    agentMarkApplied: (
      canvasId: string,
      messageId: string,
      summary?: string
    ): Promise<import("@gravity/core").CanvasAgentMessage[]> =>
      ipcRenderer.invoke("canvas:agent-mark-applied", canvasId, messageId, summary),
    dispatchAndRun: (input: {
      reuseTask?: boolean; websiteImageId?: string;
      brief: string;
      mode?: "video" | "photo_carousel";
      style?: string;
      shotCount?: number;
      aspectRatio?: string;
      continuityChain?: boolean;
      name?: string;
      taskId?: string | null;
      autoRun?: boolean;
      plan?: import("@gravity/core").DirectorPlan;
    }): Promise<{
      canvas: import("@gravity/core").CanvasDetail;
      plan: import("@gravity/core").DirectorPlan | null;
      runState: import("@gravity/core").CanvasRunState;
    }> => ipcRenderer.invoke("canvas:dispatch-run", input),
    runAll: (
      canvasId: string,
      opts?: { forceRerun?: boolean; onlyNodeIds?: string[] }
    ): Promise<{ affectedNodeIds: string[]; runState: import("@gravity/core").CanvasRunState }> =>
      ipcRenderer.invoke("canvas:run-all", canvasId, opts),
    runFromNode: (
      canvasId: string,
      nodeId: string
    ): Promise<{ affectedNodeIds: string[]; runState: import("@gravity/core").CanvasRunState }> =>
      ipcRenderer.invoke("canvas:run-from-node", canvasId, nodeId),
    runNode: (canvasId: string, nodeId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("canvas:run-node", canvasId, nodeId),
    stopRun: (canvasId: string): Promise<import("@gravity/core").CanvasRunState> =>
      ipcRenderer.invoke("canvas:stop-run", canvasId),
    exportReel: (
      canvasId: string,
      opts?: {
        clipPaths?: string[];
        clips?: Array<{ path: string; trimStart?: number; trimEnd?: number; subtitle?: string; audioPath?: string | null }>;
        audioPaths?: string[];
        aspectRatio?: string;
        transition?: import("@gravity/core").CanvasReelTransition;
        transitionDuration?: number;
        burnSubtitles?: boolean;
        subtitleStyle?: import("@gravity/core").CanvasSubtitleStyle;
        bgmVolume?: number;
        bgmDucking?: boolean;
        targetFinalNodeId?: string;
      }
    ): Promise<{
      filePath: string;
      posterPath: string | null;
      durationSeconds: number;
      clipCount: number;
      aspectRatio: string;
      finalNodeId: string | null;
      assetId: string;
    }> => ipcRenderer.invoke("canvas:export-reel", canvasId, opts),
    cancelExportReel: (canvasId: string): Promise<{ canceled: boolean }> =>
      ipcRenderer.invoke("canvas:cancel-export-reel", canvasId),
    synthesizeClipTts: (
      canvasId: string,
      input: { nodeId: string; text: string; voice?: "male" | "female" }
    ): Promise<{ filePath: string; duration: number; voice: "male" | "female" }> =>
      ipcRenderer.invoke("canvas:synthesize-clip-tts", canvasId, input),
    pickAudioFile: (
      canvasId: string
    ): Promise<{ filePath: string; name: string } | null> =>
      ipcRenderer.invoke("canvas:pick-audio-file", canvasId),
    clipFilmstrip: (
      canvasId: string,
      videoPath: string,
      count?: number
    ): Promise<{ frames: Array<{ time: number; path: string }>; duration: number }> =>
      ipcRenderer.invoke("canvas:clip-filmstrip", canvasId, videoPath, count),
    trimVideo: (
      canvasId: string,
      input: { videoPath: string; startSeconds: number; endSeconds: number; title?: string }
    ): Promise<import("../main/production/canvas/canvasMediaTools").CanvasVideoToolResult> =>
      ipcRenderer.invoke("canvas:video-trim", canvasId, input),
    cropVideo: (
      canvasId: string,
      input: {
        videoPath: string;
        aspectRatio: import("../main/production/canvas/canvasMediaTools").CanvasCropRatio;
        title?: string;
      }
    ): Promise<import("../main/production/canvas/canvasMediaTools").CanvasVideoToolResult> =>
      ipcRenderer.invoke("canvas:video-crop", canvasId, input),
    extractAudio: (
      canvasId: string,
      input: { videoPath: string }
    ): Promise<import("../main/production/canvas/canvasMediaTools").CanvasAudioExtractResult> =>
      ipcRenderer.invoke("canvas:extract-audio", canvasId, input),
    createTitleCard: (
      canvasId: string,
      input: {
        title: string;
        subtitle?: string;
        badge?: string;
        theme?: import("../main/production/canvas/canvasMediaTools").CanvasTitleCardTheme;
        aspectRatio?: "9:16" | "16:9" | "1:1";
        durationSeconds?: number;
      }
    ): Promise<import("../main/production/canvas/canvasMediaTools").CanvasVideoToolResult> =>
      ipcRenderer.invoke("canvas:create-title-card", canvasId, input),
    deliverToReview: (
      canvasId: string,
      opts?: { title?: string; channel?: 'xiaohongshu' | 'douyin' | 'bilibili' | 'zhihu'; body?: string; hashtags?: string[] }
    ): Promise<{ contentId: string; assetId: string; filePath: string }> =>
      ipcRenderer.invoke("canvas:deliver-review", canvasId, opts),
    openMedia: (filePath: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("canvas:open-media", filePath),
    exportFile: (filePath: string, defaultName?: string): Promise<{ canceled: boolean; savedPath?: string }> =>
      ipcRenderer.invoke("canvas:export-file", filePath, defaultName),
    saveTextFile: (
      content: string,
      defaultName: string,
      kind?: "srt" | "json"
    ): Promise<{ canceled: boolean; savedPath?: string }> =>
      ipcRenderer.invoke("canvas:save-text-file", content, defaultName, kind),
    pickJsonFile: (): Promise<{ fileName: string; content: string } | null> =>
      ipcRenderer.invoke("canvas:pick-json-file"),
    pickLocalMedia: (
      canvasId: string
    ): Promise<Array<{ filePath: string; name: string; mediaKind: "image" | "video" | "audio" }>> =>
      ipcRenderer.invoke("canvas:pick-local-media", canvasId),
    importLocalPaths: (
      canvasId: string,
      filePaths: string[]
    ): Promise<Array<{ filePath: string; name: string; mediaKind: "image" | "video" | "audio" }>> =>
      ipcRenderer.invoke("canvas:import-local-paths", canvasId, filePaths),
    saveRenderedImage: (
      canvasId: string,
      input: { dataUrl: string; title?: string; saveAs?: boolean }
    ): Promise<{ canceled: boolean; filePath?: string; assetId?: string }> =>
      ipcRenderer.invoke("canvas:save-rendered-image", canvasId, input),
    generateCopyPack: (
      canvasId: string
    ): Promise<import("../main/production/canvas/canvasCopyPack").CanvasCopyPackResult> =>
      ipcRenderer.invoke("canvas:generate-copy-pack", canvasId),
    deliverMultiReview: (
      canvasId: string,
      variants: Array<{
        channel: import("../main/production/canvas/canvasCopyPack").CopyPackChannel;
        title: string;
        body: string;
        hashtags: string[];
      }>
    ): Promise<{
      deliveredCount: number;
      items: Array<{ channel: import("../main/production/canvas/canvasCopyPack").CopyPackChannel; contentId: string }>;
    }> => ipcRenderer.invoke("canvas:deliver-multi-review", canvasId, variants),
    getPathForFile: (file: File): string => {
      try {
        return webUtils.getPathForFile(file) || "";
      } catch {
        return "";
      }
    },
    onEvent: (
      handler: (event: import("../main/production/canvas/canvasExecutor").CanvasEventPayload) => void
    ): (() => void) => {
      const listener = (
        _e: unknown,
        payload: import("../main/production/canvas/canvasExecutor").CanvasEventPayload
      ): void => handler(payload);
      ipcRenderer.on("canvas:event", listener);
      return () => {
        ipcRenderer.removeListener("canvas:event", listener);
      };
    },
    onOpen: (handler: (payload: { canvasId: string }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { canvasId: string }): void => handler(payload);
      ipcRenderer.on("canvas:open", listener);
      return () => {
        ipcRenderer.removeListener("canvas:open", listener);
      };
    },
  },
  windowControls: {
    enabled: process.platform === "win32",
    minimize: (): void => ipcRenderer.send("gravity:window-minimize"),
    toggleMaximize: (): void => ipcRenderer.send("gravity:window-toggle-maximize"),
    close: (): void => ipcRenderer.send("gravity:window-close"),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke("gravity:window-is-maximized"),
    onMaximizedChange: (handler: (maximized: boolean) => void): (() => void) => {
      const listener = (_e: unknown, maximized: boolean): void => handler(Boolean(maximized));
      ipcRenderer.on("gravity:window-maximized-changed", listener);
      return () => {
        ipcRenderer.removeListener("gravity:window-maximized-changed", listener);
      };
    },
  },
};

contextBridge.exposeInMainWorld("gravity", api);

export type GravityApi = typeof api;
