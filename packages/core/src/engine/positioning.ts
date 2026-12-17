import { PERSONAL_POSITIONING_FRAMEWORK } from "../prompts/frameworks";
import type { LLMProvider } from "../providers/types";
import type { CadenceItem, Channel, Goal30d, PersonalProfile } from "../types";
import { channelListForPrompt, sanitizeCadence, sanitizeChannels } from "../types";
import { findTrack } from "../tracks";
import { MOCK_POSITIONING } from "./mocks";
import { completeStructured, stripMeta } from "./structured";

export interface PositioningDraft {
  persona: string;
  differentiation: string;
  benchmarks: string[];
  contentPillars: string[];
  channelPriority: Channel[];
  goals30d: Goal30d[];
  cadence: CadenceItem[];
}

/** B 线 · 账号定位方案(pro 档) */
export async function draftPositioning(
  provider: LLMProvider,
  profile: PersonalProfile,
  trackName: string,
  trackId?: string,
  signal?: AbortSignal,
  conversation?: string,
): Promise<PositioningDraft> {
  const track = trackId ? findTrack(trackId) : undefined;
  const trackInfo = track
    ? `赛道信息:「${track.name}」受众:${track.audience};常见形态:${track.contentForms};竞争:${track.competition};变现:${track.monetization}${track.notes ? ";备注:" + track.notes : ""}`
    : `赛道:「${trackName}」(库外赛道,按通用方法处理)`;

  const system = `你是账号定位顾问,为刚选定赛道的新人产出可执行的定位方案。

${PERSONAL_POSITIONING_FRAMEWORK}

可用渠道仅限:${channelListForPrompt()}。

输出 JSON 结构:
{"persona":"人设一句话","differentiation":"差异点","benchmarks":["对标账号类型描述"],"contentPillars":["栏目名(占比)"],"channelPriority":["渠道英文 id,按优先级"],"goals30d":[{"metric":"指标","target":"目标值"}],"cadence":[{"channel":"渠道英文 id","perWeek":每周条数}]}
goals30d 必须符合冷启动现实(以发布量与内容质量为主,不承诺粉丝数);cadence 总量要匹配用户每周可投入时间。`;

  const user = `个人档案:\n${JSON.stringify(stripMeta(profile), null, 2)}\n\n${trackInfo}` +
    (conversation ? `\n\n工作台对话记录（以用户明确提出或认可的策略为准，保留具体方向、渠道和节奏；未确定的内容才根据档案补充，不要把助手的猜测当作用户确认）：\n${conversation}` : "");

  const raw = await completeStructured<PositioningDraft>({
    provider,
    tier: "pro",
    system,
    user,
    mockFallback: MOCK_POSITIONING,
    signal,
  });

  return {
    persona: String(raw.persona ?? "").slice(0, 200),
    differentiation: String(raw.differentiation ?? ""),
    benchmarks: Array.isArray(raw.benchmarks) ? raw.benchmarks.map(String).slice(0, 4) : [],
    contentPillars: Array.isArray(raw.contentPillars) ? raw.contentPillars.map(String).slice(0, 5) : [],
    channelPriority: sanitizeChannels(raw.channelPriority),
    goals30d: Array.isArray(raw.goals30d)
      ? raw.goals30d.map((g) => ({ metric: String(g.metric ?? ""), target: String(g.target ?? "") })).slice(0, 5)
      : [],
    cadence: sanitizeCadence(raw.cadence),
  };
}
