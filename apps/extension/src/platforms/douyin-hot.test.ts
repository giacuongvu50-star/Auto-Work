// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { HOT_SIGNAL_VERSION } from "../../../../packages/core/src/research/topics/hot-signal";
import { readDouyinHot, readDouyinHotspotItems } from "./douyin-hot";

const lines = [
  "我的数据", "活动日历", "榜单聚合", "内容词趋势", "数据观测", "创作者服务",
  "视频总榜", "更多视频", "垂类筛选",
  "农村大片，大战外星人！", "播放量:", "2459.7万",
  "话题榜", "更多话题", "垂类筛选",
  "立冬", "热度值：4068.9万", "播放量：180.2亿｜视频量：581万｜稿均播放量：3,101",
  "灭霸", "热度值:", "2434.2万",
  "后会友期", "热度值：2077.9万",
  "续火花", "热度值：1721.6万",
  "即梦ai创作者成长计划", "热度值：1389.6万",
  "｜帐号授权协议｜用户服务协议｜隐私政策｜联系我们｜",
];

function page(text = lines.join("\n"), title = "抖音热点宝 - 抖音热榜广场") {
  document.body.innerHTML = `<main>${text.replace(/\n/g, "<br>")}</main>`;
  Object.defineProperty(document.body, "innerText", { configurable: true, value: text });
  Object.defineProperty(document, "title", { configurable: true, value: title });
}

describe("抖音热点宝话题榜读取", () => {
  it("按文本顺序读取话题标题和热度，忽略视频榜和页签", () => {
    page();
    const items = readDouyinHotspotItems(document);
    expect(items.map(item => item.title)).toEqual(["立冬", "灭霸", "后会友期", "续火花", "即梦ai创作者成长计划"]);
    expect(items[0]).toMatchObject({ title: "立冬", heatText: "热度值：4068.9万" });
    expect(items[0].competition).toEqual({ views: 18_020_000_000, videos: 5_810_000, avgViews: 3101 });
    expect(items[1].heatText).toBe("热度值：2434.2万");
    expect(items[1].competition).toBeUndefined();
    expect(items[0].url).toContain("douyin.com/search/");
  });

  it("返回完整协议结果，标注热点宝来源", () => {
    page();
    const task = { protocolVersion: HOT_SIGNAL_VERSION, requestId: "hot_test", platform: "douyin" } as const;
    const result = readDouyinHot(document, "https://douhot.douyin.com/square/hotspot?active_tab=hotspot_all", task);
    expect(result).toMatchObject({ platform: "douyin", sourceName: "抖音热点宝 · 话题榜", adapterVersion: "douyin-douhot-4", loginState: "logged-in" });
    expect(result.items.length).toBeGreaterThanOrEqual(3);
  });

  it("重复话题只保留第一次，忽略「更多」占位行", () => {
    page([
      "话题榜", "立冬", "热度值：4068.9万", "播放量：180.2亿｜视频量：581万｜稿均播放量：3,101",
      "立冬", "热度值：4068.9万", "播放量：180.2亿｜视频量：581万｜稿均播放量：3,101",
      "灭霸", "热度值：2434.2万",
      "后会友期", "热度值：2077.9万",
      "更多飙升话题",
      "热度飙升的话题榜",
    ].join("\n"));
    const items = readDouyinHotspotItems(document);
    expect(items.map(item => item.title)).toEqual(["立冬", "灭霸", "后会友期"]);
    expect(items[0].competition).toEqual({ views: 18_020_000_000, videos: 5_810_000, avgViews: 3101 });
  });

  it("没有话题榜区块或条目不足时抛错，交给公开榜兜底", () => {
    page("我的数据\n播放量\n0", "抖音热点宝 - 我的抖音热点");
    expect(() => readDouyinHotspotItems(document)).toThrow("话题榜");
    page("话题榜\n立冬\n热度值：4068.9万\n灭霸\n热度值：2434.2万");
    expect(() => readDouyinHotspotItems(document)).toThrow("足够");
  });
});
