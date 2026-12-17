import { expect, it } from "vitest";
import { imageObjectCounts, prepareImageVisualPrompt, assertImageCountsPreserved } from "./imageVisualConstraints";
import { IMAGE_SYSTEM_PROMPT, DOUYIN_IMAGE_SYSTEM_PROMPT } from "./imagePromptTemplate";
it("准确提取物体数量，不把否定约束当成画面内容",()=>{
 expect(imageObjectCounts("三张颜色不同的卡片，2台同样大小的电脑。不要五张便签。")).toEqual([{count:3,object:"卡片"},{count:2,object:"电脑"}]);
 const prompt=prepareImageVisualPrompt("桌上恰好三张颜色不同的卡片");
 expect(prompt).toContain("卡片恰好 3 个");
 expect(prompt).toContain("英文、字母、数字、乱码");
 expect(prompt).toContain("不得自行增减数量");
});
it("规划与实际生图均约束左右臂连接，不改变用户的动作或静物构思",()=>{
 const scene="一位开发者用右手在白板前持笔，左手自然下垂";
 const result=prepareImageVisualPrompt(scene);
 expect(result.startsWith(scene)).toBe(true);
 for(const prompt of [result]){
  expect(prompt).toContain("不能把左臂接成右手");
  expect(prompt).toContain("完整可见的手应有五根手指");
  expect(prompt).toContain("遮挡的手指不强行露出");
  expect(prompt).toContain("若原构思没有人物，不添加人物或手");
 }
 for(const prompt of [IMAGE_SYSTEM_PROMPT,DOUYIN_IMAGE_SYSTEM_PROMPT]) expect(prompt).toContain("手不入镜时不写完整手部解剖要求");
 expect(prepareImageVisualPrompt("桌上三张卡片")).toContain("卡片恰好 3 个");
});
it("改写必须保留准确数量；丢失、增加和自相矛盾均不接受",()=>{
 expect(()=>assertImageCountsPreserved("三张卡片","三张分离的卡片，清晰轮廓")).not.toThrow();
 for(const expanded of ["五张卡片","一些卡片","三张卡片加两张卡片"]){expect(()=>assertImageCountsPreserved("三张卡片",expanded)).toThrow(/数量/);}
});
