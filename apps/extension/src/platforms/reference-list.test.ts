// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { REFERENCE_LIST_VERSION, type ReferenceListTask } from "../../../../packages/core/src/media/reference/reference-list";
import { readXiaohongshuReferenceItems } from "./xiaohongshu-reference";
import { readDouyinReferenceItems } from "./douyin-reference";

vi.mock("../content/douyin-identity", () => ({ currentDouyinId: () => "MS4wLjABAAAArefaccount01" }));

const xhsAccount = "a".repeat(24);
const xhsNote = "b".repeat(24);
const xhsAuthor = "c".repeat(24);
const xhsTask: ReferenceListTask = {
  protocolVersion: REFERENCE_LIST_VERSION,
  taskId: "ref_xhs",
  platform: "xiaohongshu",
  expectedAccountId: xhsAccount,
};

function page(html: string) {
  document.body.innerHTML = html;
  Object.defineProperty(document.body, "innerText", { configurable: true, value: document.body.textContent ?? "" });
}
afterEach(() => { document.body.innerHTML = ""; });

describe("小红书收藏页读取", () => {
  it("读取收藏卡片、封面、作者与点赞数", () => {
    page(`
      <nav><a href="https://www.xiaohongshu.com/user/profile/${xhsAccount}">我</a></nav>
      <div class="feeds-container">
        <div class="note-item">
          <a href="https://www.xiaohongshu.com/explore/${xhsNote}?xsec_token=abc">
            <img alt="收藏的笔记" src="https://sns-img.example.com/cover.jpg">
          </a>
          <a href="https://www.xiaohongshu.com/user/profile/${xhsAuthor}">作者甲</a>
          <span>1.2万</span>
        </div>
      </div>`);
    const result = readXiaohongshuReferenceItems(document, xhsTask);
    expect(result.loggedAccountId).toBe(xhsAccount);
    expect(result.empty).toBe(false);
    expect(result.items).toEqual([expect.objectContaining({
      platformNoteId: xhsNote,
      title: "收藏的笔记",
      kind: "image",
      authorId: xhsAuthor,
      authorName: "作者甲",
      thumbnailUrl: "https://sns-img.example.com/cover.jpg",
      likes: 12000,
    })]);
  });

  it("空收藏返回空列表，不编造作品", () => {
    page(`<nav><a href="https://www.xiaohongshu.com/user/profile/${xhsAccount}">我</a></nav><p>你还没有收藏任何内容哦</p>`);
    const result = readXiaohongshuReferenceItems(document, xhsTask);
    expect(result).toMatchObject({ loggedAccountId: xhsAccount, empty: true, items: [] });
  });
});

describe("抖音收藏页读取", () => {
  it("读取 favorite-list 里的视频卡片，去掉点赞首行作为标题", () => {
    page(`
      <div data-e2e="user-favorite-tab">
        <div data-e2e="user-favorite-list">
          <ul data-e2e="scroll-list">
            <li>
              <a href="https://www.douyin.com/video/7429383993314807097">
                <img src="https://p3-pc-sign.douyinpic.com/cover.jpg">
                <span>28.2万</span>
                <span>#东映的雨</span>
              </a>
            </li>
          </ul>
        </div>
      </div>`);
    const result = readDouyinReferenceItems(document);
    expect(result.loggedAccountId).toBe("MS4wLjABAAAArefaccount01");
    expect(result.items).toEqual([expect.objectContaining({
      platformNoteId: "7429383993314807097",
      title: "#东映的雨",
      kind: "video",
      thumbnailUrl: "https://p3-pc-sign.douyinpic.com/cover.jpg",
      likes: 282000,
    })]);
  });

  it("图文收藏标为 image；空收藏返回空列表", () => {
    page(`
      <div data-e2e="user-favorite-tab">
        <div data-e2e="user-favorite-list">
          <ul data-e2e="scroll-list"><li><a href="https://www.douyin.com/note/7429383993314807097">图文收藏</a></li></ul>
        </div>
      </div>`);
    expect(readDouyinReferenceItems(document).items[0]).toMatchObject({ kind: "image", title: "图文收藏" });
    page(`<div data-e2e="user-favorite-tab"><div data-e2e="user-favorite-list">暂无收藏的视频</div></div>`);
    expect(readDouyinReferenceItems(document)).toMatchObject({ empty: true, items: [] });
  });
});
