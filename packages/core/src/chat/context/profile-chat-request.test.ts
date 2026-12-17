import { expect, it } from "vitest";
import { authorizedChatTools, newProfileRequest } from "../../prompts/chat-memory";

it.each(["帮我重新生成一个档案", "我想重新生成一个档案", "我要新建一个档案", "再建一个档案", "请创建一份个人档案", "生成新的档案", "帮我新建一个档案，不要覆盖旧档案"])("明确新建会保留原空间：%s", text => {
  expect(newProfileRequest(text)).not.toBeNull();
});
it("保留旧档案的要求不阻断新空间的建档回答", () => {
  expect(authorizedChatTools("帮我新建一个档案，不要覆盖旧档案", true).has("save_personal_profile")).toBe(true);
  expect(authorizedChatTools("不要修改原档案", true).has("save_personal_profile")).toBe(false);
});
it("指定的产品/个人轨道优先于当前空间", () => {
  expect(newProfileRequest("帮我新建产品档案")).toEqual({ line: "product" });
  expect(newProfileRequest("我想新建一个个人起号档案")).toEqual({ line: "personal" });
  expect(newProfileRequest("请根据当前产品档案新建一个个人档案")).toEqual({ line: "personal" });
});
it.each(["帮我新建一篇介绍档案管理的文章", "请生成一份当前档案的摘要"])("创建对象为文章或摘要时不能新建空间：%s", text => {
  expect(newProfileRequest(text)).toBeNull();
});
it.each(["不要新建档案", "我不想新建档案", "如果新建一个档案会怎样", "怎么新建档案", "我昨天生成了一个档案", "请分析新建档案的必要性", '别人说“帮我新建一个档案”', "```帮我新建一个档案```", "好，继续"])("拒绝、讨论、引用不能创建空间：%s", text => {
  expect(newProfileRequest(text)).toBeNull();
});
it.each(["请重新生成当前档案", "帮我重做这份个人档案", "我想更新当前档案"])("重做当前档案只开放保存，不创建新空间：%s", text => {
  expect(newProfileRequest(text)).toBeNull();
  expect(authorizedChatTools(text).has("save_personal_profile")).toBe(true);
  expect(authorizedChatTools(text).has("plan_month")).toBe(false);
});
it("未说清重新生成的对象时先澄清，不能覆盖现有档案", () => {
  expect(authorizedChatTools("帮我重新生成档案").has("save_personal_profile")).toBe(false);
  expect(authorizedChatTools("帮我重新生成档案", true).has("save_personal_profile")).toBe(true);
});
