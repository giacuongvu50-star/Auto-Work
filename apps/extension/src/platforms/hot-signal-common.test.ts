// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findHotEntry, readHotItems } from "./hot-signal-common";

beforeEach(() => {
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList);
});
afterEach(() => vi.restoreAllMocks());

describe("创作中心热点页通用解析", () => {
  it("从创作中心首页识别热点/灵感入口链接", () => {
    document.body.innerHTML = `<nav><a href="https://creator.xiaohongshu.com/new/home">首页</a></nav><a href="https://creator.xiaohongshu.com/new/inspiration">笔记灵感</a>`;
    expect(findHotEntry(document, "xiaohongshu")).toEqual({ url: "https://creator.xiaohongshu.com/new/inspiration" });
  });

  it("没有链接时点击最小热点入口，由后台等待页面变化", () => {
    document.body.innerHTML = `<button>热点</button>`;
    expect(findHotEntry(document, "douyin")).toEqual({ clicked: true });
  });

  it("读取小红书热点页：保留真实链接、明确排名和热度原文", () => {
    document.body.innerHTML = `<main><h1>热点</h1><ul>
      <li><span>第2名</span><a href="https://www.xiaohongshu.com/search_result?keyword=创业计划书">创业计划书</a><span>热度 12.3万</span></li>
      <li><a href="https://www.xiaohongshu.com/search_result?keyword=路演">路演展示</a></li>
      <li><a href="https://www.xiaohongshu.com/search_result?keyword=PPT">PPT 整理</a></li>
    </ul></main>`;
    const items = readHotItems(document, "xiaohongshu");
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ title: "创业计划书", rank: 2, heatText: "12.3万" });
    expect(items[1].rank).toBeUndefined();
  });

  it("读取抖音热点页，只接受平台域名下的真实链接", () => {
    document.body.innerHTML = `<main><h1>热点榜</h1>
      <a href="https://www.douyin.com/hot/123">热点一</a>
      <a href="https://www.douyin.com/hot/456">热点二</a>
      <a href="https://evil.test/hot/789">伪造热点</a>
      <a href="https://www.douyin.com/hot/101">热点三</a>
    </main>`;
    const items = readHotItems(document, "douyin");
    expect(items).toHaveLength(3);
    expect(items.map(item => item.title)).not.toContain("伪造热点");
  });

  it("登录墙或条目不足时抛错，让桌面端回退公开榜", () => {
    document.body.innerHTML = `<p>扫码登录</p>`;
    expect(findHotEntry(document, "xiaohongshu")).toEqual({ error: "需要登录创作中心，请先在浏览器完成登录" });
    expect(() => readHotItems(document, "xiaohongshu")).toThrow("登录");
    document.body.innerHTML = `<main><h1>热点</h1><a href="https://www.xiaohongshu.com/search_result?keyword=一">一</a></main>`;
    expect(() => readHotItems(document, "xiaohongshu")).toThrow("足够");
  });
});
