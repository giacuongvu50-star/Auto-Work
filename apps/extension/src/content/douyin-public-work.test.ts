// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { douyinPublicWorkUrl } from "./douyin-public-work";

describe("抖音公开主页作品链接", () => {
  const url = "https://www.douyin.com/video/7691165361743367434";
  it("只接受标题和正文同时匹配的唯一作品", () => {
    document.body.innerHTML = `<a href="${url}">0 标题 正文 标题 正文</a><a href="https://www.douyin.com/video/7438245640313883923">0 标题 其他正文</a>`;
    expect(douyinPublicWorkUrl(document, "标题", "正文")).toBe(url);
    expect(douyinPublicWorkUrl(document, "标题", "不匹配")).toBeNull();
  });
  it("同内容多条作品时不猜链接", () => {
    document.body.innerHTML = `<a href="${url}">标题 正文</a><a href="https://www.douyin.com/video/7438245640313883923">标题 正文</a>`;
    expect(douyinPublicWorkUrl(document, "标题", "正文")).toBeNull();
  });
  it("图文作品保留 note 链接类型", () => {
    const note = "https://www.douyin.com/note/7691235916471340298";
    document.body.innerHTML = `<a href="${note}">标题 正文</a>`;
    expect(douyinPublicWorkUrl(document, "标题", "正文")).toBe(note);
  });
});
