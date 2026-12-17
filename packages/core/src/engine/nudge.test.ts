import { describe, expect, it } from "vitest";
import {
  isNudgeComment,
  groupNudgeByRecord,
  NUDGE_PATTERNS,
} from "./nudge";

/**
 * 评审 §3 段:催更 pattern 识别测试。
 * 锁住「催更 = high_intent 子集 + 拒答场景排除」的语义,防未来 patterns
 * 改动破坏 dogfooding 真实评论的覆盖。
 */
describe("NUDGE_PATTERNS —— 覆盖面", () => {
  it("至少 15 条 pattern(覆盖四个在用渠道的常见催更)", () => {
    expect(NUDGE_PATTERNS.length).toBeGreaterThanOrEqual(15);
  });

  it("每条 pattern 都是 RegExp", () => {
    for (const p of NUDGE_PATTERNS) {
      expect(p).toBeInstanceOf(RegExp);
    }
  });
});

describe("isNudgeComment —— 催更识别", () => {
  it("空字符串 / falsy → false", () => {
    expect(isNudgeComment("")).toBe(false);
    expect(isNudgeComment("   ")).toBe(false); // 仅空白无字面 trigger
  });

  it("典型催更句 → true", () => {
    expect(isNudgeComment("催更催更!什么时候更新")).toBe(true);
    expect(isNudgeComment("什么时候更新啊博主")).toBe(true);
    expect(isNudgeComment("什么时候出下一集")).toBe(true);
    expect(isNudgeComment("求更新")).toBe(true);
    expect(isNudgeComment("求下一章")).toBe(true);
    expect(isNudgeComment("加更加更!")).toBe(true);
    expect(isNudgeComment("快更啊博主")).toBe(true);
  });

  it("B 站 / 知乎特色催更 → true", () => {
    expect(isNudgeComment("求第 12 期")).toBe(true);
    expect(isNudgeComment("等下一集")).toBe(true);
    expect(isNudgeComment("能不能细讲一下这个点")).toBe(true);
    expect(isNudgeComment("求细化")).toBe(true);
  });

  it("普通互动 / 夸赞 → false(不是催更)", () => {
    expect(isNudgeComment("好文!学习了")).toBe(false);
    expect(isNudgeComment("支持博主")).toBe(false);
    expect(isNudgeComment("👍👍👍")).toBe(false);
  });

  it("拒答场景优先级最高 → false(即使字面有「催」字)", () => {
    // 谩骂 + 催更字面 → 拒答
    expect(isNudgeComment("催更你妈")).toBe(false);
    expect(isNudgeComment("滚去更新")).toBe(false);
    // 涉政 + 催更 → 拒答
    expect(isNudgeComment("习近平快更新")).toBe(false);
    // 涉黄 → 拒答
    expect(isNudgeComment("约炮后快更新")).toBe(false);
  });

  it("高意向非催更(购买 / 求链接)→ false(走单条路径,不进批量)", () => {
    expect(isNudgeComment("求链接")).toBe(false);
    expect(isNudgeComment("多少钱")).toBe(false);
    expect(isNudgeComment("求带")).toBe(false);
  });
});

describe("groupNudgeByRecord —— 按 recordId 聚合", () => {
  it("空数组 → 空分组", () => {
    expect(groupNudgeByRecord([])).toEqual([]);
  });

  it("全部非催更 → 空分组(单条也不返)", () => {
    const result = groupNudgeByRecord([
      { id: "c1", recordId: "r-1", content: "好文!", authorName: "A" },
      { id: "c2", recordId: "r-2", content: "支持", authorName: "B" },
    ]);
    expect(result).toEqual([]);
  });

  it("单条催更 → 空分组(批量要求 ≥2 才返)", () => {
    const result = groupNudgeByRecord([
      { id: "c1", recordId: "r-1", content: "催更", authorName: "A" },
    ]);
    expect(result).toEqual([]);
  });

  it("同 record 2 条催更 → 1 组,带 2 条 comment", () => {
    const result = groupNudgeByRecord([
      { id: "c1", recordId: "r-1", content: "催更", authorName: "A" },
      { id: "c2", recordId: "r-1", content: "快更", authorName: "B" },
      { id: "c3", recordId: "r-2", content: "好文", authorName: "C" }, // 非催更
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]?.recordId).toBe("r-1");
    expect(result[0]?.comments.map((c) => c.id)).toEqual(["c1", "c2"]);
  });

  it("多 record 多催更 → 多组", () => {
    const result = groupNudgeByRecord([
      { id: "c1", recordId: "r-1", content: "催更", authorName: "A" },
      { id: "c2", recordId: "r-1", content: "快更", authorName: "B" },
      { id: "c3", recordId: "r-2", content: "求下一章", authorName: "C" },
      { id: "c4", recordId: "r-2", content: "啥时候更", authorName: "D" },
      { id: "c5", recordId: "r-3", content: "催更", authorName: "E" }, // 单条 → 不返组
    ]);
    expect(result).toHaveLength(2);
    expect(result.map((g) => g.recordId).sort()).toEqual(["r-1", "r-2"]);
    expect(result.find((g) => g.recordId === "r-1")?.comments).toHaveLength(2);
    expect(result.find((g) => g.recordId === "r-2")?.comments).toHaveLength(2);
  });

  it("拒答场景不进入催更分组(优先级最高)", () => {
    const result = groupNudgeByRecord([
      { id: "c1", recordId: "r-1", content: "催更", authorName: "A" },
      { id: "c2", recordId: "r-1", content: "滚去更新", authorName: "B" }, // 拒答
    ]);
    expect(result).toEqual([]); // 单条催更被拒答挤掉,空分组
  });
});
