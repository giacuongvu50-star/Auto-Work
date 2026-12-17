import { expect, it } from "vitest";
import { insertHeading, insertNumberedItem } from "./draftFormatting";

it("连续添加列表项从 1 递增，不重复编号", () => {
  let body = "正文";
  for (let number = 1; number <= 12; number++) {
    const next = insertNumberedItem(body, { start: body.length, end: body.length });
    expect(next.number).toBe(number); body = next.body;
  }
  expect(body).toContain("\n10. \n11. \n12. ");
});
it("延续当前列表，普通段落之后开启新的列表", () => {
  const list = "1. 准备\n2. 检查\n";
  expect(insertNumberedItem(list, { start: list.length, end: list.length }).number).toBe(3);
  const body = list + "下一部分";
  expect(insertNumberedItem(body, { start: body.length, end: body.length }).number).toBe(1);
});
it("在光标处插入小标题并保持后文，选中文本可转换为标题", () => {
  expect(insertHeading("前文后文", { start: 2, end: 2 }, "新小标题").body).toBe("前文\n## 新小标题\n后文");
  expect(insertHeading("前文\n已有标题\n后文", { start: 3, end: 7 }, "已有标题").body).toBe("前文\n## 已有标题\n后文");
});
