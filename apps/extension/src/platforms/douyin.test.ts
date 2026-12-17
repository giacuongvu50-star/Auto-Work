// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readDouyin } from "./douyin";
import type { CollectionTask } from "../../../../packages/core/src/collection/accounts/collection";

const SEC = "MS4wLjABAAAAabcdefghijklmnop";
const AWEME = "7300000000000000000";
const task: CollectionTask = { protocolVersion: "1.0", taskId: "task_test", profileId: "p", accountId: "a", publishRecordId: "r", platform: "douyin", expectedAccountId: SEC, noteId: AWEME, url: `https://www.douyin.com/video/${AWEME}` };

describe("抖音可见 DOM 读取", () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList);
    document.body.innerHTML = `<div class="sidebar"><a href="https://www.douyin.com/user/${SEC}">头像</a></div><div data-e2e="video-detail"><div data-e2e="user-info"><a href="https://www.douyin.com/user/${SEC}"><span data-click-from="title">作者</span></a></div><div data-e2e="detail-video-info" data-e2e-aweme-id="${AWEME}"><div><div>1.2万</div><div>抢首评</div><div>收藏</div><div data-e2e="video-share-icon-container">分享</div></div></div></div>`;
  });

  it("作者、登录用户、作品三者匹配后读取,保留约数与缺失", () => {
    const b = readDouyin(document, task.url, task);
    expect(b.metrics.likes.value).toBe(12000);
    expect(b.metrics.likes.precision).toBe("approximate");
    expect(b.metrics.favorites.value).toBeNull();
    expect(b.metrics.comments.value).toBe(0);
  });

  it("弹窗形态(个人主页 + ?modal_id=)也算目标作品页", () => {
    // 从个人主页点开作品时抖音**不改路径**,只挂 query —— 不认它会出现
    // 「明明打开了作品页却说不在目标页」
    const modalUrl = `https://www.douyin.com/user/${SEC}?modal_id=${AWEME}`;
    expect(readDouyin(document, modalUrl, task).metrics.likes.value).toBe(12000);
  });

  it("不能把作者当成登录用户", () => {
    document.querySelector(".sidebar")!.remove();
    expect(() => readDouyin(document, task.url, task)).toThrow("登录身份");
  });

  it("本人资料响应可确认登录身份，页面头像缺失时仍能采集", () => {
    document.querySelector(".sidebar")!.remove();
    expect(readDouyin(document, task.url, task, () => SEC).loggedAccountId).toBe(SEC);
  });

  it("本人资料和页面头像冲突时停止，不把作者当成登录身份", () => {
    expect(() => readDouyin(document, task.url, task, () => "MS4wLjABAAAAzzzzzzzzzzzzzzzz")).toThrow(/指向不同账号/);
  });

  it("当前浏览器显示登录按钮时指出会话问题", () => {
    document.querySelector(".sidebar")!.remove();
    document.body.insertAdjacentHTML("beforeend", "<button>登录</button>");
    expect(() => readDouyin(document, task.url, task)).toThrow(/插件所用浏览器显示登录按钮/);
  });

  it("拒绝其他登录账号、其他作品以及全部缺失", () => {
    expect(() => readDouyin(document, task.url, { ...task, expectedAccountId: "MS4wLjABAAAAzzzzzzzzzzzzzzzz" })).toThrow("账号");
    expect(() => readDouyin(document, "https://www.douyin.com/video/7300000000000000001", task)).toThrow("目标");
    document.querySelector("[data-e2e='detail-video-info']")!.remove();
    expect(() => readDouyin(document, task.url, task)).toThrow("指标区域");
  });

  /**
   * 这一条锁的是抖音与其它渠道**最本质的差别**:`/video/<id>` 是竖向切流,
   * DOM 里同时有上下相邻作品的互动栏,所以「命中多个」是常态而不是异常。
   *
   * 页面上可能同时有其他作品的详情，必须用目标作品 id 限定采集范围。
   */
  it("切流里同时渲染其他作品时只读目标作品", () => {
    document.body.insertAdjacentHTML("beforeend", '<div data-e2e="detail-video-info" data-e2e-aweme-id="7300000000000000001"><div><div>3456</div><div>10</div><div>2</div><div data-e2e="video-share-icon-container">分享</div></div></div>');
    expect(readDouyin(document, task.url, task).metrics.likes.value).toBe(12000);
  });

  it("相邻作品的数值恰好相同时不误报(去重后唯一)", () => {
    // 其他作品的值恰好相同，也仍然只读取目标作品。
    document.body.insertAdjacentHTML("beforeend", '<div data-e2e="detail-video-info" data-e2e-aweme-id="7300000000000000001"><div><div>1.2万</div><div>10</div><div>2</div><div data-e2e="video-share-icon-container">分享</div></div></div>');
    expect(readDouyin(document, task.url, task).metrics.likes.value).toBe(12000);
  });
});
