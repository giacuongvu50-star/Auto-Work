import { describe, expect, it } from "vitest";
import { analyzeTopicSuggestions } from "./topic-analysis";
import type { CreativeHotSnapshot } from "../../providers/creativeHotlists";
import type { TopicDirection, TopicSuggestion } from "./topic-discovery";

const now = 1792640000000;
const direction: TopicDirection = { summary: "围绕创业计划书找机会", platform: "xiaohongshu", audience: "大学生", resources: "已有截图", keywords: ["创业计划书", "路演"] };
const suggestion: TopicSuggestion = { id: "one", title: "创业计划书怎么整理", angle: "展示真实整理步骤", reason: "与方向和素材相关", materialIds: ["m1"], sourceIds: ["a"] };
function snapshot(overrides: Partial<CreativeHotSnapshot> = {}): CreativeHotSnapshot {
  return {
    id: "s1", source: "xiaohongshu-topics", platform: "xiaohongshu", sourceName: "小红书创作中心", sourceUrl: "https://creator.xiaohongshu.com/new/inspiration",
    fetchedAt: now - 60_000, upstreamAt: now - 60_000, expiresAt: now + 3_600_000, window: "登录态创作中心", query: "",
    sourceKind: "creator", loginState: "logged-in", adapterVersion: "xhs-creator-hot-1",
    items: [{
      id: "a", title: "创业计划书热点", url: "https://www.xiaohongshu.com/search_result?keyword=创业计划书", rank: 2, rankKind: "official", kind: "topic", heatText: "10万", metrics: {},
      relatedWorks: [
        { url: "https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12", likes: 800 },
        { url: "https://www.xiaohongshu.com/explore/bcdef1234567890abcdef1234", likes: 600 },
        { url: "https://www.xiaohongshu.com/explore/cdef1234567890abcdef12345", likes: 1000 },
      ],
    }],
    ...overrides,
  };
}

describe("选题机会分析", () => {
  it("从真实快照与相关作品生成五个维度，不伪造竞争度", () => {
    const [result] = analyzeTopicSuggestions({ suggestions: [suggestion], direction, snapshot: snapshot(), materials: [{ id: "m1", title: "自己的图", type: "image" }], now });
    expect(result.sourceKind).toBe("creator");
    expect(result.dimensions?.map(d => d.key)).toEqual(["relevance", "timeliness", "competition", "production", "risk"]);
    expect(result.dimensions?.find(d => d.key === "relevance")?.tone).toBe("positive");
    expect(result.dimensions?.find(d => d.key === "timeliness")?.detail).toContain("首次记录");
    expect(result.dimensions?.find(d => d.key === "competition")?.detail).toContain("3 条相关作品");
    expect(result.dimensions?.find(d => d.key === "production")?.tone).toBe("positive");
    expect(result.dimensions?.find(d => d.key === "risk")?.detail).toContain("完整合规检查");
  });

  it("有历史快照时给出排名变化，没有历史时写首次记录", () => {
    const history = [snapshot({ items: [{ ...snapshot().items[0], rank: 5 }] })];
    const [result] = analyzeTopicSuggestions({ suggestions: [suggestion], direction, snapshot: snapshot(), history, materials: [], now });
    expect(result.dimensions?.find(d => d.key === "timeliness")?.detail).toContain("上升 3 位");
  });

  it("没有热点依据时明确标为普通选题；相关作品不足时写样本不足", () => {
    const [plain] = analyzeTopicSuggestions({ suggestions: [{ ...suggestion, sourceIds: [] }], direction, materials: [], now });
    expect(plain.sourceKind).toBe("none");
    expect(plain.dimensions?.find(d => d.key === "timeliness")?.tone).toBe("unknown");
    const [thin] = analyzeTopicSuggestions({ suggestions: [suggestion], direction, snapshot: snapshot({ items: [{ ...snapshot().items[0], relatedWorks: [{ url: "https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12", likes: 1 }] }] }), materials: [], now });
    expect(thin.dimensions?.find(d => d.key === "competition")?.detail).toContain("样本不足");
  });

  it("命中硬性违规词时风险维度升级，但不替代完整的发布前审核", () => {
    const [result] = analyzeTopicSuggestions({ suggestions: [{ ...suggestion, title: "100%有效的方法", angle: "保证通过" }], direction, snapshot: snapshot(), materials: [], now });
    const risk = result.dimensions?.find(d => d.key === "risk");
    expect(risk?.tone).toBe("warning");
    expect(risk?.detail).toContain("合规问题");
  });

  it("相关作品不足时用话题自带的视频量/播放量判断竞争", () => {
    const douyin = snapshot({
      source: "douyin-topics", platform: "douyin", sourceUrl: "https://douhot.douyin.com/square/hotspot",
      items: [{
        id: "a", title: "立冬", url: "https://www.douyin.com/search/立冬", rank: 1, rankKind: "list-order", kind: "topic", metrics: {},
        competition: { views: 18_020_000_000, videos: 5_810_000, avgViews: 3101 },
      }],
    });
    const [result] = analyzeTopicSuggestions({ suggestions: [suggestion], direction: { ...direction, platform: "douyin" }, snapshot: douyin, materials: [], now });
    const competition = result.dimensions?.find(d => d.key === "competition");
    expect(competition?.tone).toBe("warning");
    expect(competition?.detail).toContain("581万");
    expect(competition?.detail).toContain("稿均播放");
    expect(competition?.detail).toContain("启发式");
  });

  it("小红书参与人数也能作为竞争依据", () => {
    const xhs = snapshot({
      items: [{
        ...snapshot().items[0], relatedWorks: undefined,
        competition: { participants: 36_100, views: 1_660_000_000 },
      }],
    });
    const [result] = analyzeTopicSuggestions({ suggestions: [suggestion], direction, snapshot: xhs, materials: [], now });
    const competition = result.dimensions?.find(d => d.key === "competition");
    expect(competition?.tone).toBe("neutral");
    expect(competition?.detail).toContain("3.6万人参与");
    expect(competition?.detail).toContain("播放/浏览");
  });

  it("按维度确定性排序，高风险降级，同分保持模型原始顺序", () => {
    const materials = [{ id: "m1", title: "自己的图", type: "image" }];
    const matched: TopicSuggestion = { ...suggestion, id: "matched" };
    const risky: TopicSuggestion = { ...suggestion, id: "risky", title: "100%有效的方法", angle: "保证通过" };
    const plain: TopicSuggestion = { ...suggestion, id: "plain", sourceIds: [] };
    const order = analyzeTopicSuggestions({ suggestions: [risky, plain, matched], direction, snapshot: snapshot(), materials, now }).map(item => item.id);
    expect(order).toEqual(["matched", "risky", "plain"]);
    const tied = analyzeTopicSuggestions({ suggestions: [{ ...plain, id: "b" }, { ...plain, id: "a" }], direction, materials: [], now }).map(item => item.id);
    expect(tied).toEqual(["b", "a"]);
  });
});
