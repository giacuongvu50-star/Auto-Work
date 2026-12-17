// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { validateHotSignalResult, type HotSignalTask } from "../../../../packages/core/src/research/topics/hot-signal";
import { readHotSearch } from "./hot-search";

const xhsTask: HotSignalTask = { protocolVersion: "hot-signal-v1", requestId: "search-1", platform: "xiaohongshu", query: "软件上线 检查清单" };
const douyinTask: HotSignalTask = { protocolVersion: "hot-signal-v1", requestId: "search-2", platform: "douyin", query: "软件上线" };

beforeEach(() => {
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
});
afterEach(() => { vi.restoreAllMocks(); });

it("小红书搜索页读出真实笔记链接、标题与 https 封面", () => {
  document.body.innerHTML = `<a href="https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12?xsec_token=x"><img src="https://img.example.com/a.jpg" alt="上线检查清单"><span>上线检查清单</span></a>`;
  const result = readHotSearch(document, "https://www.xiaohongshu.com/search_result?keyword=x", xhsTask);
  expect(result.items[0]).toMatchObject({ title: "上线检查清单", coverUrl: "https://img.example.com/a.jpg", kind: "note" });
  expect(() => validateHotSignalResult(result, xhsTask)).not.toThrow();
});

it("小红书 search_result/<id> 形态也能识别，非 https 封面丢弃", () => {
  document.body.innerHTML = `<a href="https://www.xiaohongshu.com/search_result/bcdef1234567890abcdef123"><img src="javascript:alert(1)"><span>上线检查清单 2</span></a>`;
  const result = readHotSearch(document, "https://www.xiaohongshu.com/search_result?keyword=x", xhsTask);
  expect(result.items[0]).toMatchObject({ id: "bcdef1234567890abcdef123", title: "上线检查清单 2" });
  expect(result.items[0].coverUrl).toBeUndefined();
});

it("抖音搜索页读出视频链接、标题与封面", () => {
  document.body.innerHTML = `<a href="https://www.douyin.com/video/1234567890123456789"><img src="https://img.example.com/v.jpg" alt="上线检查"><span>上线检查</span></a>`;
  const result = readHotSearch(document, "https://www.douyin.com/search/软件上线", douyinTask);
  expect(result.items[0]).toMatchObject({ id: "1234567890123456789", title: "上线检查", kind: "video", coverUrl: "https://img.example.com/v.jpg" });
  expect(() => validateHotSignalResult(result, douyinTask)).not.toThrow();
});

it("搜索页没有可核验作品时明确报错，不返回空列表", () => {
  document.body.innerHTML = `<main>没有结果</main>`;
  expect(() => readHotSearch(document, "https://www.xiaohongshu.com/search_result?keyword=x", xhsTask)).toThrow("没有读到可核验的作品");
});

it("设备登录超限要报登录问题，不能当成搜索无结果静默关闭", () => {
  document.body.innerHTML = `<main>电脑设备登录超限，请重新登录</main>`;
  expect(() => readHotSearch(document, "https://www.xiaohongshu.com/search_result?keyword=x", xhsTask)).toThrow("要求登录或验证");
});

it("抖音瀑布流卡片不依赖 a[href]，按卡片 id 读作品与封面", () => {
  document.body.innerHTML = `
    <div id="waterFallScrollContainer">
      <div id="waterfall_item_7703879226537086234">
        <div class="search-result-card">
          <div class="LFQCShEn videoImage"><img src="https://img.example.com/note.jpg"></div>
          <div>图文</div><div>1</div><div>上线前检查清单怎么列</div>
          <div>@企业网络数据安全同行者</div><div>· 2025年3月31日</div>
        </div>
      </div>
      <div id="waterfall_item_7699112084903282410">
        <div class="search-result-card">
          <div class="LFQCShEn videoImage"><img src="https://img.example.com/video.jpg"></div>
          <div>01:26</div><div>221</div><div>发现一个超好用的标准查询软件</div>
          <div>@检测猿Paul</div><div>· 10月26日</div>
        </div>
      </div>
    </div>`;
  const result = readHotSearch(document, "https://www.douyin.com/search/软件上线", douyinTask);
  expect(result.adapterVersion).toBe("douyin-search-2");
  expect(result.items[0]).toMatchObject({
    id: "7703879226537086234",
    title: "上线前检查清单怎么列",
    kind: "note",
    coverUrl: "https://img.example.com/note.jpg",
    url: "https://www.douyin.com/video/7703879226537086234",
  });
  expect(result.items[1]).toMatchObject({ id: "7699112084903282410", title: "发现一个超好用的标准查询软件", kind: "video" });
  expect(() => validateHotSignalResult(result, douyinTask)).not.toThrow();
});
