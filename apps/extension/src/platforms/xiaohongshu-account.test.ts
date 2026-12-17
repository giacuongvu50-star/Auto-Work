// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { readXiaohongshuAccount } from "./xiaohongshu-account";
import { ACCOUNT_READ_VERSION } from "../../../../packages/core/src/collection/accounts/account-collection";
const id = "aaaaaaaaaaaaaaaaaaaaaaaa", url = `https://www.xiaohongshu.com/user/profile/${id}`;
const task = { protocolVersion: ACCOUNT_READ_VERSION, taskId: "t", expectedAccountId: id };
beforeEach(() => {
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList);
  document.body.innerHTML = `<a href="${url}">我</a><div class="user-interactions"><div><span class="count">123</span><span class="shows">粉丝</span></div><div><span class="count">0</span><span class="shows">关注</span></div><div><span class="count">5万</span><span class="shows">获赞与收藏</span></div></div>`;
});
afterEach(() => vi.restoreAllMocks());
describe("账号主页读取", () => {
  it("按可见语义标签读取，合计不冒充纯获赞", () => {
    const r = readXiaohongshuAccount(document, url, task);
    expect(r.metrics.followerCount.value).toBe(123); expect(r.metrics.followingCount.value).toBe(0);
    expect(r.metrics.totalLikes.value).toBeNull(); expect(r.metrics.noteCount.value).toBeNull();
  });
  it("不能将当前主页身份当成登录身份", () => {
    document.body.firstElementChild!.remove(); expect(() => readXiaohongshuAccount(document, url, task)).toThrow("登录身份");
  });
  it("不同主页不读取，未加载统计也不假报零", () => {
    expect(() => readXiaohongshuAccount(document, url.replace(id, "bbbbbbbbbbbbbbbbbbbbbbbb"), task)).toThrow("本人");
    document.querySelector(".user-interactions")!.remove(); expect(() => readXiaohongshuAccount(document, url, task)).toThrow("尚未显示");
  });
  it("相同指标有冲突时不猜值", () => {
    document.querySelector(".user-interactions")!.insertAdjacentHTML("beforeend", '<div><span class="count">999</span><span class="shows">粉丝</span></div>');
    expect(readXiaohongshuAccount(document, url, task).metrics.followerCount.value).toBeNull();
  });
});
