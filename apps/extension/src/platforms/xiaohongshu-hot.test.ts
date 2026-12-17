// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { HOT_SIGNAL_VERSION } from "../../../../packages/core/src/research/topics/hot-signal";
import { readXhsInspirationItems, readXiaohongshuHot } from "./xiaohongshu-hot";

const lines = [
  "笔记灵感", "经典话题", "美食",
  "高颜值巧克力",
  "36.1万人参与 · 16.6亿次浏览",
  "6.8万", "瑞士百年老牌巧克力‼️宇宙最贵Blondel",
  "8474", "巧克力糯米船｜简单有爱的伴手礼",
  "6450", "你可能听过空气巧克力，但没看见过这么大的",
  "早餐吃什么",
  "313万人参与 · 113.8亿次浏览",
  "4.3万", "十分钟搞定✅好吃到光盘的番茄荷包蛋焖面",
  "1.6万", "𝟯/𝟯𝟬 早餐｜料超足的爆浆杂蔬芝士蛋饼",
  "面条的花式做法",
  "33.7万人参与 · 33.6亿次浏览",
  "24万", "真的墙裂推荐这个葱油拌面",
  "6.3万", "凉拌方便面",
];

function page(text = lines.join("\n")) {
  document.body.innerHTML = `<main>${text.replace(/\n/g, "<br>")}</main>`;
  Object.defineProperty(document.body, "innerText", { configurable: true, value: text });
}

describe("小红书笔记灵感页读取", () => {
  it("按文本顺序读取话题、参与浏览数和示例笔记点赞", () => {
    page();
    const items = readXhsInspirationItems(document);
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(items[0]).toMatchObject({ title: "高颜值巧克力", heatText: "36.1万人参与 · 16.6亿次浏览" });
    expect(items[0].competition).toEqual({ participants: 361000, views: 1660000000 });
    expect(items[0].relatedWorks?.map(work => work.likes)).toEqual([68000, 8474, 6450]);
    expect(items[0].url).toContain("search_result?keyword=");
  });

  it("返回完整协议结果并标记录入态来源", () => {
    page();
    const task = { protocolVersion: HOT_SIGNAL_VERSION, requestId: "hot_test", platform: "xiaohongshu" } as const;
    const result = readXiaohongshuHot(document, "https://creator.xiaohongshu.com/new/inspiration", task);
    expect(result).toMatchObject({ platform: "xiaohongshu", loginState: "logged-in", adapterVersion: "xhs-creator-hot-3" });
    expect(result.sourceName).toContain("笔记灵感");
    expect(result.items.length).toBeGreaterThanOrEqual(3);
  });

  it("不是笔记灵感页或话题不足时抛错，交给公开榜兜底", () => {
    page("随便一个页面\n没有话题");
    expect(() => readXhsInspirationItems(document)).toThrow("笔记灵感");
    page("经典话题\n高颜值巧克力\n36.1万人参与 · 16.6亿次浏览");
    expect(() => readXhsInspirationItems(document)).toThrow("足够");
  });
});
