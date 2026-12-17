import { describe, expect, it } from "vitest";
import {
  HOT_SIGNAL_MAX_RESULT_BYTES,
  HOT_SIGNAL_VERSION,
  hotSignalToCreativeSnapshot,
  validateHotSignalResult,
  validateHotSignalTask,
  type HotSignalResult,
} from "./hot-signal";

const now = 1792640000000;
const task = { protocolVersion: HOT_SIGNAL_VERSION, requestId: "hot_test", platform: "xiaohongshu" } as const;
function result(): HotSignalResult {
  return {
    protocolVersion: HOT_SIGNAL_VERSION,
    requestId: "hot_test",
    platform: "xiaohongshu",
    sourcePage: "https://creator.xiaohongshu.com/new/inspiration",
    sourceName: "小红书创作中心 · 笔记灵感",
    adapterVersion: "xhs-creator-hot-1",
    capturedAt: now,
    loginState: "logged-in",
    items: [{
      id: "topic-1",
      title: "大学生创业计划书",
      url: "https://www.xiaohongshu.com/search_result?keyword=创业计划书",
      rank: 2,
      heatText: "12.3万",
      heatValue: 123000,
      relatedWorks: [{
        url: "https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12",
        title: "一篇相关笔记",
        author: "作者",
        authorFollowers: 1200,
        likes: 88,
        comments: 6,
        collects: 20,
        publishedAt: "2026-11-08",
      }],
    }],
  };
}

describe("热点读取协议", () => {
  it("合法任务与结果通过校验，并转换成现有选题快照", () => {
    expect(validateHotSignalTask(task)).toEqual(task);
    const parsed = validateHotSignalResult(result(), task);
    expect(parsed.items[0]).toMatchObject({ id: "topic-1", rank: 2, heatValue: 123000 });
    const snapshot = hotSignalToCreativeSnapshot(parsed, now);
    expect(snapshot).toMatchObject({
      source: "xiaohongshu-topics",
      sourceKind: "creator",
      loginState: "logged-in",
      adapterVersion: "xhs-creator-hot-1",
      sourceUrl: result().sourcePage,
    });
    expect(snapshot.items[0]).toMatchObject({
      rank: 2,
      rankKind: "official",
      metrics: { heat: 123000 },
      relatedWorks: [{ likes: 88, authorFollowers: 1200 }],
    });
  });

  it("搜索任务带关键词；搜索作品保留封面与形态，只接受 https 封面", () => {
    const searchTask = { ...task, query: "软件上线 检查清单" };
    expect(validateHotSignalTask(searchTask)).toMatchObject({ query: "软件上线 检查清单" });
    expect(() => validateHotSignalTask({ ...task, query: "   " })).toThrow("搜索词");
    const raw = result();
    raw.items[0] = { ...raw.items[0], kind: "note", coverUrl: "https://img.example.com/a.jpg" };
    const parsed = validateHotSignalResult(raw, task);
    const snapshot = hotSignalToCreativeSnapshot(parsed, now);
    expect(snapshot.items[0]).toMatchObject({ kind: "note", coverUrl: "https://img.example.com/a.jpg" });
    expect(() => validateHotSignalResult({ ...result(), items: [{ ...result().items[0], coverUrl: "http://img.example.com/a.jpg" }] }, task)).toThrow("封面");
  });

  it("页面没有官方排名时只记列表顺序，不伪造排名", () => {
    const raw = result();
    raw.items[0] = { ...raw.items[0], rank: undefined, heatValue: undefined };
    const snapshot = hotSignalToCreativeSnapshot(validateHotSignalResult(raw, task), now);
    expect(snapshot.items[0].rank).toBe(1);
    expect(snapshot.items[0].rankKind).toBe("list-order");
    expect(snapshot.items[0].metrics).toEqual({});
  });

  it("拒绝协议版本、任务标识、平台和来源域名不合法的输入", () => {
    expect(() => validateHotSignalTask({ ...task, protocolVersion: "v0" })).toThrow("协议");
    expect(() => validateHotSignalTask({ ...task, requestId: "bad id!" })).toThrow("标识");
    expect(() => validateHotSignalTask({ ...task, platform: "bilibili" })).toThrow("平台");
    expect(() => validateHotSignalResult({ ...result(), sourcePage: "https://evil.test/hot" }, task)).toThrow("来源页面");
    expect(() => validateHotSignalResult({ ...result(), items: [{ ...result().items[0], url: "https://evil.test/topic" }] }, task)).toThrow("链接");
  });

  it("接受并转换话题级竞争数据，拒绝非法或空的竞争字段", () => {
    const raw = result();
    raw.items[0].competition = { participants: 361000, views: 1660000000 };
    const snapshot = hotSignalToCreativeSnapshot(validateHotSignalResult(raw, task), now);
    expect(snapshot.items[0].competition).toEqual({ participants: 361000, views: 1660000000 });
    raw.items[0].competition = { participants: -1 };
    expect(() => validateHotSignalResult(raw, task)).toThrow("竞争数据");
    raw.items[0].competition = { fake: 1 } as never;
    expect(() => validateHotSignalResult(raw, task)).toThrow("字段");
    raw.items[0].competition = {};
    expect(() => validateHotSignalResult(raw, task)).toThrow("为空");
  });

  it("热点结果必须装进本机通信帧（Windows/macOS 共用 128KB 上限）", () => {
    expect(HOT_SIGNAL_MAX_RESULT_BYTES).toBeLessThan(128 * 1024);
    const raw = result();
    raw.items = Array.from({ length: 30 }, (_, i) => ({
      id: `topic-${i}`,
      title: `话题${i}`,
      url: `https://www.xiaohongshu.com/search_result?keyword=${i}`,
      relatedWorks: Array.from({ length: 20 }, (_, j) => ({
        url: `https://www.xiaohongshu.com/explore/${i}-${j}`,
        title: "相关作品".repeat(50),
      })),
    }));
    expect(() => validateHotSignalResult(raw, task)).toThrow("通信帧上限");
  });

  it("拒绝伪造字段、重复条目和越界相关作品", () => {
    expect(() => validateHotSignalResult({ ...result(), cookie: "stolen" }, task)).toThrow("字段");
    const duplicate = result();
    duplicate.items = [duplicate.items[0], { ...duplicate.items[0] }];
    expect(() => validateHotSignalResult(duplicate, task)).toThrow("重复");
    const badWork = result();
    badWork.items[0].relatedWorks = [{ url: "https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12", likes: -1 }];
    expect(() => validateHotSignalResult(badWork, task)).toThrow("likes");
  });

  it("结果必须与任务匹配；公开榜快照明确标记为非登录态", () => {
    expect(() => validateHotSignalResult(result(), { ...task, requestId: "other" })).toThrow("不匹配");
    const parsed = validateHotSignalResult(result(), task);
    expect(parsed.loginState).toBe("logged-in");
    expect(hotSignalToCreativeSnapshot(parsed, now).sourceKind).toBe("creator");
  });
});
