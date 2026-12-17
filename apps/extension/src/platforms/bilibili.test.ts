// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readBilibili } from "./bilibili";
import type { CollectionTask } from "../../../../packages/core/src/collection/accounts/collection";

const MID = "12345678";
const BV = "BV1xx411c7mD";
const task: CollectionTask = { protocolVersion: "1.0", taskId: "task_test", profileId: "p", accountId: "a", publishRecordId: "r", platform: "bilibili", expectedAccountId: MID, noteId: BV, url: `https://www.bilibili.com/video/${BV}` };

describe("B站可见 DOM 读取", () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList);
    // 顶栏与 UP 主区**分属两个容器** —— 这正是登录身份与作者身份要分开读的原因
    document.body.innerHTML = `<div class="bili-header"><a href="https://space.bilibili.com/${MID}">头像</a></div><div class="up-info"><a class="up-name" href="https://space.bilibili.com/${MID}">UP主</a></div><span class="video-like-info">1.2万</span><span class="video-fav-info">0</span>`;
  });

  it("UP 主、登录用户、视频三者匹配后读取,保留约数与缺失", () => {
    const b = readBilibili(document, task.url, task);
    expect(b.metrics.likes.value).toBe(12000);
    expect(b.metrics.likes.precision).toBe("approximate");
    expect(b.metrics.favorites.value).toBe(0);
    // 评论数在评论区标题上,这个 fixture 里没有 —— 应当是「采不到」而不是 0
    expect(b.metrics.comments.value).toBeNull();
    expect(b.metrics.comments.missingReason).toBe("not_visible");
  });

  it('preserves views from the original visible layout instead of overwriting with a missing selector', () => {
    document.body.insertAdjacentHTML('beforeend', '<div class="video-info-detail"><span class="view">123 次播放</span></div>');
    expect(readBilibili(document, task.url, task).metrics.views?.value).toBe(123);
  });
  it('reads the alternate layout but rejects contradictory visible counts', () => {
    document.body.insertAdjacentHTML('beforeend', '<div class="video-info-detail-list"><span class="view-text">456</span></div>');
    expect(readBilibili(document, task.url, task).metrics.views?.value).toBe(456);
    document.body.insertAdjacentHTML('beforeend', '<div class="video-info-detail"><span class="view">789</span></div>');
    expect(readBilibili(document, task.url, task).metrics.views?.value).toBeNull();
  });
  it("不能把 UP 主当成登录用户", () => {
    document.body.firstElementChild!.remove();
    expect(() => readBilibili(document, task.url, task)).toThrow("登录身份");
  });
  it('顶栏未加载时接受后台核对的会话身份，但无会话、错账号和错作者仍拒绝', () => {
    document.body.firstElementChild!.remove();
    expect(readBilibili(document, task.url, task, false, MID).loggedAccountId).toBe(MID);
    expect(() => readBilibili(document, task.url, task, false, null)).toThrow('登录身份');
    expect(() => readBilibili(document, task.url, task, false, '99999999')).toThrow('账号');
    document.querySelector('.up-name')!.setAttribute('href', 'https://space.bilibili.com/99999999');
    expect(() => readBilibili(document, task.url, task, false, MID)).toThrow('账号');
  });
  it('可见顶栏和后台会话冲突时停止采集，后台明确未登录时不使用顶栏旧身份', () => {
    expect(() => readBilibili(document, task.url, task, false, '99999999')).toThrow('会话不一致');
    expect(() => readBilibili(document, task.url, task, false, null)).toThrow('登录身份');
  });

  it("拒绝其他登录账号、其他视频以及全部缺失", () => {
    expect(() => readBilibili(document, task.url, { ...task, expectedAccountId: "99999999" })).toThrow("账号");
    expect(() => readBilibili(document, "https://www.bilibili.com/video/BV1yy411c7mD", task)).toThrow("目标");
    for (const sel of [".video-like-info", ".video-fav-info"]) document.querySelector(sel)!.remove();
    expect(() => readBilibili(document, task.url, task)).toThrow("任何");
  });

  it("空间页 / 番剧页 / av 号链接都不算目标视频页", () => {
    expect(() => readBilibili(document, "https://space.bilibili.com/12345678", task)).toThrow("目标");
    expect(() => readBilibili(document, "https://www.bilibili.com/bangumi/play/ep123456", task)).toThrow("目标");
    expect(() => readBilibili(document, "https://www.bilibili.com/video/av170001", task)).toThrow("目标");
  });

  it("互动栏数量有歧义时返回缺失,不赌一个", () => {
    // 新版旧版选择器同时命中且值不同 —— 结构与预期不符,宁可不采
    document.body.insertAdjacentHTML("beforeend", '<span class="video-like-info">9999</span>');
    expect(readBilibili(document, task.url, task).metrics.likes.value).toBeNull();
  });
});
