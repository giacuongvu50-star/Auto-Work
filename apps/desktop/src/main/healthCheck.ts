// 引力场 Gravity · 自动发布健康监测(评审 #177,PRD §6 第 6 条)
//
// 24h / 72h 后读回已发布笔记的曝光 / 互动数据,与初始数据(initial metric)对比;
// 异常下跌 > settings.risk_health_drop_pct(默认 50%)→ 触发 publish:event.health-degraded,
// 渲染层 toast 提示用户,但**不自动停用**(避免误杀):
//   "近 24h 曝光下跌 60%,疑似平台限流,建议暂停该账号自动发布"
//
// 失败 / 读回 null 不重试:cookie 失效时只提示,不重试到死(PRD §6)。

import { asc, eq } from "drizzle-orm";
import * as t from "@gravity/core/db";
import { chromium } from "playwright-core";
// 同 publisher.ts:走 repo 门面,否则 API 模式下读的是空的本地表(评审 #180)
import {
  addMetricEntry,
  listJobsByStatus,
  listMediaAccounts,
  listPublishOverview,
} from "./repo";
import { ensureChromiumProfileDir } from "./accounts/credentials";
import { emitPublish } from "./publish/delivery/publish-events";
import { apiMode } from "./apiClient";
import { AUTO_PUBLISH_KEYS, ENABLED_FIELD_BY_CHANNEL } from "./publish/delivery/autoPublishSettings";
import { CHANNELS } from "@gravity/core";
import { adapterAutoPublishAllowed } from "@gravity/core/platforms/registry";
import { getSetting } from "./storage";
import { getDb } from "./storage";
import { collectCommentsWithContext } from "./comments/collection/commentCollect";
import { getAdapter } from "./platforms/registry";
import { makeDesktopContext } from "./platforms/adapter-runtime";
import type { DesktopAdapterContext } from "./platforms/adapter-runtime";

const KEY_HEALTH_DROP_PCT = AUTO_PUBLISH_KEYS.healthDropPct;

const TWENTY_FOUR_H = 24 * 60 * 60 * 1000;
const SEVENTY_TWO_H = 72 * 60 * 60 * 1000;

/** 监测窗口:[finishedAt+24h, finishedAt+72h],每小时跑一次 */
let timer: ReturnType<typeof setInterval> | null = null;
/** §2.1.5:tick 防重叠 —— 一次 tick 没跑完,下一次直接跳过(避免浏览器 context 泄漏) */
let tickRunning = false;
/** §2.1.5:启动后 5 分钟的 setTimeout 也跟踪,防止 stopHealthCheck 后还触发 */
let initialTimeout: ReturnType<typeof setTimeout> | null = null;

export function startHealthCheck(): void {
  if (timer) return;
  // 每 1h tick(健康监测不要求高频,1h 足够覆盖 24h/72h 节点)
  timer = setInterval(() => {
    if (tickRunning) return; // §2.1.5:防重叠
    tickRunning = true;
    tick().finally(() => {
      tickRunning = false;
    });
  }, 60 * 60 * 1000);
  // 启动后 5 分钟先跑一次(避免刚发布后立即读,数据未稳定)
  initialTimeout = setTimeout(() => {
    initialTimeout = null;
    if (tickRunning) return;
    tickRunning = true;
    tick().finally(() => {
      tickRunning = false;
    });
  }, 5 * 60 * 1000);
}

export function stopHealthCheck(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (initialTimeout) {
    clearTimeout(initialTimeout);
    initialTimeout = null;
  }
}

async function tick(): Promise<void> {
  // §2.1.8:读全局开关 —— 自动发布关闭时不再启动 Chromium 读老笔记指标,
  // 避免 cookie 消耗 + 隐私边界(评审 #180 §2.1.8)
  //
  // 判据是「**任何**支持全自动发布的渠道开着」。原先写死读 `xhsEnabled` —— 当前只有
  // 小红书支持全自动,所以两者等价;但那是个隐含假设,哪天真加了第二个渠道,这里会
  // 静默地继续只盯小红书。既然 `autoPublish` 这条轴已经在 core 里,就让判据跟着它走。
  if (
    !CHANNELS.some((c) =>
      adapterAutoPublishAllowed(c, getSetting(AUTO_PUBLISH_KEYS[ENABLED_FIELD_BY_CHANNEL[c]])),
    )
  ) {
    return;
  }

  // API 模式下整条健康监测不跑(评审 #180 §2.1.7 续)。
  //
  // countMetricEntries / findInitialMetric 读的是本地 SQLite,而 addMetricEntry 走 repo
  // 门面、API 模式下写的是**服务端** —— 本地表恒空 → countMetricEntries 恒返 0 →
  // `existingCount >= 2` 永不命中、`existingCount === 0` 永远命中。控制流的结果是:
  // 每小时弹一次可见的 Chrome、抓一次数据、往服务端写一行,然后立刻 return,
  // 那条跌幅告警一次都发不出来。跑一天 = 24 次弹窗 + 24 行永远用不上的数据。
  //
  // 「读不到 metric」的正确语义是**不跑**,不是「跑但不用」。这里直接停,退回零副作用。
  // 要真正支持 API 模式,需要服务端补一个「按 publishRecordId 列 metric_entries」的端点,
  // 让 countMetricEntries / findInitialMetric 也走门面 —— 留作后续 PR。
  if (apiMode()) return;

  const now = Date.now();
  const lower = now - SEVENTY_TWO_H;
  const upper = now - TWENTY_FOUR_H;
  const candidates = (await listJobsByStatus(["published"])).filter((j) => {
    const finishedAt = j.finishedAt ?? j.scheduledAt;
    return finishedAt >= lower && finishedAt <= upper && j.publishRecordId !== null;
  });
  if (candidates.length === 0) return;

  const dropPctThreshold = Number(getSetting(KEY_HEALTH_DROP_PCT) ?? "50");

  for (const job of candidates) {
    if (!job.publishRecordId) continue;
    await checkOne(job, dropPctThreshold);
  }
}

async function checkOne(
  job: { id: string; accountId: string; publishRecordId: string | null },
  dropPctThreshold: number,
): Promise<void> {
  if (!job.publishRecordId) return;
  const account = (await listMediaAccounts()).find((a) => a.id === job.accountId);
  if (!account) return;
  if (account.autoDisabled) return;

  // §2.1.7:每个 job 在监测窗口内最多跑 2 次(首次写入 baseline + 一次比较),
  // 避免 48h 窗口内每小时 fire 一次 → toast 刷屏(评审 #180 §2.1.7)。
  // 计数:metric_entries 行数 = 0(没 baseline,本轮写入但不比较);= 1(下次比较并可能 emit);
  // ≥ 2(已比过,skip)。
  const existingCount = countMetricEntries(job.publishRecordId);
  if (existingCount >= 2) return;

  let context: import("playwright-core").BrowserContext | null = null;
  try {
    const profileDir = ensureChromiumProfileDir(account.id);
    context = await chromium.launchPersistentContext(profileDir, {
      headless: false,
      channel: "chrome",
      viewport: { width: 1280, height: 900 },
      locale: "zh-CN",
    });
    const desktop: DesktopAdapterContext = makeDesktopContext(context, profileDir);
    const noteUrl = await resolveNoteUrl(job.publishRecordId);
    if (!noteUrl) return;

    const result = await getAdapter(account.channel).readNoteMetrics(desktop, noteUrl);
    if (!result.ok || !result.value) return;

    // 写本次快照到 metric_entries。必须 await(评审 #180 §1 附加发现):
    // repo.addMetricEntry 是 async,不 await 的话写失败会变成未处理的 promise
    // rejection —— 本地 better-sqlite3 是同步写没事,但门面在 API 模式下是网络调用。
    await addMetricEntry({
      id: `met_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      publishRecordId: job.publishRecordId,
      profileId: account.profileId,
      capturedAt: Date.now(),
      views: result.value.views,
      likes: result.value.likes,
      comments: result.value.comments,
      favorites: result.value.favorites,
      shares: result.value.shares,
    });

    // 顺手读评论(docs/28 P1):浏览器已经开着、账号用的是同一个登录态,这是
    // 零额外开销的一次调用 —— 再单独起一个 context 反而会因为这个 profile 目录
    // 被占着而直接失败。放在 baseline 早退之前,让「第一次只写 baseline」也顺带读评论。
    // 读评论失败不影响健康检查主流程(它只关心指标),所以吞掉异常只记一行日志。
    try {
      const c = await collectCommentsWithContext(desktop, job.publishRecordId, account.channel);
      if (c.ok && c.fetched > 0) {
        console.log(`[gravity] 健康检查顺带读到 ${c.fetched} 条评论(新增 ${c.inserted} / 更新 ${c.updated})`);
      }
    } catch (err) {
      console.warn("[gravity] 健康检查顺带读评论失败(不影响指标回填):", err);
    }

    // §2.1.7:第一次只写 baseline,不比较(existingCount=0 时直接 return 等下次)
    if (existingCount === 0) return;

    // 对比 24h 前的初始 metric
    const initial = findInitialMetric(job.publishRecordId);
    if (!initial?.views || !result.value.views) return;
    const dropPct = Math.round((1 - result.value.views / initial.views) * 100);
    if (dropPct >= dropPctThreshold) {
      emitPublish({
        type: "health-degraded",
        accountId: account.id,
        dropPct,
        noteUrl,
      });
    }
  } catch {
    // 健康监测不抛,默默吞掉(避免反复跑错导致刷屏)
  } finally {
    if (context) await context.close().catch(() => {});
  }
}

// ---- helpers ----

async function resolveNoteUrl(publishRecordId: string): Promise<string | null> {
  return (await listPublishOverview()).find((o) => o.record.id === publishRecordId)?.record.url ?? null;
}

/**
 * ⚠️ 仅本地模式有效:直接读本机 SQLite 的 metric_entries。
 * 需要的是**最早**一条快照(算跌幅的基线),而 repo 门面目前只有
 * listPublishOverview().latestMetric(最新一条),没有「按 record 列全部 metric」的接口。
 * API 模式下这里返回 null → checkOne 直接 return,健康监测静默不生效
 * (不会误报,只是不报)。补上需要新增服务端端点,留作后续 PR。
 */
function findInitialMetric(
  publishRecordId: string,
): { views?: number; capturedAt: number } | null {
  const row = getDb()
    .select()
    .from(t.metricEntries)
    .where(eq(t.metricEntries.publishRecordId, publishRecordId))
    .orderBy(asc(t.metricEntries.capturedAt))
    .get();
  if (!row) return null;
  const data = row.data as { views?: number };
  return { views: data.views, capturedAt: row.capturedAt };
}

/**
 * §2.1.7 配套 helper:数某 publish_record 已有几条 metric_entry。
 * 仅本地模式有效(直接 getDb 读 SQLite);API 模式返回 0 → checkOne 永远走
 * 「写 baseline」分支,与不读 metric 的语义对齐。
 */
function countMetricEntries(publishRecordId: string): number {
  try {
    const rows = getDb()
      .select({ id: t.metricEntries.id })
      .from(t.metricEntries)
      .where(eq(t.metricEntries.publishRecordId, publishRecordId))
      .all();
    return rows.length;
  } catch {
    return 0;
  }
}