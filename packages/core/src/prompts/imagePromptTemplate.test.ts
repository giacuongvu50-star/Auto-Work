import { describe, expect, it } from "vitest";
import type { PlanTask, Profile } from "../types";
import { IMAGE_SYSTEM_PROMPT, imagePromptTemplate } from "./imagePromptTemplate";

/**
 * §3 M2 段:image prompt 模板门禁测试。
 *
 * imagePromptTemplate 给 LLM 用的 user prompt,要求:
 *   - 必含 task.topic + task.channel
 *   - 条件含 task.angle / task.goal / profile.name(各自独立拼接)
 *   - mockRun 无 BYOK key 走的兜底,要短、可读、含 task.topic,渠道用中文 label
 *
 * 这些是主进程 plan:generate-prompt 实际拼装规则的回归门禁 —— 改模板 = 改
 * LLM 输入,得显式 review。
 */

function makeTask(overrides: Partial<PlanTask> = {}): PlanTask {
  return {
    id: "t1",
    planId: "p1",
    date: "2026-09-04",
    channel: "xiaohongshu",
    topic: "秋季新品上市",
    angle: "用户痛点切入",
    format: "note",
    goal: "种草转化",
    status: "todo",
    ...overrides,
  };
}

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    kind: "product",
    id: "pr1",
    name: "重力 Gravity",
    problem: "用户痛点",
    targetUsers: "个人开发者",
    scenarios: "工作流",
    differentiation: "AI 辅助",
    pricing: "免费",
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  } as Profile;
}

describe("imagePromptTemplate(user prompt 给 LLM)", () => {
  it("抖音生成多图中的单张竖版画面", () => {
    expect(imagePromptTemplate(makeTask({ channel: "douyin" }), makeProfile())).toContain("抖音多图中的一张画面");
    expect(imagePromptTemplate(makeTask({ channel: "douyin" }), makeProfile())).toContain("9:16 竖版");
    expect(imagePromptTemplate.mockRun(makeTask({ channel: "douyin" }), makeProfile())).toContain("水印");
  });
  it("必含 task.topic 和 task.channel(原始 enum 值,非本地化 label)", () => {
    const out = imagePromptTemplate(makeTask(), makeProfile());
    expect(out).toContain("秋季新品上市");
    expect(out).toContain("发布渠道:xiaohongshu");
  });

  it("有 angle / goal / profile.name 时分别拼接「切入角度」「表达目标」「产品名」", () => {
    const out = imagePromptTemplate(makeTask(), makeProfile());
    expect(out).toContain("切入角度:用户痛点切入");
    expect(out).toContain("表达目标:种草转化");
    expect(out).toContain("产品名:重力 Gravity");
  });

  it("缺 angle / goal / profile.name 时不抛(空字符串路径)", () => {
    const out = imagePromptTemplate(
      makeTask({ angle: undefined, goal: "" }),
      makeProfile({ name: "" }),
    );
    expect(out).toContain("秋季新品上市");
    expect(out).not.toContain("切入角度:");
    expect(out).not.toContain("表达目标:");
    expect(out).not.toContain("产品名:");
  });

  it("个人档案不会被误写成产品名", () => {
    const out = imagePromptTemplate(makeTask(), { ...makeProfile(), kind: "personal", name: "阿明" } as Profile);
    expect(out).toContain("账号名:阿明");
    expect(out).not.toContain("产品名:阿明");
  });

  it("所选画风进入模型输入和无模型兜底，不与写实要求冲突", () => {
    const input = imagePromptTemplate(makeTask(), makeProfile(), "水彩");
    expect(input).toContain("已选图片画风:水彩");
    expect(input).not.toContain("写实风格");
    const fallback = imagePromptTemplate.mockRun(makeTask(), makeProfile(), "水彩");
    expect(fallback).toContain("水彩画风");
    expect(fallback).not.toContain("写实画面");
  });

  it("system prompt 是中文 + 直说「不要加引号」", () => {
    // 防有人误改成英文 prompt,跟 IMAGE_SYSTEM_PROMPT 一致性门禁
    expect(IMAGE_SYSTEM_PROMPT).toMatch(/[一-龥]/);
    expect(IMAGE_SYSTEM_PROMPT).toContain("只输出 JSON 对象");
  });
});

describe("imagePromptTemplate.mockRun(无 BYOK key 走这条)", () => {
  it("输出含 task.topic", () => {
    const out = imagePromptTemplate.mockRun(makeTask(), makeProfile());
    expect(out).toContain("秋季新品上市");
  });

  it("渠道用中文 label,不露原始枚举(这段会直接进用户的 prompt 输入框)", () => {
    const out = imagePromptTemplate.mockRun(makeTask(), makeProfile());
    expect(out).toContain("小红书");
    expect(out).not.toContain("xiaohongshu");
    const douyin = imagePromptTemplate.mockRun(makeTask({ channel: "douyin" }), makeProfile());
    expect(douyin).toContain("抖音");
    expect(douyin).not.toContain("douyin");
  });

  it("有 angle 时拼接,无 angle 时不出现「,,」", () => {
    const withAngle = imagePromptTemplate.mockRun(makeTask(), makeProfile());
    expect(withAngle).toContain("秋季新品上市");
    const noAngle = imagePromptTemplate.mockRun(makeTask({ angle: undefined }), makeProfile());
    expect(noAngle).not.toContain(",,");
  });

  it("有 profile.name 时拼接,无 name 时不出现「,,」", () => {
    const withName = imagePromptTemplate.mockRun(makeTask(), makeProfile());
    expect(withName).toContain("秋季新品上市");
    const noName = imagePromptTemplate.mockRun(makeTask(), makeProfile({ name: "" }));
    expect(noName).not.toContain(",,");
  });

  it("边界:angle=undefined + profile.name=\"\" 不抛", () => {
    expect(() =>
      imagePromptTemplate.mockRun(
        makeTask({ angle: undefined }),
        makeProfile({ name: "" }),
      ),
    ).not.toThrow();
  });
});


it("费用、部署、发布以软件需求与业务步骤解释观点，允许必要文字标签",()=>{
 for(const topic of ["做一个小程序到底多少钱","本地部署到服务器","上线前后对比"]){
  const text=imagePromptTemplate(makeTask({topic}),makeProfile(),undefined,"架构、接口、资质、备份、维护都影响工作量。");
  expect(text).toContain(topic);
  expect(text).toContain("提炼一个核心观点");
  expect(text).toContain("必须保留实际讨论对象");
 }
 expect(IMAGE_SYSTEM_PROMPT).toContain("准确文字、代码和数字放 card");
 expect(IMAGE_SYSTEM_PROMPT).toContain("价格、身份、案例和产品功能不得虚构");
});
it("小程序开发费用不能变成手机商品广告",()=>{
 expect(IMAGE_SYSTEM_PROMPT).toContain("不用手机硬件售价、硬币堆");
 expect(IMAGE_SYSTEM_PROMPT).toContain("用需求范围、功能、接口和维护体现工作量");
 const fallback=imagePromptTemplate.mockRun(makeTask({topic:"做一个小程序到底多少钱"}),makeProfile());
 expect(fallback).toContain("需求范围决定开发费用");
 expect(fallback).not.toMatch(/两台手机|金属圆片/);
});


it("非软件任务的中间页不再套用开发成本或维护场景", () => {
  const task = makeTask({topic:"咖啡萃取的九个变量",angle:"控制水温与研磨度"});
  for (let index=1; index<8; index++) {
    const prompt=imagePromptTemplate(task,makeProfile(),"水彩","水温与研磨度影响萃取。",{index,count:9});
    const role=prompt.split("当前职责：")[1].split("整组保持")[0];
    expect(role).toContain(`第 ${index} 个`);
    expect(role).not.toMatch(/接口集成|开发与维护|undefined/);
  }
  const fallback=imagePromptTemplate.mockRun(task,makeProfile(),"水彩");
  expect(fallback).not.toContain("深紫、橙色与米白");
});
