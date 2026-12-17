import {VideoReviewRequired} from '../review/videoPublishReview';
import { validatePublishPayload } from "@gravity/core";
import { assertSessionWork, runSessionWork } from '../../sessionWork';
import { registerUpdateGuard } from "../../autoUpdate";
import { publishingPaused } from "./publishControl";
// 引力场 Gravity · 自动发布调度器(评审 #177)
//
// 设计要点:
// - 启动后每 30s 轮询一次 publish_jobs 表(queued + scheduledAt<=now)
// - 严格按 PRD §6 风险控制 6 条准入条件实现:
//   1. 逐平台知情同意(media_accounts.consentAt + consentVersion,版本过期即拒发)
//   2. 频率硬上限(settings.risk_freq_per_day_xhs 默认 3,不可由用户调高)
//   3. 拟人化执行(每个 action 间 sleep(30~120s),type delay 40~120ms)
//   4. 失败即降级(连续 N 次失败 → 账号 autoDisabled=true + auto_publish_xhs=0)
//   5. 随时可关(auto_publish_xhs 开关在 Settings)
//   6. 账号健康监测(healthCheck.ts 单独跑 24h/72h 读回)
//
// 默认关闭(auto_publish_xhs="0"),用户必须主动开启。
//
// 复用 chromium launchPersistentContext:每个 channel 一个 BrowserContext,
// 跨 job 复用,关闭时统一 close。

import type {
  Channel,
  MediaAccount,
  PublishJob,
} from "@gravity/core";
import { chromium, type BrowserContext } from "playwright-core";
import { rm } from "node:fs/promises";
// 走 repo 门面而不是 localRepo:入队(publish:enqueue → repo.addPublishJob)在 API 模式
// 写的是**服务端**,调度器若继续读本地 SQLite 会永远轮询到空表,整条链一动不动。
// repo 内部按 apiMode() 自动分流,本地模式行为不变。(评审 #180)
import {
  addPublishRecord,
  listJobsByStatus,
  listMediaAccounts,
  updateMediaAccount,
  updatePublishJobStatus,
} from "../../repo";
import { resolveChromePath } from "../../chromePath";
import { ensureChromiumProfileDir } from "../../accounts/credentials";
import { getAdapter } from "../../platforms/registry";
import { makeDesktopContext, humanSleep } from "../../platforms/adapter-runtime";
import { emitPublish } from "./publish-events";
import { complianceRejectMessage, findContextualBlockingIssues } from "../review/publishGuard";
import type { PublishRecord, PublishJobPayload } from "@gravity/core";
import { CHANNEL_LABELS, genId, needsConsent, consentState, DEADLINE_HOURS_KEY_BY_CHANNEL, unattendedDeadline } from "@gravity/core";
import { adapterAutoPublishAllowed, extensionAutoPublishAllowed } from "@gravity/core/platforms/registry";
import { AUTO_PUBLISH_KEYS, ENABLED_FIELD_BY_CHANNEL } from "./autoPublishSettings";
import { getSetting, setSetting } from "../../storage";

// settings KV 键统一从 autoPublishSettings.ts 取 —— 这里原来自己抄了一份,
// 而 ipc.ts 的读、写又各抄一份,三份不同步正是"开关从来没生效过"的根因。
// 自动发布的开关**逐渠道**(见 ENABLED_FIELD_BY_CHANNEL)——
// 原来这里是单个 `KEY_AUTO_PUBLISH_XHS`,却被当全局开关用
const KEY_RISK_FREQ = AUTO_PUBLISH_KEYS.freqPerDay;
const KEY_HUMANIZE_MIN = AUTO_PUBLISH_KEYS.humanizeMin;
const KEY_HUMANIZE_MAX = AUTO_PUBLISH_KEYS.humanizeMax;
const KEY_FAILURE_THRESHOLD = AUTO_PUBLISH_KEYS.consecutiveFailureThreshold;

interface SchedulerConfig {
  freqPerDay: number;
  humanizeMinMs: number;
  humanizeMaxMs: number;
  failureThreshold: number;
}

function readConfig(): SchedulerConfig {
  // §2.1.10 边界 clamp(评审 #180):settings 误存 'Infinity' / '1e10' / -1 / 0 / NaN 时
  // 原样使用会触发 PRD §6 违规 —— humanizeMin=0 变成「瞬时连发」被风控秒识,
  // failureThreshold=0 单次失败就关停,freqPerDay=0 永远推到次日 9 点死循环。
  // 用有限范围 + 默认值兜底,异常值 warn 提醒用户去 Settings 修。
  const cfg = {
    freqPerDay: clamp(getSetting(KEY_RISK_FREQ), "3", 1, 50),
    humanizeMinMs: clamp(getSetting(KEY_HUMANIZE_MIN), "30000", 1000, 600_000),
    humanizeMaxMs: clamp(getSetting(KEY_HUMANIZE_MAX), "120000", 1000, 600_000),
    failureThreshold: clamp(getSetting(KEY_FAILURE_THRESHOLD), "3", 1, 100),
  };
  // humanizeMinMs ≤ humanizeMaxMs 的契约强制
  if (cfg.humanizeMinMs > cfg.humanizeMaxMs) {
    console.warn(`[gravity] 配置异常:humanizeMin > humanizeMax,已自动对齐为 ${cfg.humanizeMaxMs}ms`);
    cfg.humanizeMinMs = cfg.humanizeMaxMs;
  }
  return cfg;
}

/**
 * §2.1.10:clamp 整数值到 [min, max],异常值(NaN / Infinity / 越界)回退到默认值。
 * 任何修正都 console.warn 提醒,用户用户后续可去 Settings 调真实值。
 */
function clamp(raw: string | null | undefined, fallback: string, min: number, max: number): number {
  const n = Number(raw ?? fallback);
  if (!Number.isFinite(n)) {
    console.warn(`[gravity] 配置非数值(${raw}),回退 ${fallback}`);
    return Number(fallback);
  }
  if (n < min || n > max) {
    console.warn(`[gravity] 配置越界(${n} 不在 [${min}, ${max}]),回退 ${fallback}`);
    return Number(fallback);
  }
  return Math.round(n);
}

/** 工具:今天 0 点 timestamp */
function todayStart(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 工具:读取某账号今天的「已完成 / 在飞」jobs 数量(排除 queued,避免 §2.1.1 重复加 1)
 *
 * 评审 #177 真实 dogfooding(2026-08-26):
 * 旧实现把 queued 计入 todayCount,与下面 for 循环里的 accountJobs 重复计入,
 * 频率上限被双重扣除。原本想发 3 条,实际只发 1 条 + 2 条推到明天。
 *
 * 修正语义:已落地(发布完成 / 平台审核中 / 上传中)+ 今天排期 = 今天的真实占用。
 * queued 状态的 jobs(包括本次 accountJobs 里马上要跑的)由 caller 自己按 accountJobs.length 加。 */
async function countTodayJobs(accountId: string): Promise<number> {
  const start = todayStart();
  const jobs = await listJobsByStatus([
    "uploading",
    "platform_reviewing",
    "published",
  ]);
  return jobs.filter(
    (j) =>
      j.accountId === accountId &&
      (j.finishedAt ?? j.scheduledAt) >= start,
  ).length;
}

// ---- scheduler loop ----

let timer: ReturnType<typeof setInterval> | null = null;
/** §2.1.5:tick 防重叠 —— 一次 tick 没跑完,下一次直接跳过,
 * 否则同一个 queued job 会被两次 tick 同时拣起,publish 重复执行。 */
let tickRunning = false;
let prefillRunning = 0;
registerUpdateGuard("publisher", () => tickRunning || prefillRunning > 0);

export function startPublisher(): void {
  if (timer) return;
  // 每 30s 轮询一次(频率上限 / 拟人化间隔都是分钟级,30s 足够)
  timer = setInterval(() => {
    if (tickRunning) return; // §2.1.5:防重叠
    tickRunning = true;
    runSessionWork(() => tick()).catch(() => console.warn('[gravity] 发布轮询已停止，请检查登录和网络后核对任务')).finally(() => {
      tickRunning = false;
    });
  }, 30_000);
  // 启动后立刻跑一次,避免等 30s
  if (!tickRunning) {
    tickRunning = true;
    runSessionWork(() => tick()).catch(() => console.warn('[gravity] 发布轮询已停止，请检查登录和网络后核对任务')).finally(() => {
      tickRunning = false;
    });
  }
}

/** 崩溃可能发生在平台成功与台账落库之间，超时不代表未发布。 */
async function reclaimStaleUploading(): Promise<void> {
  const STALE_UPLOADING_MS = 5 * 60 * 1000;
  const cutoff = Date.now() - STALE_UPLOADING_MS;
  const stale = (await listJobsByStatus(["uploading"])).filter(
    (j) => !j.payload.extension && (j.startedAt ?? 0) < cutoff,
  );
  for (const j of stale) {
    const receipt = getSetting(`publish_receipt:${j.id}`);
    await updatePublishJobStatus(j.id, {
      status: "waiting_user_action",
      lastError: receipt ? `平台已返回成功，请核对并补记作品链接：${receipt}` : "发布曾中断，平台结果尚未确认。请先到创作者后台核对作品，再记录链接；尚未自动重试。",
    });
  }
  if (stale.length > 0) {
    console.warn(`[gravity] publisher 启动回收了 ${stale.length} 条 stale uploading job`);
  }
}

export function stopPublisher(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

/** Prepare an editable draft in the selected account workspace and hand it back to the user. */
export async function runPrefillNote(
  accountId: string,
  payload: PublishJobPayload,
): Promise<{ ok: boolean; error?: string; needsUserAction?: string }> {
  prefillRunning++;
  try {
    const account = (await listMediaAccounts()).find(a => a.id === accountId);
    if (!account) return { ok: false, error: '账号不存在' };
    const { prefillEmbeddedDraft } = await import('../../collection/embeddedDraft');
    await prefillEmbeddedDraft(account, payload);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally { prefillRunning--; }
}

/**
 * 单次 tick:拉所有 queued + scheduledAt<=now 的 job,
 * 按 (channel, accountId) 分组,每个组合用一个 BrowserContext 处理。
 */
/**
 * 某渠道的自动发布是否开启。
 *
 * **逐渠道**判断,不是全局开关:自动发布是**逐平台**的知情同意(PRD §6)——
 * 用户对小红书点了同意,不等于同意把知乎的排队任务也发出去。
 *
 * 判据本身(能力闸门 + 设置值)在 core 的 `autoPublishAllowed`:它有三个消费者
 * (这里、`ipc` 的设置回读、`healthCheck` 的全局开关),各写一遍必然会漂。
 */
function isAutoPublishEnabled(channel: Channel): boolean {
  return adapterAutoPublishAllowed(
    channel,
    getSetting(AUTO_PUBLISH_KEYS[ENABLED_FIELD_BY_CHANNEL[channel]]),
  );
}

/** 插件路径那条无人值守的开关(与 adapter 那条**同一个设置键**:用户同意的是「这个渠道可以无人值守发」) */
function isExtensionAutoPublishEnabled(channel: Channel): boolean {
  return extensionAutoPublishAllowed(
    channel,
    getSetting(AUTO_PUBLISH_KEYS[ENABLED_FIELD_BY_CHANNEL[channel]]),
  );
}

/**
 * 这个渠道「前提不满足最多等多久(小时)」—— 没配就返 null,由 `unattendedDeadline` 退到当天结束。
 *
 * 不在这里 clamp:兜底集中在 `unattendedDeadline` 一处(空串 → 0、乱填 → NaN 都在那儿处理),
 * 两边各写一份的话,哪天改了阈值就会出现「设置页说 2 小时、调度器按 0 算」。
 */
function deadlineHoursFor(channel: Channel): number | null {
  const raw = getSetting(DEADLINE_HOURS_KEY_BY_CHANNEL[channel]);
  return raw === null || raw === undefined || raw === "" ? null : Number(raw);
}

/**
 * 「等条件」等过头了没有 —— 过了返**超时提示时刻**(报错文案要用它),没过返 `null`。
 *
 * Phase C 起它只决定「什么时候把已超时写出来」，不再把任务从自动重试里摘出来；
 * 连接/登录恢复后任务仍会继续。抽成纯函数是为了让这个阈值可测。
 *
 * 为什么要有超时提示:浏览器没开、插件没连不是这条任务的错，任务留在 `queued` 重试；
 * 但无限安静地等下去等于把任务**静默丢掉** —— 用户过两天回来看到一条「待发」，
 * 计划时刻是上周二，没有任何人告诉他那天根本没发成。
 */
export function expiredWaitDeadline(
  scheduledAt: number,
  now: number,
  maxWaitHours: number | null,
): number | null {
  const deadline = unattendedDeadline(scheduledAt, maxWaitHours);
  return now > deadline ? deadline : null;
}

/**
 * 插件路径的执行器 —— 由 `collection/index.ts` 注入(它才是持有 `ExtensionPublisher` 的地方)。
 * 调度器只管「到点了该发」,「怎么发」交给它,免得两边互相 import。
 */
let extensionExecutor: {
  dispatch: (jobId: string, legacyQueued?: PublishJob) => Promise<unknown>;
  available: () => boolean;
  loginStatus?: (channel: Channel) => Promise<{ known: boolean; loggedIn: boolean }>;
} | null = null;
export function useExtensionExecutor(value: typeof extensionExecutor): void { extensionExecutor = value; }

/** 插件路径现在**能不能**派:等条件(浏览器/登录)时任务留在 queued,下一轮再试 */
export type ExtensionDispatchBlock = "not-extension" | "channel-off" | "no-account" | "account-disabled" | "needs-consent" | "quota" | "plugin-offline" | "login-required";

/**
 * 这条排队任务现在该不该交给插件发;返 `null` = 该发。
 *
 * 抽成纯函数是为了让它**测得到** —— 这条路的闸门(能力位/开关/同意/频次/插件就绪)每一条都对应
 * 一次线上事故的教训,而它们埋在 tick 的循环里时没有单测盯得住。
 *
 * `plugin-offline` 与其它几种的处理**不同**:其它是「这条任务现在不该发」,而它是「谁都发不了,
 * 等条件好了再来」—— 按 docs/41 §3.3,任务留在 `queued`,不许标失败、也不许挪计划时刻。
 */
export function extensionDispatchBlock(
  job: Pick<PublishJob, "channel" | "accountId" | "payload">,
  ctx: {
    pluginAvailable: boolean;
    channelEnabled: boolean;
    account: Pick<MediaAccount, "autoDisabled"> | undefined;
    accountNeedsConsent: boolean;
    todayCount: number;
    freqPerDay: number;
    /** known=false(老插件/读取失败)时不拦，只按原来的插件路径继续。 */
    login?: { known: boolean; loggedIn: boolean } | null;
  },
): ExtensionDispatchBlock | null {
  // 只认「这条任务声明了走插件」的;老数据(没有 dispatch)一律按 adapter 处理
  if (job.payload.dispatch !== "extension") return "not-extension";
  // 能力位不在这里再判一次:`channelEnabled` 就是 `extensionAutoPublishAllowed` 的结果
  // (能力位 && 该渠道开关)。两处都判会让「该发」这条路在能力位没开的今天根本测不到,
  // 而闸门本身在 registry 已经由单测盯着。
  if (!ctx.channelEnabled) return "channel-off";
  if (!ctx.account) return "no-account";
  if (ctx.account.autoDisabled) return "account-disabled";
  if (ctx.accountNeedsConsent) return "needs-consent";
  if (ctx.todayCount >= ctx.freqPerDay) return "quota";
  // 插件没就绪放**最后**判:上面那些是「这条任务的处境」,这条是「现在这个时刻」——
  // 报错顺序反了的话,用户会看到「浏览器没开」而真正的问题是这条任务压根不该发。
  if (!ctx.pluginAvailable) return "plugin-offline";
  // 浏览器里明确没有该平台的登录记录时不要派发：否则插件会在平台页面里才发现要登录，
  // 白白把任务推进到 waiting/needs_action。留在 queued，登录后下一轮自动继续。
  if (ctx.login?.known && !ctx.login.loggedIn) return "login-required";
  return null;
}

async function tick(): Promise<void> {
  if (publishingPaused()) return;
  await reclaimStaleUploading();
  const cfg = readConfig();

  const jobs = (await listJobsByStatus(["queued"])).filter(
    (j) => !j.payload.extension && j.scheduledAt <= Date.now(),
  );
  if (jobs.length === 0) return;

  // 按 channel 调度(本期仅 xhs 真实现,其他 5 个 stub 立即返失败)
  const byChannel = new Map<Channel, PublishJob[]>();
  for (const j of jobs) {
    const arr = byChannel.get(j.channel) ?? [];
    arr.push(j);
    byChannel.set(j.channel, arr);
  }

  for (const [channel, channelJobs] of byChannel) {
    try {
      await runExtensionJobs(channel, channelJobs, cfg);
    } catch (err) {
      console.error(`[gravity] 内置浏览器调度失败 channel=${channel}`, err);
    }
  }
}

/**
 * 插件路径的**无人值守**发布(docs/41 §3.2):任务由插件在**用户自己的浏览器**里代提交。
 *
 * 三条纪律:
 * - **串行**:插件一次只能发一个;而且认领成功那条立刻不再是 `queued`(转 uploading),
 *   下一轮 tick 自然不会再拣它 —— 不需要额外的锁;
 * - **前提不满足就原样留在 `queued`**(§3.3):浏览器没开、插件没连,不是这条任务的错,
 *   不该标失败、也不该挪它的计划时刻;
 * - **不许默认同意**:需要拍板的地方(读到另一篇 / 标题不一致)由插件那边停下来转人工 ——
 *   这条路上没有「替用户认」的分支(§3.4)。
 */
async function runExtensionJobs(channel: Channel, jobs: PublishJob[], cfg: SchedulerConfig): Promise<void> {
  const login = extensionExecutor?.loginStatus
    ? await extensionExecutor.loginStatus(channel).catch(() => null)
    : null;
  for (const snapshot of jobs) {
    if (publishingPaused()) return;
    const job=(await listJobsByStatus(['queued'])).find(j=>j.id===snapshot.id);
    if(!job||job.scheduledAt>Date.now())continue;
    const account = (await listMediaAccounts()).find((a) => a.id === job.accountId);
    const todayCount = account ? await countTodayJobs(account.id) : 0;
    // Older queues stored the pre-browser adapter route. Claim the existing job
    // through the same server transaction; never create a replacement submission.
    const legacyQueued = job.payload.dispatch !== 'extension' ? job : undefined;
    if (legacyQueued && !isAutoPublishEnabled(channel)) continue;
    const routedJob = legacyQueued ? { ...job, payload: { ...job.payload, dispatch: 'extension' as const } } : job;
    const block = extensionDispatchBlock(routedJob, {
      pluginAvailable: extensionExecutor?.available() ?? false,
      channelEnabled: isExtensionAutoPublishEnabled(channel),
      account,
      // 拿不到账号时保守当作「还缺同意」:宁可说「等你同意」,也不要说「这就发」然后不发
      accountNeedsConsent: account ? needsConsent(account) : true,
      todayCount,
      freqPerDay: cfg.freqPerDay,
      login,
    });

    if (block === null) {
      try { validatePublishPayload(job.payload, job.channel); } catch(error) {
        const message=error instanceof Error?error.message:"发布内容不合法";
        await updatePublishJobStatus(job.id,{status:"waiting_user_action",lastError:message});
        emitPublish({type:"job-progress",jobId:job.id,status:"waiting_user_action",message});
        continue;
      }
      try {
        await extensionExecutor!.dispatch(job.id, legacyQueued);
      } catch (error) {
        const latest=(await listJobsByStatus(['queued'])).find(j=>j.id===job.id);
        if(!latest||latest.scheduledAt>Date.now())continue;
        const message = error instanceof Error ? error.message : "发布没派出去";
        // 认领失败多半是状态冲突(已经不在排队 / 已在插件里执行),重试一次就对了;
        // 试到第二次仍不成 → 转人工,别让它一轮一轮地转下去
        if(error instanceof VideoReviewRequired){
          await updatePublishJobStatus(job.id,{status:'waiting_user_action',lastError:message});
          emitPublish({type:'job-progress',jobId:job.id,status:'waiting_user_action',message});
        }else if (job.attemptCount >= 2) await markAbandoned(job.id, message);
        else await updatePublishJobStatus(job.id, { lastError: message });
      }
      continue;
    }
    if (block === "quota") {
      // 与 adapter 那条同一个处置:顺延到次日 9 点(明天再来,而不是今天反复试)
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(9, 0, 0, 0);
      await updatePublishJobStatus(job.id, { status: "queued", scheduledAt: tomorrow.getTime(), lastError: "今日频率已达上限,推到次日 9 点" });
      continue;
    }
    if (block === "needs-consent" && account) {
      emitPublish({
        type: "consent-needed",
        accountId: account.id,
        message: consentState(account) === "stale"
          ? "自动发布风险告知已更新,请重新阅读并同意后再发布"
          : "请先在媒体账号中心同意自动发布条款",
      });
      continue; // 留在 queued:用户重新同意后下一个 tick 照常发
    }
    if (block === "no-account" || block === "account-disabled") {
      await markAbandoned(job.id, block === "no-account" ? "账号不存在" : "账号已被自动停用(连续失败超阈值)");
      continue;
    }
    if (block === "login-required") {
      const message = `浏览器里还没有登录${CHANNEL_LABELS[channel] ?? channel}；登录后会自动继续这条发布`;
      if (job.lastError !== message) {
        await updatePublishJobStatus(job.id, { lastError: message });
        emitPublish({ type: "job-progress", jobId: job.id, status: "queued", message });
      }
      continue; // 留在队列，登录状态恢复后下一轮自动派发
    }
    if (block === "plugin-offline") {
      const expired = expiredWaitDeadline(job.scheduledAt, Date.now(), deadlineHoursFor(channel));
      if (expired !== null) {
        // Phase C：等浏览器/插件不是这条任务的错，也不再转交人工 —— 留在队列里，
        // 只把「已超过计划时间」说清楚；连接恢复后下一轮会自动继续。
        const message = `已超过计划时间（${new Date(expired).toLocaleString("zh-CN")}），正在等待 Gravity 内置浏览器就绪，就绪后将自动继续`;
        if (job.lastError !== message) {
          await updatePublishJobStatus(job.id, { lastError: message });
          emitPublish({ type: "job-progress", jobId: job.id, status: "queued", message });
        }
      }
      continue; // 原样留在 queued，不标失败、也不挪计划时刻
    }
    // 其余(渠道开关没开):**什么都不做** —— 留在 queued 等下一轮。
    // 开关是用户自己关的,不设截止:他哪天想发了打开就是,不该被系统判成「要你处理」。
  }
}

function executeJob(account: MediaAccount, job: PublishJob, cfg: SchedulerConfig): Promise<void> {
  return runSessionWork(() => executeJobInSession(account, job, cfg));
}

async function executeJobInSession(
  account: MediaAccount,
  job: PublishJob,
  cfg: SchedulerConfig,
): Promise<void> {
  assertSessionWork();
  if (publishingPaused()) return;
  const current=(await listJobsByStatus(['queued'])).find(j=>j.id===job.id);
  if(!current||current.scheduledAt>Date.now())return;
  job=current;
  // 持久凭据按随机任务 ID 隔离，重启或手工重试也不能再次提交。
  const receiptKey = `publish_receipt:${job.id}`;
  const receipt = getSetting(receiptKey);
  if (receipt) {
    await updatePublishJobStatus(job.id, {status:'waiting_user_action', lastError:`平台已返回成功，请核对并补记作品链接：${receipt}`});
    return;
  }
  await updatePublishJobStatus(job.id, { status: "uploading", startedAt: Date.now() });
  emitPublish({ type: "job-started", jobId: job.id });
  emitPublish({
    type: "job-progress",
    jobId: job.id,
    status: "uploading",
    message: "正在打开小红书创作者后台...",
  });

  let ctx: Context | null = null;
  let submissionStarted = false;
  let confirmedUrl: string | undefined;
  try {
    ctx = await launchContext(account);
    const desktop = makeDesktopContext(ctx.context, ctx.profileDir);

    // ensureSession:首次 / cookie 失效时引导用户扫码
    const ensure = await getAdapter(account.channel).ensureSession(desktop);
    if (!ensure.ok) {
      if (ensure.needsUserAction) {
        // §2.1.4:不让 needsUserAction 的 job 留在 queued —— 下次 30s tick 会重弹 Chrome
        // (页面跳到 passport.xiaohongshu.com → 再次 needsUserAction → 死循环)
        // 改为 waiting_user_action,scheduler tick 只拣 queued 不拣 waiting_user_action,
        // 需要用户在 UI 主动重置后重新入队。
        emitPublish({
          type: "consent-needed",
          accountId: account.id,
          message: ensure.needsUserAction,
        });
        await updatePublishJobStatus(job.id, {
          status: "waiting_user_action",
          lastError: "等待用户扫码/登录,需在 UI 主动重置后重新入队",
        });
        return;
      }
      await onFailure(account, job.id, ensure.error ?? "ensureSession 失败");
      return;
    }

    emitPublish({
      type: "job-progress",
      jobId: job.id,
      status: "uploading",
      message: "正在拟人化发布...",
    });
    // 拟人化:发布动作前的随机等待(让系统不觉得在瞬时连发)
    await humanSleep(cfg.humanizeMinMs / 3, cfg.humanizeMaxMs / 3);

    // 合规闸门第 3 层:入队时合规 ≠ 此刻合规 —— 内容可能在入队之后被编辑过。
    // 这是最后一道,过了这行就真的发到平台上了(评审 #181)。
    const blocking = await findContextualBlockingIssues(job.payload, account.channel);
    if (blocking.length > 0) {
      await onFailure(account, job.id, complianceRejectMessage(blocking));
      return;
    }

    if (publishingPaused()) {
      await updatePublishJobStatus(job.id, {status:"queued", lastError:"本机发布已暂停，恢复后继续"});
      return;
    }
    assertSessionWork();
    submissionStarted = true;
    const result = await getAdapter(account.channel).publishNote(desktop, job.payload);
    if (result.ok && result.value) {
      confirmedUrl = result.value.noteUrl;
      setSetting(receiptKey, confirmedUrl);
    }
    assertSessionWork();
    if (!result.ok || !result.value) {
      const reason = (result.needsUserAction || result.error || "适配器未返回成功凭据").slice(0, 800);
      const message = result.submissionAttempted === false
        ? `尚未点击发布：${reason}。请处理后重新安排，尚未自动重试。`
        : `发布结果待核对：${reason}。请先到平台核对作品，尚未自动重试。`;
      await updatePublishJobStatus(job.id, {status:"waiting_user_action", lastError:message});
      emitPublish({type:"job-progress",jobId:job.id,status:"waiting_user_action",message});
      return;
    }

    // 成功凭据已留本地；后续台账失败不会再次发布。
    // 成功:写 publish_records + 推 job-success 事件
    const record: PublishRecord = {
      id: genId("pub"),
      taskId: job.taskId,
      accountId: account.id,
      channel: account.channel,
      url: result.value.noteUrl,
      title: job.payload.title,
      utmCampaign: job.payload.utmLink,
      publishedAt: Date.now(),
      // job 里那一版就是这次发出去的,记下来供日后核对链接时取标题
      variantId: job.payload.variantId,
    };
    await addPublishRecord(record);
    await updatePublishJobStatus(job.id, {
      status: "published",
      finishedAt: Date.now(),
      attemptCount: job.attemptCount + 1,
      publishRecordId: record.id,
      lastError: null,
    });
    emitPublish({
      type: "job-success",
      jobId: job.id,
      noteUrl: result.value.noteUrl,
    });
  } catch (err) {
    // 旧会话不得使用新登录凭据补写台账；uploading 会在恢复时转人工核对。
    assertSessionWork();
    if (submissionStarted) {
      await updatePublishJobStatus(job.id, {status:'waiting_user_action', lastError:confirmedUrl
        ? `平台已返回成功，但台账未保存完成。请核对并补记作品链接：${confirmedUrl}`
        : '发布提交已开始，但结果未确认。请先到平台核对作品，尚未自动重试。'});
    } else await onFailure(account, job.id, err instanceof Error ? err.message : String(err));
  } finally {
    if (ctx) await ctx.context.close().catch(() => {});
  }
}

interface Context {
  context: BrowserContext;
  profileDir: string;
}

export interface LaunchContextOptions {
  /** 强制直连,不走系统代理。默认由 detectProxyIssue 自动决定。 */
  forceNoProxy?: boolean;
  /** 扫码重绑前清除该账号旧登录态，必须在 Chrome 启动前完成。 */
  resetProfile?: boolean;
}

export async function launchContext(
  account: MediaAccount,
  opts: LaunchContextOptions = {},
): Promise<Context> {
  const profileDir = ensureChromiumProfileDir(account.id);
  if (opts.resetProfile) await rm(profileDir, { recursive: true, force: true });
  // 启动前校验本机 Chrome 文件，避免空路径或未安装的 Chromium 回退。
  const chromePath = resolveChromePath();
  // 代理处理:用户系统开了 V2Ray / Clash 等全局代理时,playwright 沿用系统
  // 代理,代理没起来 → ERR_TUNNEL_CONNECTION_FAILED。
  // 默认由调用方先做 proxy probe(走 node fetch,不受 chromium 代理影响)决定
  // forceNoProxy;用户也可 GRAVITY_NO_PROXY=1 强制直连(测试用)。
  const noProxy =
    opts.forceNoProxy === true || process.env.GRAVITY_NO_PROXY === "1";
  const proxyArgs = noProxy ? ["--no-proxy-server"] : [];
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
    executablePath: chromePath,
    viewport: { width: 1280, height: 900 },
    locale: "zh-CN",
    ...(proxyArgs.length > 0 ? { args: proxyArgs } : {}),
  });
  return { context, profileDir };
}

/** 失败处理:累计失败 / 推 retry / 超阈值降级
 *
 * §2.1.2(评审 #177 真实 dogfooding):旧实现直接读入参 account.consecutiveFailures,
 * 多个 job 并发失败时都读到同一个旧值,真实连续失败被低估,自动停用永远触发不了。
 * 修法:进入 onFailure 第一件事重新 fetch 当前账号状态,以最新值为准。
 *
 * §2.1.3:旧实现超阈值时 setSetting(KEY_AUTO_PUBLISH_XHS, "0") 把全局 xhs 开关关掉,
 * 一个账号失败导致整个 xhs 调度停摆(其他账号也跑不了)。
 * 修法:只设单账号 autoDisabled=true,全局开关留给用户在 Settings 里手动控制。 */
async function onFailure(
  account: MediaAccount,
  jobId: string,
  error: string,
): Promise<void> {
  const job = await readJob(jobId);
  const attemptCount = (job?.attemptCount ?? 0) + 1;
  // §2.1.2:重新拉一次账号,获取最新的 consecutiveFailures(避免与同 tick 其他失败并发时读到旧值)
  const freshAccount =
    (await listMediaAccounts()).find((a) => a.id === account.id) ?? account;
  const consecutive = freshAccount.consecutiveFailures + 1;
  const cfg = readConfig();

  emitPublish({
    type: "job-failed",
    jobId,
    error,
    willRetry: consecutive < cfg.failureThreshold,
  });

  if (consecutive >= cfg.failureThreshold) {
    // 失败即降级(per-account):账号 autoDisabled=true,
    // scheduler 后续 tick 看到 autoDisabled=true 自动跳过(见 runChannel)
    await updateMediaAccount(account.id, {
      autoDisabled: true,
      consecutiveFailures: consecutive,
    });
    await updatePublishJobStatus(jobId, {
      status: "failed_abandoned",
      finishedAt: Date.now(),
      attemptCount,
      lastError: `${error}(连续失败 ${consecutive} 次,自动停用)`,
    });
    emitPublish({
      type: "health-degraded",
      accountId: account.id,
      dropPct: 100,
    });
  } else {
    // 重试:5 分钟后
    await updateMediaAccount(account.id, { consecutiveFailures: consecutive });
    await updatePublishJobStatus(jobId, {
      status: "failed_retry",
      attemptCount,
      lastError: error,
      scheduledAt: Date.now() + 5 * 60_000,
    });
  }
}

async function markAbandoned(jobId: string, error: string): Promise<void> {
  emitPublish({
    type: "job-failed",
    jobId,
    error,
    willRetry: false,
  });
  await updatePublishJobStatus(jobId, {
    status: "failed_abandoned",
    finishedAt: Date.now(),
    lastError: error,
  });
}

// listJobsByStatus 已经是 repo.ts 的门面;这里写一个本地 readJob 给 onFailure 用,
// 避免每次都拉全表(实际生产可优化为按 id 查,本 PR 保持简单)
async function readJob(jobId: string): Promise<PublishJob | undefined> {
  return (
    await listJobsByStatus([
      "queued",
      "uploading",
      "platform_reviewing",
      "published",
      "failed_retry",
      "failed_abandoned",
    ])
  ).find((j) => j.id === jobId);
}

// ---- exports for status: int + last-tick timestamp(渲染层可读,不强制) ----
export const _internal = { readConfig, todayStart, executeJob, reclaimStaleUploading };
