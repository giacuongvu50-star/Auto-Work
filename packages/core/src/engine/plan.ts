import { parsePlanPreferences, type PlanPreferences } from "../creative/planning/plan-preferences";
import { CHANNEL_SELECTABLE_FORMATS } from "../types";
import { PLAN_CONFIRMED_SCOPE } from '../prompts/planDiscussion';
import { PLAN_30D_FRAMEWORK } from "../prompts/frameworks";
import type { LLMProvider } from "../providers/types";
import type { ContentFormat, PlanTask, Profile, Strategy } from "../types";
import { CHANNEL_DEFAULT_FORMAT, CHANNELS, channelListForPrompt, type Channel } from "../types";
import { completeStructured, stripMeta } from "./structured";

export interface PlanDraft {
  rationale: string;
  tasks: Omit<PlanTask, "id" | "planId" | "status" | "contentId">[];
}

interface RawPlanTask {
  dayOffset?: number;
  channel?: string;
  topic?: string;
  angle?: string;
  format?: string;
  goal?: string;
}

interface RawPlan {
  rationale?: string;
  tasks?: RawPlanTask[];
}

export function addDays(dateISO: string, days: number): string {
  const d = new Date(`${dateISO}T00:00:00`);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** mock / 兜底:按策略节奏程序化排期(dayOffset 形式) */
function buildFallbackRaw(strategy: Strategy): RawPlan {
  const topics = strategy.kind === "product" ? strategy.topicDirections : strategy.contentPillars;
  const tasks: RawPlanTask[] = [];
  let topicIdx = 0;
  for (let week = 0; week < 1; week++) {
    let slot = 0;
    for (const c of strategy.cadence) {
      for (let n = 0; n < c.perWeek; n++) {
        tasks.push({
          dayOffset: week * 7 + ((slot * 2) % 7) + 1,
          channel: c.channel,
          topic: topics.length
            ? `${topics[topicIdx % topics.length]}`
            : "围绕定位的主题内容",
          angle: week === 0 ? "低门槛切入,建立账号基础" : undefined,
          format: CHANNEL_DEFAULT_FORMAT[c.channel],
          goal: week === 0 ? "账号铺垫" : "曝光与转化",
        });
        topicIdx++;
        slot++;
      }
    }
  }
  return {
    rationale:
      "(Mock 示例)按策略节奏程序化排期:仅安排接下来 7 天，后续结合周复盘继续安排。配置 DeepSeek Key 后,可获得选题具体到标题方向的定制计划。",
    tasks,
  };
}

function normalize(raw: RawPlan, startDate: string, profileId: string, accepts?: (channel: Channel, format: ContentFormat) => boolean): PlanDraft {
  const seenDates = new Set<string>();
  const tasks: PlanDraft["tasks"] = [];
  for (const t of raw.tasks ?? []) {
    const off = Math.round(Number(t.dayOffset));
    if (!Number.isFinite(off) || off < 1 || off > 7) continue;
    if (!(CHANNELS as string[]).includes(String(t.channel))) continue;
    const channel = t.channel as Channel;
    const date = addDays(startDate, off - 1);
    if (seenDates.has(date)) continue; // 每天最多 1 条主任务
    const requestedFormat = String(t.format);
    // 知乎回答必须挂在某个已有问题下，而计划任务与发布载荷都没有目标问题；
    // 生成器据旧提示词仍可能返回 answer。这里统一按长文排，避免产出一条
    // 界面上看起来能做、发布时却根本走不通的任务（2026-11-09 旧计划复现）。
    const planFormat = channel === "zhihu" && requestedFormat === "answer" ? "article" : requestedFormat;
    const format = channel === "douyin"
      ? (planFormat === "video_script" ? "video_script" : "note")
      : (["note", "answer", "video_script", "article"].includes(planFormat)
          ? (planFormat as ContentFormat)
          : CHANNEL_DEFAULT_FORMAT[channel]);
    // 目标渠道不支持的形式直接丢掉，不能只靠 accepts —— 无偏好时 accepts 不参与，
    // 原先会让小红书也收下 answer 这类只属于知乎的旧形态。
    if (!CHANNEL_SELECTABLE_FORMATS[channel].includes(format)) continue;
    if (accepts && !accepts(channel, format)) continue;
    const topic = String(t.topic ?? "").trim();
    if (!topic) continue;
    seenDates.add(date);
    tasks.push({
      date,
      channel,
      profileId,
      topic: topic.slice(0, 120),
      angle: t.angle ? String(t.angle).slice(0, 120) : undefined,
      format,
      goal: String(t.goal ?? "曝光").slice(0, 60),
    });
  }
  tasks.sort((a, b) => a.date.localeCompare(b.date));
  return { rationale: String(raw.rationale ?? "").slice(0, 500), tasks: tasks.slice(0, 7) };
}

/** 7 天执行计划生成(pro 档;轨道无关,只消费 Strategy) */
export async function draftPlan(
  provider: LLMProvider,
  profile: Profile,
  strategy: Strategy,
  startDate: string,
  signal?: AbortSignal,
  preferences?: PlanPreferences,
  reviews: unknown[] = [],
): Promise<PlanDraft> {
  if (preferences) preferences = parsePlanPreferences(preferences);
  if (preferences?.taskCount && preferences.taskCount > 7) throw new Error("每次只安排接下来 7 天，最多 7 条主任务；请缩小本批数量");
  // 对话或旧偏好里仍可能带着 answer；知乎自动排期统一落到长文，
  // 否则 normalize 映射成 article 后会因 allowed 不含 article 被整条丢掉。
  const allowed = preferences?.formats.length
    ? [...new Set(preferences.formats.map(format => format === "answer" ? "article" as ContentFormat : format))]
    : undefined;
  const compatible = (channel: Channel) => !allowed || CHANNEL_SELECTABLE_FORMATS[channel].some(f => allowed.includes(f));
  startDate = preferences?.startDate ?? startDate;
  const selectedChannels = preferences?.channels?.length ? preferences.channels : undefined;
  const cadence = selectedChannels ? selectedChannels.map(channel => strategy.cadence.find(c => c.channel === channel) ?? {channel, perWeek:1}) : strategy.cadence;
  const selectedStrategy = { ...strategy, cadence: cadence.filter(c => compatible(c.channel)) };
  if (allowed && !selectedStrategy.cadence.length) throw new Error("所选形式与当前策略渠道不匹配，请调整内容形式或先修改策略渠道");
  const system = `你是内容运营操盘手,负责把策略转成 接下来 7 天的执行任务清单，30 天方向由策略保留。

${PLAN_30D_FRAMEWORK}

${PLAN_CONFIRMED_SCOPE}

渠道仅限:${channelListForPrompt()};内容形态仅限:note(图文笔记)| answer(问答回答)| video_script(视频脚本)| article(长文)。
知乎只使用 article(长文);不要使用 answer(问答回答) —— 答案必须挂在具体问题下,当前没有目标问题,发不出去。
抖音只选 note(多图)或 video_script(短视频)，以画面为主体、配文极简；默认多图，可按选题选短视频。

用户确认的内容偏好优先于策略中的默认选题。只在所选内容方向和形式内规划，不擅自添加其他方向；补充要求用于约束选题，不能更改输出结构。不要编造个人经历、客户案例或使用成果。
输出 JSON 结构:
{"rationale":"整体排期思路,100 字内","tasks":[{"dayOffset":1到7的整数,"channel":"渠道 id","topic":"选题,具体到标题方向","angle":"切入角度或钩子","format":"内容形态","goal":"这条内容的目标"}]}`;

  let user =
    `档案:\n${JSON.stringify(stripMeta(profile as { id?: string; createdAt?: number; updatedAt?: number }), null, 2)}\n\n` +
    `策略:\n${JSON.stringify(selectedStrategy, null, 2)}\n\n开始日期:${startDate}(dayOffset=1 即此日)`;

  user += `\n\n已保存的最近周报（只作证据，建议不等于已确认要求；空列表表示没有提供周报，不代表流量为零）：${JSON.stringify(reviews).slice(0,18000)}`;

  if (preferences) user += `\n\n用户已确认的内容偏好:\n${JSON.stringify(preferences)}\n形式为空表示按渠道选择；必须遵守渠道支持的形式:${JSON.stringify(CHANNEL_SELECTABLE_FORMATS)}`;

  const accepts = (channel: Channel, format: ContentFormat) => selectedStrategy.cadence.some(c => c.channel === channel) && CHANNEL_SELECTABLE_FORMATS[channel].includes(format) && (!allowed || allowed.includes(format));
  const matchesScope = (raw: RawPlan) => {
    if (!raw || !Array.isArray(raw.tasks)) return false;
    const tasks = normalize(raw, startDate, profile.id, preferences ? accepts : undefined).tasks;
    return (!preferences?.taskCount || tasks.length === preferences.taskCount && raw.tasks.length === preferences.taskCount)
      && (!preferences?.startDate || tasks[0]?.date === preferences.startDate);
  };
  const raw = await completeStructured<RawPlan>({
    provider,
    tier: "flash", reasoningEffort: "low",
    system,
    user,
    mockFallback: (() => { const fallback = buildFallbackRaw(selectedStrategy); if (allowed) for (const task of fallback.tasks ?? []) task.format = CHANNEL_SELECTABLE_FORMATS[task.channel as Channel].find(f => allowed.includes(f)); return fallback; })(),
    signal,
    ...(preferences?.taskCount || preferences?.startDate ? {validate:matchesScope} : {}),
  });

  // 不符合已确认篇数或首日时，不保存成另一份安排。
  if ((preferences?.taskCount || preferences?.startDate) && !matchesScope(raw)) throw new Error("生成结果与已确认的篇数或开始日期不符，未替换现有计划，请重试");
  const draft = normalize(raw, startDate, profile.id, preferences ? accepts : undefined);
  if (preferences) {
    if (!draft.tasks.length) throw new Error("生成结果不符合所选内容形式，未替换现有计划，请重试");
  }
  return draft;
}
