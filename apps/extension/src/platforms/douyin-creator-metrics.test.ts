// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { douyinCreatorMetrics, douyinWorkDescriptor } from "./douyin-creator-metrics";

const text = "客户说很简单，我却走了7步才敢上线 3秒钩子：软件从想法到上线有7步";
const noteId = "7691165361743367434";
const work = { text: text.replaceAll(" ", ""), publishedAt: "2026年09月30日 11:29" };

beforeEach(() => {
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList);
  document.body.innerHTML = `<div data-e2e="detail-video-info" data-e2e-aweme-id="${noteId}"><h1>${text}</h1><span>发布时间：2026-09-30 11:29</span></div>`;
});

function card(title = text, date = work.publishedAt) {
  const row = (label: string) => `<div class="metric-item-container-x"><div class="metric-item-x"><div class="metric-label-x"><span>${label}</span></div><div class="metric-value-x">0</div></div></div>`;
  return `<div class="video-card-sfaSzz"><div class="info-title-text-Zob9RV">${title}</div><span>${date}</span><span>已发布</span>${row("点赞")}${row("评论")}${row("收藏")}</div>`;
}

it("公开页作品 ID 锁定完整文案和发布时间，管理页精确零值可读取", () => {
  expect(douyinWorkDescriptor(document, noteId)).toEqual(work);
  document.body.innerHTML = card();
  expect(douyinCreatorMetrics(document, work)).toMatchObject({ likes: { value: 0, precision: "exact" }, comments: { value: 0 }, favorites: { value: 0 } });
});

it("同文案重复作品或发布时间不一致时拒绝关联指标", () => {
  document.body.innerHTML = card() + card();
  expect(douyinCreatorMetrics(document, work)).toBeNull();
  document.body.innerHTML = card(text, "2026年9月29日 11:29");
  expect(douyinCreatorMetrics(document, work)).toBeNull();
});

it("非活动的创作者管理标签无可见矩形时仍按唯一卡片读取", () => {
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue({ length: 0 } as DOMRectList);
  document.body.innerHTML = card();
  expect(douyinCreatorMetrics(document, work)?.likes.value).toBe(0);
  expect(douyinCreatorMetrics(document, work)?.favorites.value).toBe(0);
});

it("卡片先出现但异步指标尚未加载时继续等待", () => {
  document.body.innerHTML = `<div class="video-card-sfaSzz"><div class="info-title-text-Zob9RV">${text}</div><span>${work.publishedAt}</span><span>已发布</span></div>`;
  expect(douyinCreatorMetrics(document, work)).toBeNull();
});
