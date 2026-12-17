import { describe, expect, it } from "vitest";
import { parseManualComments } from "./comments-import";

/**
 * 手动录入解析器(过渡入口,见 docs/28 §4)。
 *
 * 这个函数存在的意义是**可预测**:它不猜结构,只按明说的规则拆。所以测试重点
 * 全在「什么情况下坚决不拆」—— 猜错比不猜更糟(正文被吃掉一半,用户还看不出来)。
 */
describe("parseManualComments", () => {
  it("一行一条,空行与纯空白跳过", () => {
    const r = parseManualComments("第一条\n\n   \n第二条\n");
    expect(r.map((x) => x.content)).toEqual(["第一条", "第二条"]);
    expect(r.every((x) => x.authorName === undefined)).toBe(true);
  });

  it("每行 trim:前后空白不进库", () => {
    const r = parseManualComments("   有缩进的评论   ");
    expect(r[0].content).toBe("有缩进的评论");
  });

  it("显式标昵称:`昵称|内容` 才拆", () => {
    const r = parseManualComments("小王|这个真好用");
    expect(r[0]).toEqual({ authorName: "小王", content: "这个真好用" });
  });

  it("**不用冒号拆** —— 正文自带冒号是常态,拆了就会吃掉前半句", () => {
    const r = parseManualComments("问一下:这个多少钱");
    expect(r[0].authorName).toBeUndefined();
    expect(r[0].content).toBe("问一下:这个多少钱");
  });

  it("竖线在正文里(前段超过昵称长度)→ 整行当正文", () => {
    const long = "这是一句很长的正文它明显不像昵称它超过了二十四个字|后面还有内容";
    const r = parseManualComments(long);
    expect(r[0].authorName).toBeUndefined();
    expect(r[0].content).toBe(long);
  });

  it("竖线后为空 → 整行当正文(只是正文里有个竖线)", () => {
    const r = parseManualComments("正文里有个竖线|");
    expect(r[0].authorName).toBeUndefined();
    expect(r[0].content).toBe("正文里有个竖线|");
  });

  it("竖线开头 → 整行当正文(前面没有昵称)", () => {
    const r = parseManualComments("|开头就是竖线");
    expect(r[0].authorName).toBeUndefined();
    expect(r[0].content).toBe("|开头就是竖线");
  });

  it("昵称与内容都 trim", () => {
    const r = parseManualComments("  小王  |  内容  ");
    expect(r[0]).toEqual({ authorName: "小王", content: "内容" });
  });

  it("超长正文被截断(防止误粘整篇文档撑爆库)", () => {
    const r = parseManualComments("啊".repeat(3000));
    expect(r[0].content.length).toBe(1000);
  });

  it("空输入 → 空数组(不是一条空评论)", () => {
    expect(parseManualComments("")).toEqual([]);
    expect(parseManualComments("\n\n  \n")).toEqual([]);
  });
});
