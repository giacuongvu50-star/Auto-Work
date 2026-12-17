import { describe, expect, it } from "vitest";
import { validatePublishedNote, type PublishedNoteTask } from "./published-note";

const uid = "a".repeat(24);
const noteId = "b".repeat(24);
const task: PublishedNoteTask = { requestId: "req", channel: "xiaohongshu", expectedAccountId: uid, title: "标题" };
const raw = { requestId: "req", loggedAccountId: uid, sourceAccountId: uid, title: "标题", url: `https://www.xiaohongshu.com/explore/${noteId}` };

describe("validatePublishedNote", () => {
  it("标题一致时通过，并把链接归一化成详情页", () => {
    expect(validatePublishedNote({ ...raw, url: `${raw.url}?xsec_token=abc` }, task).url)
      .toBe(`https://www.xiaohongshu.com/explore/${noteId}`);
  });

  it("标题不一致时默认拒绝", () => {
    expect(() => validatePublishedNote({ ...raw, title: "改过的标题" }, task)).toThrow();
  });

  it("requireTitle:false 放行标题，但身份、账号、链接形态照旧硬校验", () => {
    const changed = { ...raw, title: "改过的标题" };
    const evidence = validatePublishedNote(changed, task, { requireTitle: false });
    expect(evidence.title).toBe("改过的标题");
    // 字段集合必须仍是写死的五元组 —— 多一个键就会被服务端那次全等校验挡掉。
    expect(Object.keys(evidence).sort()).toEqual(["loggedAccountId", "requestId", "sourceAccountId", "title", "url"]);
    expect(() => validatePublishedNote({ ...changed, loggedAccountId: "c".repeat(24) }, task, { requireTitle: false })).toThrow();
    expect(() => validatePublishedNote({ ...changed, sourceAccountId: "c".repeat(24) }, task, { requireTitle: false })).toThrow();
    expect(() => validatePublishedNote({ ...changed, url: "https://www.xiaohongshu.com/user/profile/" + uid }, task, { requireTitle: false })).toThrow();
  });

  it("按作品 ID 复核时也拒绝非字符串标题", () => {
    const rechecking = { ...task, expectedNoteId: noteId };
    expect(() => validatePublishedNote({ ...raw, title: null }, rechecking, { requireTitle: false })).toThrow();
    expect(() => validatePublishedNote({ ...raw, title: { text: "标题" } }, rechecking, { requireTitle: false })).toThrow();
  });

  it("task 上的 tolerateTitleMismatch 本身不放宽校验，放行与否只看显式传参", () => {
    // 该字段只是「请把标题原样带回来」的提示，真正的判断在调用方（读取现场交给用户）。
    expect(() => validatePublishedNote({ ...raw, title: "改过的标题" }, { ...task, tolerateTitleMismatch: true })).toThrow();
  });
});
