// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readXiaohongshu } from "./xiaohongshu";
import type { CollectionTask } from "../../../../packages/core/src/collection/accounts/collection";
const task: CollectionTask = { protocolVersion: "1.0", taskId: "task_test", profileId: "p", accountId: "a", publishRecordId: "r", platform: "xiaohongshu", expectedAccountId: "aaaaaaaaaaaaaaaaaaaaaaaa", noteId: "bbbbbbbbbbbbbbbbbbbbbbbb", url: "https://www.xiaohongshu.com/explore/bbbbbbbbbbbbbbbbbbbbbbbb" };
describe("小红书可见 DOM 读取", () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList);
    document.body.innerHTML = '<a href="https://www.xiaohongshu.com/user/profile/aaaaaaaaaaaaaaaaaaaaaaaa">我</a><div id="noteContainer"><div class="author-container"><a href="https://www.xiaohongshu.com/user/profile/aaaaaaaaaaaaaaaaaaaaaaaa">作者</a></div><div class="interaction-container"><span class="like-wrapper"><span class="count">1.2万</span></span><span class="collect-wrapper"><span class="count">0</span></span></div></div>';
  });
  it("作者、登录用户、作品匹配后读取，保留约数与缺失", () => {
    const b = readXiaohongshu(document, task.url, task);
    expect(b.metrics.likes.value).toBe(12000);
    expect(b.metrics.comments.value).toBeNull();
    expect(b.metrics.favorites.value).toBe(0);
  });
  it("不能把作品作者当成登录用户", () => {
    document.body.firstElementChild!.remove();
    expect(() => readXiaohongshu(document, task.url, task)).toThrow("登录身份");
  });
  it("拒绝其他登录账号、其他作品以及全部缺失", () => {
    expect(() => readXiaohongshu(document, task.url, { ...task, expectedAccountId: "cccccccccccccccccccccccc" })).toThrow("账号");
    expect(() => readXiaohongshu(document, "https://www.xiaohongshu.com/explore/cccccccccccccccccccccccc", task)).toThrow("目标");
    document.querySelector(".interaction-container")!.remove();
    expect(() => readXiaohongshu(document, task.url, task)).toThrow("任何");
  });
});
