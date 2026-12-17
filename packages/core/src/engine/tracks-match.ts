import { TRACK_MATCHING_FRAMEWORK } from "../prompts/frameworks";
import type { LLMProvider } from "../providers/types";
import type { PersonalProfile, TrackRecommendation } from "../types";
import { TRACKS } from "../tracks";
import { MOCK_TRACK_MATCH } from "./mocks";
import { completeStructured, stripMeta } from "./structured";

export interface TrackMatchResult {
  summary: string;
  recommendations: TrackRecommendation[];
}

/** B 线 · 赛道推荐(pro 档) */
export async function recommendTracks(
  provider: LLMProvider,
  profile: PersonalProfile,
  signal?: AbortSignal,
): Promise<TrackMatchResult> {
  const trackLibrary = TRACKS.map(
    (t) =>
      `- id=${t.id}「${t.name}」受众:${t.audience};形态:${t.contentForms};竞争:${t.competition};变现:${t.monetization};冷启动难度:${t.coldStartDifficulty}/5${t.notes ? ";备注:" + t.notes : ""}`,
  ).join("\n");

  const system = `你是熟悉中国大陆内容平台生态的账号定位顾问。

${TRACK_MATCHING_FRAMEWORK}

内置赛道库(优先从中选择,trackId 填库中 id;确有更合适的库外赛道可自拟,trackId 留空):
${trackLibrary}

输出 JSON 结构:
{"summary":"整体判断,100 字内","recommendations":[{"trackId":"库内 id 或空字符串","trackName":"赛道名","reason":"推荐理由(含切入的细分角度)","fitScore":0到100的整数,"risks":"风险提示"}]}
推荐 2~3 个,按匹配度降序。每个推荐理由控制在 80 字以内，必须包含具体切入角度；风险提示控制在 40 字以内。不要扩展账号定位、内容计划或重复个人档案。`;

  const user = `个人档案:\n${JSON.stringify(stripMeta(profile), null, 2)}`;

  const raw = await completeStructured<TrackMatchResult>({
    provider,
    tier: "pro",
    system,
    user,
    mockFallback: MOCK_TRACK_MATCH,
    signal,
    maxTokens: 4096,
    validate: (value) => Boolean(value && typeof value.summary === "string" && value.summary.trim() &&
      Array.isArray(value.recommendations) && value.recommendations.length >= 2 && value.recommendations.length <= 3 &&
      value.recommendations.every(r => r && typeof r.trackName === "string" && r.trackName.trim() &&
        typeof r.reason === "string" && r.reason.trim() && typeof r.fitScore === "number" && Number.isFinite(r.fitScore))),
    onAttempt: event => console.info("[gravity:timing]", JSON.stringify({ stage: "recommend_tracks.model", tier: "pro", ...event })),
  });

  const recommendations = (Array.isArray(raw?.recommendations) ? raw.recommendations : [])
    .filter((r) => r && typeof r.trackName === "string" && r.trackName.trim())
    .slice(0, 3)
    .map((r) => ({
      trackId: r.trackId || undefined,
      trackName: r.trackName.trim().slice(0, 40),
      reason: String(r.reason ?? ""),
      fitScore: Math.max(0, Math.min(100, Math.round(Number(r.fitScore) || 0))),
      risks: r.risks ? String(r.risks) : undefined,
    }))
    .filter((r) => r.trackName);

  if (recommendations.length < 2) throw new Error("赛道推荐未返回有效赛道，请重试生成赛道推荐");
  return { summary: String(raw.summary ?? ""), recommendations };
}
