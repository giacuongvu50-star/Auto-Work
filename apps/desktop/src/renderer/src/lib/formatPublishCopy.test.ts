import { describe, expect, it } from "vitest";
import { formatPublishCopy, normalizeHashtags } from "./formatPublishCopy";

describe("formatPublishCopy", () => {
  it("按标题、正文、去重话题标签拼装可直接发帖的文案", () => {
    const result = formatPublishCopy({
      title: "  早晨一杯手冲，拯救低能量开局  ",
      body: "今天试了新的中浅烘豆子，柑橘香气很明显。\n\n适合通勤前 3 分钟搞定。",
      hashtags: ["咖啡日常", "#手冲咖啡", "  ##咖啡日常  ", ""],
    });
    expect(result).toBe(
      "早晨一杯手冲，拯救低能量开局\n\n今天试了新的中浅烘豆子，柑橘香气很明显。\n\n适合通勤前 3 分钟搞定。\n\n#咖啡日常 #手冲咖啡",
    );
  });

  it("正文未包含 UTM 链接时自动附带，已包含时不重复拼接", () => {
    const withUtm = formatPublishCopy({
      title: "产品体验",
      body: "实测续航 12 小时",
      utmLink: "https://example.com/?utm_source=xhs",
      hashtags: ["好物推荐"],
    });
    expect(withUtm).toContain("https://example.com/?utm_source=xhs");

    const alreadyIncluded = formatPublishCopy({
      title: "产品体验",
      body: "详情见 https://example.com/?utm_source=xhs",
      utmLink: "https://example.com/?utm_source=xhs",
    });
    expect(alreadyIncluded.match(/example\.com/g)?.length).toBe(1);
  });

  it("忽略空字段并支持大小写不敏感的标签去重", () => {
    expect(normalizeHashtags(["AI", "#ai", "##Ai ", "  "])).toEqual(["#AI"]);
    expect(formatPublishCopy({ title: "", body: "   ", hashtags: [] })).toBe("");
  });
});
