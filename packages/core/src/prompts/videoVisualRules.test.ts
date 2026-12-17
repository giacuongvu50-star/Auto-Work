import { describe, expect, it } from "vitest";
import { prepareVideoVisualPrompt, VIDEO_VISUAL_RULES } from "./videoVisualRules";
import { DOUYIN_VIDEO_SYSTEM_PROMPT, VIDEO_SYSTEM_PROMPT, videoPromptTemplate } from "./videoPromptTemplate";
import type { PlanTask, Profile } from "../types";

describe("video visual text handling", () => {
  it.each([
    "工程师敲下回车，镜头推向显示代码的终端",
    "展示写着部署上线的流程图",
    "一只猫走过窗台",
  ])("manual prompts retain the scene and request an unreadable visual layer: %s", (scene) => {
    const prepared = prepareVideoVisualPrompt(scene);
    expect(prepared).toContain(scene);
    expect(prepared).toContain("保持不可读");
    expect(prepared).toContain("字幕、标题、代码和数据留给后期叠加");
    expect(prepareVideoVisualPrompt(prepared)).toBe(prepared);
  });

  it("both channels and the fallback share the same text rules", () => {
    expect(VIDEO_SYSTEM_PROMPT).toContain(VIDEO_VISUAL_RULES);
    expect(DOUYIN_VIDEO_SYSTEM_PROMPT).toContain(VIDEO_VISUAL_RULES);
    const task = { channel: "bilibili", topic: "部署上线", format: "video_script" } as PlanTask;
    const profile = { kind: "personal", name: "工程师" } as Profile;
    expect(videoPromptTemplate(task, profile)).toContain(VIDEO_VISUAL_RULES);
    expect(videoPromptTemplate.mockRun(task, profile)).toContain(VIDEO_VISUAL_RULES);
  });
});
