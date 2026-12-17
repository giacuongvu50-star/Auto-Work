import { expect, it } from "vitest";
import { formatZhihuBody } from "./zhihu-body";

it("小标题后直接换行写正文，素材后只空一行", () => {
  const raw = "## 第一步\r\n\r\n\r\n正文说明。\r\n\r\n[素材：步骤图]\r\n\r\n\r\n### 第二步\r\n\r\n  下一段正文。\r\n\r\n（[素材：]）";
  const expected = "第一步\n正文说明。\n[素材：步骤图]\n\n第二步\n  下一段正文。\n（[素材：]）";
  expect(formatZhihuBody(raw)).toBe(expected);
  expect(formatZhihuBody(expected)).toBe(expected);
});

it("旧稿纯文本小标题后也不留空行，正文段落保留单空行", () => {
  expect(formatZhihuBody("方法与证据\n\n这是一段完整的正文。\n\n\n这是另一段正文。\n\n[素材:截图]\n\n结论\n\n适用范围有限。"))
    .toBe("方法与证据\n这是一段完整的正文。\n\n这是另一段正文。\n[素材:截图]\n\n结论\n适用范围有限。");
});

it("正文里的井号、网址和素材顺序不被改写", () => {
  const raw = "正文提到 C# 和 https://example.com/#section。\n[素材:图一]\n\n另一段正文。\n[素材:图二]";
  expect(formatZhihuBody(raw)).toBe(raw);
});

it("兼容无空格的 Markdown 标题及带冒号的纯文本小标题", () => {
  expect(formatZhihuBody("##方法\n\n正文说明。\n\n适用边界：\n\n仅供参考。"))
    .toBe("方法\n正文说明。\n\n适用边界：\n仅供参考。");
});

it("一处素材标记列出两张图片文件名时拆成两个选图位置", () => {
  const raw = "前后对比：\n[素材:修前.jpg、修完.JPG]\n说明。\n[素材：场景图.png，细节图.webp]";
  const expected = "前后对比：\n[素材:修前.jpg]\n[素材:修完.JPG]\n\n说明。\n[素材：场景图.png]\n[素材：细节图.webp]";
  expect(formatZhihuBody(raw)).toBe(expected);
  expect(formatZhihuBody(expected)).toBe(expected);
  expect(formatZhihuBody("[素材:界面截图、结果对比]")).toBe("[素材:界面截图、结果对比]");
});
