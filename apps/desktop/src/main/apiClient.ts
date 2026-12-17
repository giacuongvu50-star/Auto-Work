import type { AdapterRecovery } from '@gravity/core';
import { workspaceHeaders } from './workspace/profiles/workspaceIdentity';
import type { RecoverableWorkspace, WorkspaceStartInput, WorkspaceStartResult } from '@gravity/core';
import { assertSessionWork } from './sessionWork';
import { validateApiBaseUrl } from "./apiTransport";
import { describeFetchError, genId, isAbortError } from "@gravity/core";
import type {
  Asset,
  AssetKind,
  ChatMessage,
  ChatSession,
  Diagnosis,
  GeneratedContent,
  Line,
  MediaAccount,
  MetricEntry,
  Plan,
  PlanTask,
  Profile,
  PublishJob,
  PublishJobInput,
  PublishJobStatusName,
  PublishRecord,
  Strategy,
  TaskStatus,
  WeeklyReview,
  AccountStatSnapshot,
} from "@gravity/core";
import { getSetting } from "./storage";

/**
 * 服务端 API 客户端(主进程)。
 * 服务地址解析顺序:设置页配置(settings 表,打包分发后的唯一途径)→ 环境变量
 * GRAVITY_API_URL(开发期)→ 均无则回退本地 mock(见 auth.ts / repo.ts)。
 * 渲染进程禁止直连网络,一切请求走主进程。
 */

export const API_URL_KEY = "api_base_url";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * 服务端**压根没连上**(网络层失败:连接被拒 / DNS 解析不了 / 证书 / 超时)——
 * 没拿到任何 HTTP 响应,`status` 记 0。
 *
 * 与 ApiError 分开:ApiError 是「服务端答复了,但状态码非 2xx」,要区分处理(如 401 清令牌);
 * 这一类是「地址或网络不对」,用户该去查设置页的服务地址。文案只给可操作的一句,
 * 技术细节(undici 埋在 cause 里的 ECONNREFUSED / ENOTFOUND)进主进程日志。
 *
 * 起因(2026-09-18 实机反馈):客户端的服务地址指向一个没在跑的本地端口,点「重生成」
 * 只看到一句 `fetch failed`,没有任何指向 —— 连重算处理器第一步的 `getActiveProfile()`
 * 都过不去,用户却以为是自己的 API Key 有问题。
 */
export class ApiUnavailableError extends ApiError {
  constructor(base: string) {
    super(0, `无法连接服务端 ${base}(请检查设置页的服务地址与网络)`);
    this.name = "ApiUnavailableError";
  }
}

/**
 * 服务端基址,**归一化成站点根**(不带 `/api/vN`)。
 *
 * 为什么要剥掉:设置页的占位符(`https://你的域名/api/v1`)与部署手册都让用户把
 * 版本段一起填进来,而所有下游拼接都会自己补 `/api/v1` ——
 * `request()` 补一次,core 的 proxy provider(`${base}/api/v1/proxy/llm`)再补一次。
 * 不归一化就会拼成 `/api/v1/api/v1/...`,全线 404。两种填法都接受:
 * `https://host` 与 `https://host/api/v1` 等价。
 *
 * 注:配置成 `/api/v2` 也会被剥成站点根并按 v1 请求 —— 服务端目前只有 v1,
 * 真出 v2 时应在 apiClient 与 core/providers/proxy.ts 两处同步改常量。
 */
export function apiBaseUrl(): string | null {
  let raw = process.env.GRAVITY_API_URL ?? "";
  try {
    raw = getSetting(API_URL_KEY) ?? raw;
  } catch {
    // storage 未初始化(启动早期,理论不会走到):退回环境变量
  }
  const base = raw.trim().replace(/\/+$/, "").replace(/\/api\/v\d+$/i, "");
  return base || null;
}

export function apiMode(): boolean {
  return Boolean(apiBaseUrl());
}

/** 当前用户令牌(auth.ts 登录成功后注入;所有业务请求自动带 Bearer 头) */
let authToken: string | null = null;
let authTokenBase: string | null = null;
let authGeneration = 0;

export function apiAuthenticated(): boolean { return apiMode() && Boolean(getApiToken()); }

/** 当前 session token(主进程持有,渲染层零接触)。未登录时返 null。 */
export function getApiToken(): string | null {
  return authTokenBase === apiBaseUrl() ? authToken : null;
}

export function setApiToken(token: string | null): void {
  if (authToken !== token) authGeneration++;
  authToken = token;
  authTokenBase = token ? apiBaseUrl() : null;
}

export class ApiTimeoutError extends ApiError {
  constructor(writing: boolean) {
    super(0, writing ? "请求超时，请先刷新核对保存结果，再决定是否重试；尚未自动重试。" : "读取超时，请检查网络后重试。");
    this.name = "ApiTimeoutError";
  }
}

/**
 * 任务行的线上形状:服务端直接把数据库行返回,`content_id` / `angle` 这类可空列
 * 在 JSON 里是 null;而 `PlanTask` 的可选字段只允许 undefined。HTTP 边界必须收敛。
 *
 * 2026-11-06 事故:`content:stop-generation` 把 `contentId: null` 发给服务端,
 * 被 PATCH 路由判成「内容编号不合法」,恢复按钮点了没反应,任务卡在生成中。
 */
type PlanTaskWire = Omit<PlanTask, "angle" | "contentId"> & {
  angle?: string | null;
  contentId?: string | null;
};

function normalizePlanTask(task: PlanTaskWire): PlanTask {
  return { ...task, angle: task.angle ?? undefined, contentId: task.contentId ?? undefined };
}

type PlanBundleWire = { plan: Plan; tasks: PlanTaskWire[] };

function normalizePlanBundle(bundle: PlanBundleWire | null): { plan: Plan; tasks: PlanTask[] } | null {
  return bundle ? { plan: bundle.plan, tasks: bundle.tasks.map(normalizePlanTask) } : null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  assertSessionWork();
  const writing = !["GET", "HEAD"].includes(init?.method?.toUpperCase() ?? "GET");
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new ApiTimeoutError(writing);
      reject(error); controller.abort(error);
    }, writing ? 60_000 : 30_000);
    onAbort = () => {
      const reason = init?.signal?.reason ?? new DOMException("已取消", "AbortError");
      reject(reason); controller.abort(reason);
    };
    if (init?.signal?.aborted) onAbort();
    else init?.signal?.addEventListener("abort", onAbort, { once: true });
  });
  try {
    // 包含读取响应体的时间；超时后写操作不会自动重发。
    return await Promise.race([deadline, requestOnce<T>(path, { ...init, signal: controller.signal })]);
  } finally {
    clearTimeout(timer);
    if (onAbort) init?.signal?.removeEventListener("abort", onAbort);
  }
}

async function requestOnce<T>(path: string, init?: RequestInit): Promise<T> {
  const base = validateApiBaseUrl(apiBaseUrl() ?? "");
  if (!base) throw new Error("未配置 GRAVITY_API_URL");
  // 服务端 Next.js App Router 在 app/api/v1/* 下,所有路由挂载在 /api/v1/* 前缀;
  // 调用点统一用不带前缀的 path(request("/auth/register")),由这里统一补 /api/v1。
  // 已带 /api/v1 前缀的不重复加(允许自定义路径如 /api/v2/*)。
  const normalizedPath = path.startsWith("/api/") ? path : `/api/v1${path.startsWith("/") ? path : `/${path}`}`;
  const headers: Record<string, string> = { "Content-Type": "application/json", ...workspaceHeaders() };
  const token = getApiToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`${base}${normalizedPath}`, { ...init, redirect: "error", headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) } });
  } catch (err) {
    if (init?.signal?.aborted) throw init.signal.reason;
    // 取消(如停止生成)不是「服务端不可用」,原样抛给上层
    if (isAbortError(err)) throw err;
    // 网络层压根没连上:界面给可操作文案,原始原因(ECONNREFUSED / ENOTFOUND)进日志
    console.error(`[gravity] 服务端不可达:${base}${normalizedPath} — ${describeFetchError(err)}`);
    throw new ApiUnavailableError(base);
  }
  if (!res.ok) {
    let message = `请求失败(HTTP ${res.status})`;
    try {
      const data = (await res.json()) as { error?: unknown };
      if (typeof data.error === "string") message = data.error;
    } catch {
      // 非 JSON 错误体,保留默认消息
    }
    throw new ApiError(res.status, message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface ApiUser {
  id: string;
  email: string;
}

export interface ApiAuthResult {
  token: string;
  user: ApiUser;
}

/** 认证端点 */
export const api = {
  requestPasswordReset: (email:string):Promise<{ok:boolean}> => request("/auth/forgot-password",{method:"POST",body:JSON.stringify({email})}),
  register: (email: string, password: string): Promise<ApiAuthResult> =>
    request<ApiAuthResult>("/auth/register", { method: "POST", body: JSON.stringify({ email, password }) }),
  login: (email: string, password: string): Promise<ApiAuthResult> =>
    request<ApiAuthResult>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  logout: (token: string): Promise<{ ok: boolean }> =>
    request<{ ok: boolean }>("/auth/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }),
  session: (token: string): Promise<{ user: ApiUser }> =>
    request<{ user: ApiUser }>("/auth/session", { headers: { Authorization: `Bearer ${token}` } }),
};

/** 业务数据端点(与 repo.ts 的仓储函数一一对应) */
export const apiV1 = {
  searchReferenceVideos: (platform:string,query:string):Promise<{items:import('@gravity/core').ReferenceVideoCandidate[]}> => request('/references/videos/search',{method:'POST',body:JSON.stringify({platform,query})}),
  resolveReferenceVideo: (platform:string,id:string):Promise<{embedUrl:string}> => request('/references/videos/resolve',{method:'POST',body:JSON.stringify({platform,id})}),
  privacyStatus: (): Promise<{request:{id:string;status:string;updatedAt:string}|null}> => request("/auth/privacy"),
  privacyAction: (action:"export"|"request"|"cancel",password:string):Promise<unknown> => request("/auth/privacy",{method:"POST",body:JSON.stringify({action,password,...(action==="request"?{confirmation:"申请人工注销"}:{})})}),

  getChatMemory: (sessionId: string): Promise<import("@gravity/core").ChatMemorySnapshot> =>
    request(`/chat/sessions/${encodeURIComponent(sessionId)}/memory`),
  updateChatMemory: (sessionId: string, command: import("@gravity/core").MemoryCommand): Promise<import("@gravity/core").ChatMemorySnapshot> =>
    request(`/chat/sessions/${encodeURIComponent(sessionId)}/memory`, { method: "POST", body: JSON.stringify(command) }),
  getContextKey: (): string => `${apiBaseUrl() ?? ""}#${authGeneration}`,
  submitCollection: (batch: import("@gravity/core").CollectionBatch): Promise<import("@gravity/core").CollectionReceipt> =>
    request("/collection/metrics", { method: "POST", body: JSON.stringify(batch) }),
  getState: (view?: "summary" | "snapshot"): Promise<{
    line: Line | null;
    profile: Profile | null;
    diagnosis: Diagnosis | null;
    strategy: Strategy | null;
    activeSessionId: string | null;
    messages: ChatMessage[];
    activePlan: { plan: Plan; tasks: PlanTask[] } | null;
    lastPageText: string | null;
  }> => request<{
    line: Line | null;
    profile: Profile | null;
    diagnosis: Diagnosis | null;
    strategy: Strategy | null;
    activeSessionId: string | null;
    messages: ChatMessage[];
    activePlan: PlanBundleWire | null;
    lastPageText: string | null;
  }>(`/workbench/state${view ? `?view=${view}` : ""}`).then(state => ({ ...state, activePlan: normalizePlanBundle(state.activePlan) })),

  getKv: (key: string): Promise<{ key: string; value: string | null }> =>
    request(`/workbench/kv?key=${encodeURIComponent(key)}`),

  setKv: (key: string, value: string): Promise<{ ok: boolean }> =>
    request("/workbench/kv", { method: "POST", body: JSON.stringify({ key, value }) }),

  reset: (): Promise<{ ok: boolean }> => request("/workbench/reset", { method: "POST" }),

  importBundle: (bundle: unknown): Promise<{ ok: boolean; counts: Record<string, number> }> =>
    request("/workbench/import", { method: "POST", body: JSON.stringify(bundle) }),

  getActiveProfile: (): Promise<{ profile: Profile | null }> => request("/profiles"),

  saveProfile: (profile: Profile): Promise<{ ok: boolean }> =>
    request("/profiles", { method: "POST", body: JSON.stringify({ profile }) }),

  clearActiveProfile: (): Promise<{ ok: boolean }> => request("/profiles", { method: "DELETE" }),

  createDemoWorkspace: (): Promise<{ profileId: string }> => request("/profiles/demo", { method: "POST" }),
  createWorkspace: (input: WorkspaceStartInput): Promise<WorkspaceStartResult> =>
    request("/profiles/workspaces", { method: "POST", body: JSON.stringify(input) }),
  recoverableWorkspaces: (): Promise<{ sessions: RecoverableWorkspace[] }> => request("/profiles/workspaces"),

  listProfiles: (): Promise<{ profiles: Profile[] }> => request("/profiles/all"),

  switchProfile: (profileId: string): Promise<{ ok: boolean }> =>
    request("/profiles/switch", { method: "POST", body: JSON.stringify({ profileId }) }),

  /** 归档档案(软删,进回收站) */
  archiveProfile: (profileId: string): Promise<{ ok: boolean }> =>
    request(`/profiles/${encodeURIComponent(profileId)}/archive`, { method: "POST" }),

  /** 还原归档档案 */
  restoreProfile: (profileId: string): Promise<{ ok: boolean }> =>
    request(`/profiles/${encodeURIComponent(profileId)}/restore`, { method: "POST" }),

  /** 回收站:已归档档案(带 deletedAt) */
  listArchivedProfiles: (): Promise<{ profiles: Array<Profile & { deletedAt: number }> }> =>
    request("/profiles/archived"),

  /** 级联删档案;filePaths 是该档案下素材的本地路径,交客户端 unlink */
  deleteProfile: (profileId: string): Promise<{ ok: boolean; filePaths: string[] }> =>
    request(`/profiles/${encodeURIComponent(profileId)}`, { method: "DELETE" }),

  getLatestDiagnosis: (profileId: string): Promise<{ diagnosis: Diagnosis | null }> =>
    request(`/diagnoses?profileId=${encodeURIComponent(profileId)}`),

  saveDiagnosis: (diagnosis: Diagnosis): Promise<{ ok: boolean }> =>
    request("/diagnoses", { method: "POST", body: JSON.stringify({ diagnosis }) }),

  getLatestStrategy: (profileId: string): Promise<{ strategy: Strategy | null }> =>
    request(`/strategies?profileId=${encodeURIComponent(profileId)}`),

  saveStrategy: (strategy: Strategy): Promise<{ ok: boolean }> =>
    request("/strategies", { method: "POST", body: JSON.stringify({ strategy }) }),

  updateStrategy: (id: string, strategy: Strategy): Promise<{ ok: boolean }> =>
    request(`/strategies/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ strategy }) }),

  confirmStrategy: (strategyId: string): Promise<{ ok: boolean }> =>
    request("/strategies/confirm", { method: "POST", body: JSON.stringify({ strategyId }) }),

  discardDraft: (): Promise<{ ok: boolean }> => request("/strategies/discard", { method: "POST" }),

  getLatestPlan: (strategyId: string): Promise<{ plan: Plan | null }> =>
    request(`/plans?strategyId=${encodeURIComponent(strategyId)}`),

  renameCreation: (input:{profileId:string;id:string;title:string;onlyIfUntitled?:boolean}):Promise<{task:PlanTask}> => request('/creations',{method:'PATCH',body:JSON.stringify(input)}),
  deleteCreations: (input:{profileId:string;ids:string[]}):Promise<{deleted:number}> => request('/creations',{method:'DELETE',body:JSON.stringify(input)}),
  listCreations: (): Promise<{tasks: PlanTask[]}> => request('/creations'),
  createIndependent: (input: {profileId:string;topic:string;goal:string;channel:PlanTask['channel'];format:PlanTask['format']}): Promise<{task:PlanTask}> => request('/creations', {method:'POST',body:JSON.stringify(input)}),
  savePlan: (plan: Plan, tasks: PlanTask[]): Promise<{ ok: boolean }> =>
    request("/plans", { method: "POST", body: JSON.stringify({ plan, tasks }) }),

  revisePlanTasks: (planId: string, profileId: string, updates: import('@gravity/core').PlanTaskRevision[]): Promise<{ ok: boolean }> =>
    request("/plans", { method: "PATCH", body: JSON.stringify({ planId, profileId, updates }) }),

  listPlanTasks: (planId: string): Promise<{ tasks: PlanTask[] }> =>
    request<{ tasks: PlanTaskWire[] }>(`/plans/tasks?planId=${encodeURIComponent(planId)}`)
      .then(result => ({ tasks: result.tasks.map(normalizePlanTask) })),

  getPlanTask: (taskId: string): Promise<{ task: PlanTask | null }> =>
    request<{ task: PlanTaskWire | null }>(`/plans/tasks/${encodeURIComponent(taskId)}`)
      .then(result => ({ task: result.task ? normalizePlanTask(result.task) : null })),

  setTaskStatus: (taskId: string, status: TaskStatus, contentId?: string): Promise<{ ok: boolean }> =>
    request(`/plans/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      // contentId 只在有值时进请求体:服务端把 null / 空串判成「内容编号不合法」,
      // 而任务还没有草稿时 contentId 天然为空。
      body: JSON.stringify({ status, ...(contentId ? { contentId } : {}) }),
    }),

  /** 旧计划里的知乎 answer 任务定向改为长文；服务端同时清理关联内容与素材占位。 */
  repairLegacyZhihuAnswer: (taskId: string): Promise<{ ok: boolean; contentId?: string | null }> =>
    request(`/plans/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      body: JSON.stringify({ repair: "zhihu-answer-to-article" }),
    }),

  /** 清空某计划的所有任务(评审 §3 段"清理任务")。返 ok + 删除行数。 */
  clearPlanTasks: (planId: string): Promise<{ ok: boolean; deleted: number }> =>
    request(`/plans/tasks?planId=${encodeURIComponent(planId)}`, { method: "DELETE" }),

  mutateSingleTask: (input: import('@gravity/core').TaskMutation): Promise<{ taskId?: string }> =>
    request(`/plans/tasks/${encodeURIComponent(input.taskId)}/manage`, { method: 'POST', body: JSON.stringify(input) }),

  saveContent: (content: GeneratedContent): Promise<{ ok: boolean }> =>
    request("/contents", { method: "POST", body: JSON.stringify({ content }) }),

  getContent: (contentId: string): Promise<{ content: GeneratedContent | null }> =>
    request(`/contents/${encodeURIComponent(contentId)}`),

  updateContent: (
    contentId: string,
    patch: { variants: GeneratedContent["variants"]; usedAssetIds?: string[]; expectedRevision?: string },
  ): Promise<{ ok: boolean; revision?: string }> =>
    (async () => {
      const current = patch.expectedRevision === undefined ? await apiV1.getContent(contentId) : null;
      const expectedRevision = patch.expectedRevision ?? current?.content?.revision;
      return request(`/contents/${encodeURIComponent(contentId)}`, { method: "PATCH", body: JSON.stringify({ ...patch, expectedRevision }) });
    })(),

  listContents: (): Promise<{ contents: GeneratedContent[] }> => request("/contents"),
  listContentPage: (options: { query?: string; cursor?: string }): Promise<{ contents: GeneratedContent[]; total: number; nextCursor: string | null }> => {
    const params = new URLSearchParams({ limit: "60" });
    for (const [key, value] of Object.entries(options)) if (value) params.set(key, value);
    return request(`/contents?${params}`);
  },

  deleteContent: (contentId: string): Promise<{ ok: boolean }> =>
    request(`/contents/${encodeURIComponent(contentId)}`, { method: "DELETE" }),

  listAssets: (kind?: AssetKind, opts?: { trash?: boolean }): Promise<{ assets: Asset[] }> => {
    const params = new URLSearchParams();
    if (kind) params.set("kind", kind);
    if (opts?.trash) params.set("trash", "1");
    const qs = params.toString();
    return request(qs ? `/assets?${qs}` : "/assets");
  },

  listAssetPage: (options: { kind?: AssetKind; query?: string; type?: string; cursor?: string }): Promise<{ assets: Asset[]; nextCursor: string | null; total: number }> => {
    const params = new URLSearchParams({ limit: "60" });
    for (const [key, value] of Object.entries(options)) if (value) params.set(key, value);
    return request(`/assets?${params}`);
  },

  addAsset: (asset: Asset, opts?: { shared?: boolean }): Promise<{ ok: boolean; inserted?: boolean }> =>
    request("/assets", { method: "POST", body: JSON.stringify({ asset, shared: opts?.shared }) }),

  deleteAsset: (id: string): Promise<{ ok: boolean }> =>
    request(`/assets/${encodeURIComponent(id)}`, { method: "DELETE" }),

  restoreAsset: (id: string): Promise<{ ok: boolean }> =>
    request(`/assets/${encodeURIComponent(id)}/restore`, { method: "POST" }),

  /** 立即永久删除单条素材(不等到 15 天到期);UI 在回收站条目「永久删除」按钮用 */
  purgeAsset: (id: string): Promise<{ ok: boolean; filePath: string | null }> =>
    request(`/assets/${encodeURIComponent(id)}/purge`, { method: "DELETE" }),

  purgeAssets: (): Promise<{ purged: { id: string; filePath: string | null }[] }> =>
    request("/assets/purge", { method: "POST" }),

  capturePublishedNote: (capture: { taskId: string; accountId: string; variantId: string; profileId: string; jobId?: string; replacesRecordId?: string; replacementConfirmed?: boolean; titleConfirmed?: boolean; evidence: import("../../../../packages/core/src/publishing/schedule/published-note").PublishedNoteEvidence }): Promise<{ url: string; message: string }> =>
    request("/publishes", { method: "POST", body: JSON.stringify({ capture }) }),

  addPublishRecord: (record: PublishRecord): Promise<{ ok: boolean }> =>
    request("/publishes", { method: "POST", body: JSON.stringify({ record }) }),

  importExternalWorks: (accountId: string, works: { url: string; title?: string }[]): Promise<{ imported: number; skipped: number }> =>
    request("/external-works", { method: "POST", body: JSON.stringify({ accountId, works, ownershipConfirmed: true }) }),

  listPublishRecordsForTask: (taskId: string): Promise<{ records: PublishRecord[] }> =>
    request(`/publishes?taskId=${encodeURIComponent(taskId)}`),

  verifyPublishRecord: (id: string, status: "present" | "missing" | "unknown", detail?: string): Promise<{ record: PublishRecord }> =>
    request(`/publishes/${encodeURIComponent(id)}/verification`, {
      method: "POST",
      body: JSON.stringify({ status, ...(detail ? { detail } : {}) }),
    }),

  listPublishOverview: (): Promise<{
    overview: { record: PublishRecord; task: PlanTask | null; latestMetric: MetricEntry | null }[];
  }> => request<{
    overview: { record: PublishRecord; task: PlanTaskWire | null; latestMetric: MetricEntry | null }[];
  }>("/publishes/overview").then(result => ({
    overview: result.overview.map(item => ({ ...item, task: item.task ? normalizePlanTask(item.task) : null })),
  })),

  /** 某个账号的历史快照(升序);账号趋势图用,见 docs/46 §6 */
  listAccountStatSnapshots: (accountId: string): Promise<{ snapshots: AccountStatSnapshot[] }> =>
    request(`/accounts/${encodeURIComponent(accountId)}`),

  /** 某条作品的指标历史(升序);趋势图用,见 docs/46 */
  listMetricEntries: (recordId: string): Promise<{ entries: MetricEntry[] }> =>
    request(`/metrics?recordId=${encodeURIComponent(recordId)}`),

  addMetricEntry: (entry: MetricEntry): Promise<{ ok: boolean }> =>
    request("/metrics", { method: "POST", body: JSON.stringify({ entry }) }),

  listWeeklyReviews: (): Promise<{ reviews: WeeklyReview[] }> => request("/reviews"),

  saveWeeklyReview: (review: WeeklyReview): Promise<{ ok: boolean }> =>
    request("/reviews", { method: "POST", body: JSON.stringify({ review }) }),

  createSession: (session: ChatSession): Promise<{ ok: boolean; profileId?: string | null }> =>
    request("/chat/sessions", { method: "POST", body: JSON.stringify({ session }) }),

  listSessions: (): Promise<{ sessions: { id: string; title: string; createdAt: number }[]; profileId?: string | null }> =>
    request("/chat/sessions"),

  switchSession: (sessionId: string): Promise<{ ok: boolean }> =>
    request(`/chat/sessions/${encodeURIComponent(sessionId)}/switch`, { method: "POST" }),

  listMessages: (sessionId: string): Promise<{ messages: ChatMessage[] }> =>
    request(`/chat/sessions/${encodeURIComponent(sessionId)}/messages`),

  addChatMessage: (sessionId: string, message: ChatMessage): Promise<{ ok: boolean }> =>
    request(`/chat/sessions/${encodeURIComponent(sessionId)}/messages`, {
      method: "POST",
      body: JSON.stringify({ message }),
    }),

  deleteSession: (sessionId: string): Promise<{ ok: boolean }> =>
    request(`/chat/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" }),

  // 评审 #177:媒体账号 + 自动发布队列(②段打通平台)
  addMediaAccount: (input: Omit<MediaAccount, "id" | "createdAt">): Promise<MediaAccount> =>
    request<{ account: MediaAccount }>(`/accounts`, { method: "POST", body: JSON.stringify({ ...input, id: genId("account"), createdAt: Date.now() }) }).then((result) => result.account),

  listMediaAccounts: (scope: "profile" | "all" = "profile"): Promise<{ accounts: MediaAccount[] }> =>
    request(scope === "all" ? "/accounts?scope=all" : "/accounts"),

  linkMediaAccount: (id: string, action: "link" | "default" | "unlink"): Promise<{ ok: boolean }> =>
    request(`/accounts/${encodeURIComponent(id)}/link`, { method: action === "unlink" ? "DELETE" : "PUT", ...(action === "unlink" ? {} : { body: JSON.stringify({ isDefault: action === "default" }) }) }),

  updateMediaAccount: (
    id: string,
    patch: Partial<Omit<MediaAccount, "id" | "profileId" | "createdAt">>,
  ): Promise<{ ok: boolean }> =>
    request(`/accounts/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) }),

  deleteMediaAccount: (id: string): Promise<{ ok: boolean }> =>
    request(`/accounts/${encodeURIComponent(id)}`, { method: "DELETE" }),

  extensionPublish: (body: Record<string, unknown>): Promise<{ job: PublishJob; created: boolean }> =>
    request(`/extension-publish`, { method: "POST", body: JSON.stringify(body) }),
  addPublishJob: async (input: PublishJobInput): Promise<PublishJob> =>
    (await request<{ job: PublishJob }>(`/publish-jobs`, { method: "POST", body: JSON.stringify(input) })).job,

  listPublishJobs: (): Promise<{ jobs: PublishJob[] }> =>
    request(`/publish-jobs`),

  listJobsByStatus: (statuses: PublishJobStatusName[]): Promise<{ jobs: PublishJob[] }> =>
    request(`/publish-jobs?statuses=${encodeURIComponent(statuses.join(","))}`),

  changePublishSchedule: async (id:string,at:number|null):Promise<{ok:boolean}> => {
    const result=await request<{ok:boolean;scheduleUpdated?:boolean}>(`/publish-jobs/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify({schedule:{at}})});
    if(!result.scheduleUpdated)throw new Error('当前服务端尚未支持改期和取消排期，请更新服务端后重试');
    return result;
  },

  recoverAdapterPublish: (id:string,recovery:AdapterRecovery):Promise<{ok:boolean}> =>
    request(`/publish-jobs/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify({recovery})}),

  updatePublishJobStatus: (
    id: string,
    patch: Partial<Pick<PublishJob, "status" | "startedAt" | "finishedAt" | "attemptCount" | "lastError" | "publishRecordId" | "scheduledAt">>,
  ): Promise<{ ok: boolean }> =>
    request(`/publish-jobs/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) }),

  deletePublishJob: (id: string): Promise<{ ok: boolean }> =>
    request(`/publish-jobs/${encodeURIComponent(id)}`, { method: "DELETE" }),

  deletePublishRecord: (id: string): Promise<{ ok: boolean }> =>
    request(`/publishes/${encodeURIComponent(id)}`, { method: "DELETE" }),

  /**
   * 确认「这条作品我已从平台删掉」。
   *
   * `retireTask`:这次是「删了稍后重发」还是「**这篇不要了**」(docs/41 §2.3)—— 后者要一起
   * 把任务标 `skipped` 并取消它还排着的发布,所以**必须由服务端一次事务做完**。
   */
  confirmPublishDeleted: (id: string, opts: { retireTask?: boolean } = {}): Promise<{ record: PublishRecord }> =>
    request(`/publishes/${encodeURIComponent(id)}/deletion`, { method: "POST", body: JSON.stringify({ confirmed: true, ...(opts.retireTask ? { retireTask: true } : {}) }) }),

  // ---- 订阅与账单(用户侧;服务端端点见 apps/site/app/api/v1/billing/*)----
  // 这些端点在 M3-A 就落地了,但客户端一直没人调 —— 结果是管理员能在后台改档位 / 出账单,
  // 用户在客户端却看不到自己的档位与账单(2026-09-18 补)。
  getSubscription: (): Promise<BillingSubscription> => request("/billing/subscription"),

  getBillingUsage: (): Promise<{ ok: boolean; period: string; items: BillingUsageItem[] }> =>
    request("/billing/usage"),

  getBillingInvoices: (): Promise<{ ok: boolean; count: number; items: BillingInvoice[] }> =>
    request("/billing/invoices"),

  getBillingPlans: (): Promise<{ ok: boolean; items: BillingPlan[] }> => request("/billing/plans"),

  /** 发起支付(预下单)。返回体由服务端 checkout 决定(含支付二维码 / 跳转链接等) */
  /** 取消待支付订单(docs/24 §6.7)。只对 pending 的单有效,重复取消幂等 */
  cancelCheckout: (intentId: string): Promise<{ ok: boolean }> =>
    request("/billing/checkout/cancel", { method: "POST", body: JSON.stringify({ intentId }) }),

  startCheckout: (planId: string): Promise<Record<string, unknown>> =>
    request("/billing/checkout", { method: "POST", body: JSON.stringify({ planId }) }),

  // ---- 节点式创作画布 ----
  listCanvases: (opts?: { taskId?: string; templatesOnly?: boolean }): Promise<{ canvases: import("@gravity/core").CanvasSummary[] }> => {
    const qs = new URLSearchParams();
    if (opts?.templatesOnly) qs.set("templatesOnly", "1");
    else if (opts?.taskId) qs.set("taskId", opts.taskId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request(`/canvases${suffix}`);
  },
  getCanvas: (id: string): Promise<{ canvas: import("@gravity/core").CanvasDetail }> =>
    request(`/canvases/${encodeURIComponent(id)}`),
  createCanvas: (body: Record<string, unknown>): Promise<{ canvas: import("@gravity/core").CanvasDetail }> =>
    request("/canvases", { method: "POST", body: JSON.stringify(body) }),
  updateCanvas: (id: string, patch: Record<string, unknown>): Promise<{ canvas: import("@gravity/core").CanvasDetail }> =>
    request(`/canvases/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteCanvas: (id: string): Promise<{ ok: boolean }> =>
    request(`/canvases/${encodeURIComponent(id)}`, { method: "DELETE" }),
};

/** 订阅状态(GET /billing/subscription) */
export interface BillingSubscription {
  ok: boolean;
  plan: string;
  subscriptionStatus: string;
  planRenewsAt: string | null;
  activeSubscription: {
    id: string;
    planId: string;
    status: string;
    currentPeriodStart: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
  } | null;
  /** 最近一笔待支付订单;没有则 null。页面据此推导「待支付」提示 —— 不用客户端
   *  自己记住有没有打开过浏览器(那样关掉浏览器后提示会一直挂着)。
   *  可选:自建部署下服务端可能还没更新到这个版本,老服务端不会返回该字段。 */
  pendingCheckout?: {
    intentId: string;
    planId: string;
    amountCents: number;
    /** ISO 字符串(服务端 timestamp 经 JSON 序列化) */
    createdAt: string;
  } | null;
}

/** 本月用量一行(GET /billing/usage) */
export interface BillingUsageItem {
  kind: string;
  totalTokens: number;
  calls: number;
}

/** 账单一行(GET /billing/invoices) */
export interface BillingInvoice {
  id: string;
  periodStart: string;
  periodEnd: string;
  subtotalCents: number;
  overageCents: number;
  totalCents: number;
  currency: string;
  status: string;
  issuedAt: string | null;
  paidAt: string | null;
  invoicePdfUrl: string | null;
}

/** 可选档位(GET /billing/plans) */
export interface BillingPlan {
  checkoutAvailable?: boolean;
  id: string;
  displayName: string;
  priceCents: number;
  currency: string;
  monthlyQuota: Record<string, number>;
  /**
   * 档位权益(**生效值**:代码基线 + 管理员覆写合并后,见 docs/30-plan-entitlements.md)。
   *
   * 这是用户侧唯一该展示的「档位差异」—— token 配额是成本护栏、是内部实现,
   * 用户买的是「能跑多少活」。可选是因为自建部署的服务端可能还没更新到返回该字段的版本。
   */
  entitlements?: {
    maxProfiles: number;
    maxAccounts: number;
    monthlyPublishLimit: number;
    /**
     * 每天的图片生成张数(2026-09-22 加,见 docs/30 §5.4)。
     *
     * 与另外三项不同:它**没有服务端拦截点** —— 图片走 BYOK,请求不经过服务端,闸门在
     * 客户端主进程(`imageQuota.ts`)。可选:老服务端不返回该字段,那时按缓存 / 兜底值拦。
     */
    imageDailyQuota?: number;
    taskImageRequestLimit?: number;
    taskImageRepairLimit?: number;
    taskVideoStartLimit?: number;
    /** 每天的**视频**生成条数(2026-09-23 加,见 docs/30 §5.5)—— 与上一项完全同构 */
    videoDailyQuota?: number;
  };
  overagePolicy: string;
}
