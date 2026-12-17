import { passthroughEditorialReview } from "../engine/editorialReview.testSupport";
import { describe, expect, it } from "vitest";
import { generateVariants } from "../engine/generate";
import { reviseVariant } from "../engine/revise";
import type { LLMProvider, LLMRequest } from "../providers/types";
import type { Channel, ContentVariant, PlanTask, Profile, Strategy } from "../types";

const profile = {
  kind: "product", name: "整理工具", problem: "记录难找", targetUsers: "自由职业者",
  scenarios: "每周复盘", differentiation: "按项目归档",
} as Profile;
const strategy = { kind: "product", positioning: "轻量记录", sellingPoints: ["快速检索"] } as Strategy;

function captureProvider(reply: unknown) {
  let system = "";
  const provider: LLMProvider = {
    name: "test",
    async complete(request: LLMRequest) {
      const review = passthroughEditorialReview(request);
      if (review) return review;
      system = request.messages[0]?.content ?? "";
      return { content: JSON.stringify(reply), toolCalls: [], finishReason: "stop" };
    },
  };
  return { provider, system: () => system };
}

describe("Gravity 文案 Skill 接入", () => {
  it("小红书生成及改稿均带入标题硬限制和超长改写规则", async () => {
    const reply = { title: "让创业计划书变成方案和PPT", body: "具体过程", hashtags: [] };
    const generated = captureProvider({ variants: [reply] });
    const task = { topic: "创业计划书躺在文件夹里很久，我让它自己长出了方案和PPT", channel: "xiaohongshu", format: "note" } as PlanTask;
    const result = await generateVariants(generated.provider, profile, strategy, task, []);
    const revised = captureProvider(reply);
    await reviseVariant(revised.provider, { channel: "xiaohongshu", variant: result.variants[0]!, instruction: "修改正文" });
    for (const prompt of [generated.system(), revised.system()]) {
      expect(prompt).toContain("发布标题（title）不超过 20 字");
      expect(prompt).toContain("不能只数汉字");
      expect(prompt).toContain("不机械截断");
      expect(prompt).toContain("即使用户只要求改正文");
    }
    expect(revised.system()).toContain("原文违反渠道硬性发布限制时须修正");
  });

  it("知乎生成和改稿均清理小标题符号及多余空行", async () => {
    const body = "## 方法\n\n正文说明。\n\n[素材:步骤图]\n\n\n## 边界\n\n限制说明。";
    const expected = "方法\n正文说明。\n[素材:步骤图]\n\n边界\n限制说明。";
    const generated = captureProvider({ variants: [{ title: "标题", body, hashtags: [] }] });
    const task = { topic: "记录整理", channel: "zhihu", format: "article", goal: "介绍方法" } as PlanTask;
    const result = await generateVariants(generated.provider, profile, strategy, task, []);
    expect(result.variants[0]!.body).toBe(expected);
    const revised = captureProvider({ title: "标题", body, hashtags: [] });
    expect((await reviseVariant(revised.provider, { channel: "zhihu", variant: result.variants[0]!, instruction: "说明步骤" })).body).toBe(expected);
  });

  it.each([
    ["xiaohongshu", "小红书图文笔记"],
    ["zhihu", "知乎专栏长文"],
    ["douyin", "抖音视觉内容"],
    ["bilibili", "B站视频脚本"],
  ] as const)("%s 生成时加载平台规则", async (channel, heading) => {
    const { provider, system } = captureProvider({ variants: [{ title: "标题", body: channel === "douyin" ? "" : "正文", hashtags: [], ...(channel === "douyin" ? { mediaKind: "video", mediaPlan: ["展示记录整理的场景", "近景展示按项目归档"] } : {}) }] });
    const task = { topic: "记录整理", channel, format: channel === "xiaohongshu" ? "note" : channel === "zhihu" ? "article" : "video_script", goal: "介绍方法" } as PlanTask;
    await generateVariants(provider, profile, strategy, task, []);
    expect(system()).toContain("Gravity 文案 Skill");
    expect(system()).toContain(heading);
    expect(system()).toContain("没有证据的亲身经历");
    expect(system()).toContain("产品如何操作 → 能得到什么实际产出");
    expect(system()).toContain("不虚构操作步骤");
    expect(system()).toContain("末尾才附带产品介绍");
    expect(system()).toContain("品牌建设、纯知识分享");
  });

  it("改稿时也加载对应平台规则", async () => {
    const { provider, system } = captureProvider({ title: "新标题", body: "新正文", hashtags: [] });
    const variant = { id: "v1", title: "旧标题", body: "旧正文", hashtags: [] } as ContentVariant;
    await reviseVariant(provider, { channel: "bilibili" as Channel, variant, instruction: "调整开头" });
    expect(system()).toContain("Gravity 文案 Skill");
    expect(system()).toContain("B站视频脚本");
    expect(system()).not.toContain("抖音短视频脚本");
    expect(system()).toContain("改稿保留这种联系");
    expect(system()).toContain("内部创作或审核备注");
    expect(system()).toContain("不能冒充亲测或已生成结果");
  });

  it("无模型时抖音仍能得到待补素材的脚本", async () => {
    const mock = { name: "mock" } as LLMProvider;
    const task = { topic: "记录整理", channel: "douyin", format: "video_script", goal: "介绍方法" } as PlanTask;
    const result = await generateVariants(mock, profile, strategy, task, []);
    expect(result.variants[0].body).toBe("");
    expect(result.variants[0].mediaKind).toBe("video");
    expect(result.variants[0].mediaPlan?.join("\n")).toContain("[素材:");
  });
});
