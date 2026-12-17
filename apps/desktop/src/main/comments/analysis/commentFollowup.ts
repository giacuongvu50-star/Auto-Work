// 引力场 Gravity · 评论跟进调度器(评审 §3 段 PR-C + 批量催更增强)
//
// 启动后按 intervalMin(默认 15min)扫描 note_comments 里「高意向 + 未回复 +
// 超过 staleDays 天」的行,可选地调 LLM draftReply 生成草稿,落 comment_followups 表。
//
// **批量催更路径**(评审 §3 段后续增强):扫到的高意向评论若符合「催更」pattern,
// 按 recordId 聚合,每组 ≥2 条催更时 1 次 LLM 调用合成 1 条聚合回复,落到
// 每条 comment 的 followup 行(共用 draft text)。节省 N-1 次 deepseek 调用。
//
// 模式镜像 healthCheck.ts(无 browser context,比 publisher 干净),但 tick 主体走
// publisher 的 settings 读取模式(settings 改了下次 tick 立即生效,无需重启)。
//
// 边界条件:
// - API 模式整条短路:与 healthCheck.ts 同样的理由(本地表恒空,跑也只是空跑)
// - enabled="0" 直接 return:不扫、不发 event、不调 LLM
// - llmConsent="0" 时仍扫 + 发 scan-complete(banner 立刻看到计数),但不调 LLM、不写表
// - llmConsent="1" 时:
//   - 催更 ≥2 条组:1 次 draftBatchReply + N 次 addCommentFollowup
//   - 单条催更 + 非催更:逐条 draftReply(同原 PR-C 路径)
//   - unique index uq_followups_comment_day 兜底同日去重
// - 单次 LLM 调用 60s timeout:批量路径输入更长,留更多 buffer
// - 错误处理:console.warn 后 continue,不让单条失败打断整个 tick

import {
  addCommentFollowup,
  listHighIntentUnreplied,
  listPublishRecordChannels,
} from "../../repo";
import { apiMode } from "../../apiClient";
import { getSetting } from "../../storage";
import {
  COMMENT_FOLLOWUP_DEFAULTS,
  COMMENT_FOLLOWUP_KEYS,
} from "./commentFollowupSettings";
import {
  type FollowupItem,
  emitCommentFollowup,
} from "./comment-events";
import {
  draftReply,
  draftBatchReply,
  groupNudgeByRecord,
} from "@gravity/core";
import type { Channel, Comment, LLMProvider } from "@gravity/core";
import { currentProvider, hasRealProvider } from "../../llmProvider";

// ---- module state ----

let timer: ReturnType<typeof setInterval> | null = null;
let tickRunning = false;

// ---- config / helpers ----

interface CommentFollowupConfig {
  enabled: boolean;
  intervalMin: number;
  staleDays: number;
  llmConsent: boolean;
}

function readConfig(): CommentFollowupConfig {
  const K = COMMENT_FOLLOWUP_KEYS;
  const D = COMMENT_FOLLOWUP_DEFAULTS;
  return {
    enabled: getSetting(K.enabled) === "1",
    intervalMin: clamp(Number(getSetting(K.intervalMin) ?? D.intervalMin), 1, 1440),
    staleDays: clamp(Number(getSetting(K.staleDays) ?? D.staleDays), 1, 90),
    llmConsent: getSetting(K.llmConsent) === "1",
  };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

/** local 时区的「今日 0 点」(epoch ms),用于 unique index 去重 —— 与 publisher.todayStart 同性质 */
function todayLocalMidnight(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 把高意向未回复评论按 recordId 聚合,每个 record 取前 5 个 commentId + 最早的 publishedAt */
function aggregateByRecord(comments: Comment[]): FollowupItem[] {
  const byRecord = new Map<string, Comment[]>();
  for (const c of comments) {
    const list = byRecord.get(c.recordId);
    if (list) list.push(c);
    else byRecord.set(c.recordId, [c]);
  }
  const items: FollowupItem[] = [];
  for (const [recordId, list] of byRecord) {
    list.sort((a, b) => a.publishedAt - b.publishedAt);
    items.push({
      recordId,
      count: list.length,
      sampleCommentIds: list.slice(0, 5).map((c) => c.id),
      oldestAt: list[0].publishedAt,
    });
  }
  // count desc 让 banner 默认优先展示高密度 record
  items.sort((a, b) => b.count - a.count);
  return items;
}

function makeProvider(): LLMProvider | null {
  // 评审 §3 段 PR-C review(2026-08-27):**没有可用的真实 provider 时不再静默回退 mock**。
  // 原行为:无 key + llmConsent=1 → mock provider 草稿("(Mock 示例)感谢你的关注...")会
  // 真实落 comment_followups 表,渲染层展示为 AI 草稿 → 用户困惑"为什么我配了 llmConsent
  // 却看到 mock 文案"。修法:返 null,scheduler 检测后跳过 LLM 全部 + console.warn。
  //
  // 「有没有真实 provider」交给 llmProvider 判断:自有 Key **或平台代理**都算 ——
  // 2026-09-18 之前这里只认自有 Key,登录了服务端但没配 Key 的用户会被误判成没有 provider。
  if (!hasRealProvider()) return null;
  return currentProvider();
}

// ---- public API ----

export function startCommentFollowup(): void {
  // 幂等守卫:重复调用安全
  if (timer) return;
  const cfg = readConfig();
  if (!cfg.enabled) {
    console.info("[gravity] comment-followup: enabled=0, scheduler 不启动");
    return;
  }
  const ms = cfg.intervalMin * 60_000;
  console.info(
    `[gravity] comment-followup: 启动(每 ${cfg.intervalMin}min, staleDays=${cfg.staleDays}, llmConsent=${cfg.llmConsent})`,
  );
  // 立即跑一次 —— 用户开 enabled 后立刻能看到 banner。
  // 必须和 setInterval 那条走同一套 tickRunning 守卫(评审 #186 🟡1):
  // intervalMin 被设得很小时,立即 tick 还没跑完 interval 就触发了,两个 tick
  // 并发读同一批「高意向未回复」,会对同一条评论重复调 LLM 起草。
  void runTickGuarded();
  timer = setInterval(runTickGuarded, ms);
}

/** tick 的唯一入口:防重叠 + 兜住异常。两个调用点(立即跑 / 定时)都走这里 */
function runTickGuarded(): void {
  if (tickRunning) return;
  tickRunning = true;
  // catch 不能少(评审 #186 🟡3):tick 里有 DB 查询和 LLM 调用,
  // 任一抛出都会变成 unhandled rejection —— Electron 主进程里这会直接打日志噪声,
  // 严重时触发 unhandledRejection 退出。调度器的失败不该拖垮进程,记一条日志、
  // 等下一个 tick 就好。
  tick()
    .catch((err) => {
      console.error("[gravity] comment-followup tick 失败:", err);
    })
    .finally(() => {
      tickRunning = false;
    });
}

export function stopCommentFollowup(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

/** 测试钩子 —— 重置模块状态(主要用于单测) */
export function _resetForTests(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  tickRunning = false;
}

// ---- main loop ----

async function tick(): Promise<void> {
  // API 模式整条短路(同 healthCheck.ts:90):本地表恒空,scheduler 跑了也是空跑。
  // 真正的 API 模式支持需要服务端补「按 recordId 列 note_comments」端点,留作后续 PR。
  if (apiMode()) return;

  const cfg = readConfig();
  if (!cfg.enabled) return;

  const cutoff = Date.now() - cfg.staleDays * 86_400_000;
  const comments = await listHighIntentUnreplied(cutoff);
  const items = aggregateByRecord(comments);

  // 总是发 scan-complete:让 banner 立刻看到「高意向未回复」计数,无论 LLM 是否开启
  emitCommentFollowup({ type: "scan-complete", items, totalPending: comments.length });

  if (!cfg.llmConsent) {
    console.info(
      `[gravity] comment-followup: llmConsent=0, scanned ${comments.length} comments, banner only`,
    );
    return;
  }

  if (comments.length === 0) return;

  // 按 recordId 一次性解析 channel + profileId(避免 N+1 查询)
  const channels = await listPublishRecordChannels(comments.map((c) => c.recordId));
  const provider = makeProvider();
  if (!provider) {
    // 没 deepseek key + llmConsent=1:跳过本 tick 全部 LLM 调用,但仍然 emit scan-complete
    // 让 banner 看到计数。Settings 配 key 后下一 tick 自动生效。
    console.warn(
      `[gravity] comment-followup: llmConsent=1 但未配置 deepseek key,scanned=${comments.length} 条,跳过本轮 LLM,先去 Settings 配 key`,
    );
    return;
  }
  let drafted = 0;
  let skipped = 0;
  let nudgeBatched = 0; // 批量催更节省的 LLM 调用次数

  // ---- 批量催更路径 ----
  // 把催更评论按 recordId 聚合,每组 ≥2 条时走 draftBatchReply(1 次 LLM 调用)
  const nudgeGroups = groupNudgeByRecord(comments);
  // 已经被批量路径覆盖的 comment id 集合,逐条路径跳过这些
  const batchedIds = new Set<string>();
  for (const group of nudgeGroups) {
    const meta = channels.get(group.recordId);
    if (!meta) {
      // 整组 publish_record 缺失 → 跳过全组
      for (const c of group.comments) {
        skipped++;
        batchedIds.add(c.id);
        console.warn(
          `[gravity] comment-followup: 跳过催更 ${c.id},publish_record ${group.recordId} 不存在`,
        );
      }
      continue;
    }
    try {
      const reply = await Promise.race([
        draftBatchReply(provider!, {
          channel: meta.channel as Channel,
          comments: group.comments.map((c: { id: string; content: string; authorName: string }) => ({
            id: c.id,
            content: c.content,
            authorName: c.authorName,
            authorFollowers: undefined,
          })),
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("draftBatchReply timeout after 60s")), 60_000),
        ),
      ]);
      const todayMid = todayLocalMidnight();
      // 共用同一 draft text 给每条 comment 落 followup 行
      // (unique index 是 comment_id + drafted_at_date,各 comment 独立行 OK)
      for (const c of group.comments) {
        batchedIds.add(c.id);
        try {
          const result = await addCommentFollowup({
            profileId: meta.profileId,
            recordId: group.recordId,
            commentId: c.id,
            channel: meta.channel,
            draft: reply.draft,
            disclaimer: reply.disclaimer,
            draftedAt: Date.now(),
            draftedAtDate: todayMid,
          });
          if (result.inserted) {
            drafted++;
            emitCommentFollowup({
              type: "draft-ready",
              followupId: result.id,
              commentId: c.id,
              recordId: group.recordId,
              draft: reply.draft,
              disclaimer: reply.disclaimer,
            });
          } else {
            skipped++;
          }
        } catch (err) {
          // 单条 followup 落库失败不打断组 —— 同组其他评论继续
          console.warn(
            `[gravity] comment-followup: 批量组 ${group.recordId} 内 ${c.id} followup 写入失败:`,
            err,
          );
          skipped++;
        }
      }
      // 节省 N-1 次 LLM 调用(N 是组大小)
      nudgeBatched += group.comments.length - 1;
    } catch (err) {
      // 整个 batch LLM 失败 → 全组降级:跳过组(不降级到逐条,因为 prompt 失败说明 provider 不稳)
      console.warn(
        `[gravity] comment-followup: 批量催更组 ${group.recordId}(${group.comments.length} 条)失败:`,
        err,
      );
      for (const c of group.comments) {
        skipped++;
        batchedIds.add(c.id);
      }
    }
  }

  // ---- 串行调 LLM:一个 tick 内不并发 deepseek 调用,与 publisher 重试节奏一致 ----
  // 跳过已经被批量路径覆盖的 comment(batchedIds)
  for (const c of comments) {
    if (batchedIds.has(c.id)) continue;
    const meta = channels.get(c.recordId);
    if (!meta) {
      skipped++;
      console.warn(`[gravity] comment-followup: 跳过 ${c.id},publish_record ${c.recordId} 不存在`);
      continue;
    }
    try {
      const reply = await Promise.race([
        draftReply(provider!, {
          channel: meta.channel as Channel,
          comment: {
            id: c.id,
            content: c.content,
            authorName: c.authorName,
            authorFollowers: c.authorFollowers,
          },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("draftReply timeout after 30s")), 30_000),
        ),
      ]);
      const result = await addCommentFollowup({
        profileId: meta.profileId,
        recordId: c.recordId,
        commentId: c.id,
        channel: meta.channel,
        draft: reply.draft,
        disclaimer: reply.disclaimer,
        draftedAt: Date.now(),
        draftedAtDate: todayLocalMidnight(),
      });
      if (result.inserted) {
        drafted++;
        emitCommentFollowup({
          type: "draft-ready",
          followupId: result.id,
          commentId: c.id,
          recordId: c.recordId,
          draft: reply.draft,
          disclaimer: reply.disclaimer,
        });
      } else {
        // unique index 命中同日去重 —— 让调度器静默跳过,不重发 draft-ready
        skipped++;
      }
    } catch (err) {
      console.warn(`[gravity] comment-followup draft failed for ${c.id}:`, err);
      skipped++;
    }
  }

  console.info(
    `[gravity] comment-followup: scanned=${comments.length}, drafted=${drafted}, skipped=${skipped}, nudgeBatchSavedLLM=${nudgeBatched}`,
  );
}