/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { copywritingSkillPrompt } from "./copywritingSkill";
import { GRAVITY_COPYWRITING_SKILL_SOURCE } from "./gravity-copywriting/skillContent.generated";
import { readFileSync } from "node:fs";
import type { Channel } from "../types";

describe("Gravity 文案 Skill 的渠道路由", () => {
  it("打包内容与 SKILL.md 一致", () => {
    const file = new URL("./gravity-copywriting/SKILL.md", import.meta.url);
    expect(GRAVITY_COPYWRITING_SKILL_SOURCE).toBe(readFileSync(file, "utf8"));
  });
  const cases: Array<[Channel, string, string]> = [
    ["xiaohongshu", "小红书图文笔记", "只有资料支持时才写第一人称亲身体验"],
    ["zhihu", "知乎专栏长文", "解释推理和适用条件"],
    ["bilibili", "B站视频脚本", "每段说明观众看见什么、听见什么"],
    ["douyin", "抖音视觉内容", "画面是内容主体"],
  ];

  it.each(cases)("%s 加载对应的平台写法和共同事实边界", (channel, heading, detail) => {
    const prompt = copywritingSkillPrompt(channel);
    expect(prompt).toContain(heading);
    expect(prompt).toContain(detail);
    expect(prompt).toContain("没有证据的亲身经历");
    if (channel === "zhihu") expect(prompt).toContain("[素材:需要的图片]");
    if (channel === "xiaohongshu") expect(prompt).toContain("图片只写在 `coverIdea`");
    for (const [, otherHeading] of cases) {
      if (otherHeading !== heading) expect(prompt).not.toContain(otherHeading);
    }
  });
});
