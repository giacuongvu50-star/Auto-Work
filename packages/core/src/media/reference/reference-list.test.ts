import { describe, expect, it } from "vitest";
import {
  REFERENCE_LIST_VERSION,
  validateReferenceListResult,
  validateReferenceListTask,
  type ReferenceListResult,
  type ReferenceListTask,
} from "./reference-list";

const xhsAccount = "a".repeat(24);
const xhsNote = "b".repeat(24);
const xhsAuthor = "c".repeat(24);
const douyinAccount = "MS4wLjABAAAArefaccount01";
const douyinAweme = "7429383993314807097";
const now = Date.now() - 1_000;

function xhsTask(): ReferenceListTask {
  return { protocolVersion: REFERENCE_LIST_VERSION, taskId: "ref_task_1", platform: "xiaohongshu", expectedAccountId: xhsAccount, limit: 20 };
}
function douyinTask(): ReferenceListTask {
  return { protocolVersion: REFERENCE_LIST_VERSION, taskId: "ref_task_2", platform: "douyin", expectedAccountId: douyinAccount, limit: 20 };
}
function xhsResult(): ReferenceListResult {
  return {
    protocolVersion: REFERENCE_LIST_VERSION,
    taskId: "ref_task_1",
    platform: "xiaohongshu",
    sourceAccountId: xhsAccount,
    loggedAccountId: xhsAccount,
    sourcePage: `https://www.xiaohongshu.com/user/profile/${xhsAccount}?tab=fav&subTab=note`,
    adapterVersion: "xhs-reference-1",
    capturedAt: now,
    loginState: "logged-in",
    items: [{
      platformNoteId: xhsNote,
      platformUrl: `https://www.xiaohongshu.com/explore/${xhsNote}?xsec_token=abc`,
      title: "一条收藏的笔记",
      kind: "video",
      authorId: xhsAuthor,
      authorName: "作者",
      thumbnailUrl: "https://sns-img.example.com/cover.jpg",
      likes: 123,
      collects: 45,
      comments: 6,
      collectedAt: now,
    }],
    nextCursor: null,
  };
}
function douyinResult(): ReferenceListResult {
  return {
    protocolVersion: REFERENCE_LIST_VERSION,
    taskId: "ref_task_2",
    platform: "douyin",
    sourceAccountId: douyinAccount,
    loggedAccountId: douyinAccount,
    sourcePage: "https://www.douyin.com/user/self?showTab=favorite_collection",
    adapterVersion: "douyin-reference-1",
    capturedAt: now,
    loginState: "logged-in",
    items: [{
      platformNoteId: douyinAweme,
      platformUrl: `https://www.douyin.com/video/${douyinAweme}`,
      title: "抖音收藏作品",
      kind: "video",
      authorName: "抖音作者",
      thumbnailUrl: "https://p3-pc-sign.douyinpic.com/cover.jpg",
      likes: 999,
      collectedAt: now,
    }],
    nextCursor: null,
  };
}

describe("参考收藏协议 reference-list-v2", () => {
  it("接受小红书与抖音任务，并按平台校验账号 id", () => {
    expect(validateReferenceListTask(xhsTask())).toEqual(xhsTask());
    expect(validateReferenceListTask(douyinTask())).toEqual(douyinTask());
    expect(() => validateReferenceListTask({ ...xhsTask(), expectedAccountId: douyinAccount })).toThrow("账号标识");
    expect(() => validateReferenceListTask({ ...douyinTask(), expectedAccountId: "short" })).toThrow("账号标识");
    expect(() => validateReferenceListTask({ ...xhsTask(), limit: 51 })).toThrow("1 至 50");
    expect(() => validateReferenceListTask({ ...xhsTask(), platform: "bilibili" })).toThrow("平台");
    expect(() => validateReferenceListTask({ ...xhsTask(), protocolVersion: "reference-list-v1" })).toThrow("协议");
  });

  it("接受两个平台的合法结果，保留形式、互动数据与来源页面", () => {
    const xhs = validateReferenceListResult(xhsResult(), xhsTask());
    expect(xhs).toMatchObject({
      platform: "xiaohongshu",
      sourceAccountId: xhsAccount,
      loggedAccountId: xhsAccount,
      adapterVersion: "xhs-reference-1",
      loginState: "logged-in",
    });
    expect(xhs.items[0]).toMatchObject({
      platformNoteId: xhsNote,
      kind: "video",
      likes: 123,
      collects: 45,
      comments: 6,
      authorId: xhsAuthor,
    });
    const douyin = validateReferenceListResult(douyinResult(), douyinTask());
    expect(douyin.items[0]).toMatchObject({ platformNoteId: douyinAweme, kind: "video", likes: 999 });
  });

  it("拒绝平台、账号、作品 id、URL 与形式不一致的结果", () => {
    expect(() => validateReferenceListResult({ ...xhsResult(), platform: "douyin" }, xhsTask())).toThrow("平台");
    expect(() => validateReferenceListResult({ ...xhsResult(), loggedAccountId: "d".repeat(24) }, xhsTask())).toThrow("账号");
    expect(() => validateReferenceListResult({ ...xhsResult(), items: [{ ...xhsResult().items[0], platformNoteId: "short" }] }, xhsTask())).toThrow("作品编号");
    expect(() => validateReferenceListResult({ ...xhsResult(), items: [{ ...xhsResult().items[0], platformUrl: `https://www.xiaohongshu.com/explore/${"d".repeat(24)}` }] }, xhsTask())).toThrow("链接");
    expect(() => validateReferenceListResult({ ...xhsResult(), items: [{ ...xhsResult().items[0], kind: "note" }] }, xhsTask())).toThrow("形式");
    expect(() => validateReferenceListResult({ ...douyinResult(), items: [{ ...douyinResult().items[0], platformUrl: `https://www.douyin.com/note/${douyinAweme}` }] }, douyinTask())).not.toThrow();
    expect(() => validateReferenceListResult({ ...douyinResult(), items: [{ ...douyinResult().items[0], platformUrl: "https://evil.test/video/" + douyinAweme }] }, douyinTask())).toThrow("链接");
  });

  it("拒绝重复条目、越界条数和伪造来源页面", () => {
    const duplicate = xhsResult();
    duplicate.items = [duplicate.items[0], { ...duplicate.items[0] }];
    expect(() => validateReferenceListResult(duplicate, xhsTask())).toThrow("重复");
    const tooMany = xhsResult();
    tooMany.items = Array.from({ length: 21 }, (_, i) => ({ ...xhsResult().items[0], platformNoteId: i.toString(16).padStart(24, "0"), platformUrl: `https://www.xiaohongshu.com/explore/${i.toString(16).padStart(24, "0")}` }));
    expect(() => validateReferenceListResult(tooMany, xhsTask())).toThrow("请求上限");
    expect(() => validateReferenceListResult({ ...xhsResult(), sourcePage: "https://evil.test/fav" }, xhsTask())).toThrow("来源页面");
    expect(() => validateReferenceListResult({ ...xhsResult(), extra: true }, xhsTask())).toThrow("字段");
  });

  it("结果必须装进本机通信帧（Windows/macOS 共用 128KB）", () => {
    const large = xhsResult();
    large.items = Array.from({ length: 50 }, (_, i) => {
      const id = i.toString(16).padStart(24, "0");
      return {
        platformNoteId: id,
        platformUrl: `https://www.xiaohongshu.com/explore/${id}`,
        title: "长标题".repeat(60).slice(0, 200),
        kind: "video" as const,
        authorId: xhsAuthor,
        authorName: "作者".repeat(50).slice(0, 100),
        thumbnailUrl: `https://img.example.com/${"x".repeat(2_000)}`,
        collectedAt: now,
      };
    });
    expect(() => validateReferenceListResult(large, { ...xhsTask(), limit: 50 })).toThrow("通信帧上限");
  });
});
