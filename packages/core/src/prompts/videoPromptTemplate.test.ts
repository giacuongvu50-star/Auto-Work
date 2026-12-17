import { describe, expect, it } from "vitest";
import type { PlanTask, Profile } from "../types";
import { VIDEO_SYSTEM_PROMPT, videoPromptTemplate } from "./videoPromptTemplate";

/**
 * §3 M2 段:video prompt 模板门禁测试。
 *
 * 与 imagePromptTemplate.test.ts 镜像,覆盖 video 模板拼装规则 + mockRun 兜底。
 * 改动这两个模板的拼装规则 = 改 LLM 输入,得显式 review。
 */

function makeTask(overrides: Partial<PlanTask> = {}): PlanTask {
  return {
    id: "t1",
    planId: "p1",
    date: "2026-09-04",
    channel: "douyin",
    topic: "新品开箱",
    angle: "用户惊喜瞬间",
    format: "video_script",
    goal: "曝光涨粉",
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

describe("videoPromptTemplate(user prompt 给 LLM)", () => {
  it("默认模型的抖音 prompt 使用 9:16 竖屏", () => {
    const out = videoPromptTemplate(makeTask({ channel: "douyin" }), makeProfile());
    expect(out).toContain("抖音 9:16 竖屏");
    expect(out).not.toContain("横屏构图");
    expect(out).not.toContain("6 秒"); // 实际时长由视频生成器的选项决定
    expect(videoPromptTemplate.mockRun(makeTask({ channel: "douyin" }), makeProfile())).toContain("少口播或无口播");
  });
  it("必含 task.topic 和 task.channel(原始 enum 值)", () => {
    const out = videoPromptTemplate(makeTask(), makeProfile());
    expect(out).toContain("新品开箱");
    expect(out).toContain("发布渠道:douyin");
  });

  it("有 angle / goal / profile.name 时分别拼接「切入角度」「表达目标」「产品名」", () => {
    const out = videoPromptTemplate(makeTask(), makeProfile());
    expect(out).toContain("切入角度:用户惊喜瞬间");
    expect(out).toContain("表达目标:曝光涨粉");
    expect(out).toContain("产品名:重力 Gravity");
  });

  it("缺 angle / goal / profile.name 时不抛(空字符串路径)", () => {
    const out = videoPromptTemplate(
      makeTask({ angle: undefined, goal: "" }),
      makeProfile({ name: "" }),
    );
    expect(out).toContain("新品开箱");
    expect(out).not.toContain("切入角度:");
    expect(out).not.toContain("表达目标:");
    expect(out).not.toContain("产品名:");
  });

  it("video system prompt 描述连续动作，时长由生成器决定", () => {
    expect(VIDEO_SYSTEM_PROMPT).toContain("一个可见动作");
    expect(VIDEO_SYSTEM_PROMPT).toContain("时长控制动作量");
    expect(VIDEO_SYSTEM_PROMPT).toContain("连续性");
    expect(VIDEO_SYSTEM_PROMPT).toContain("不要加引号");
  });

  it("按实际模型画幅和时长规划单条短视频", () => {
    const options = { durationSec: 6, modelId: "MiniMax-Hailuo-2.3" as const };
    const input = videoPromptTemplate(makeTask(), makeProfile(), options);
    expect(input).toContain("抖音 横屏构图");
    expect(input).toContain("生成器时长:6 秒");
    expect(input).toContain("只安排一个主要动作");
    const fallback = videoPromptTemplate.mockRun(makeTask(), makeProfile(), options);
    expect(fallback).toContain("时长 6 秒");
    expect(fallback).toContain("横屏构图");
    expect(fallback).not.toContain("9:16");
  });

  it("仅 H3 的抖音 prompt 使用 9:16 竖屏", () => {
    const options = { modelId: "MiniMax-H3" as const };
    expect(videoPromptTemplate(makeTask(), makeProfile(), options)).toContain("9:16 竖屏");
    expect(videoPromptTemplate.mockRun(makeTask(), makeProfile(), options)).toContain("9:16 竖屏");
  });
});

describe("videoPromptTemplate.mockRun(无 BYOK key 走这条)", () => {
  it("输出含 task.topic", () => {
    const out = videoPromptTemplate.mockRun(makeTask(), makeProfile());
    expect(out).toContain("新品开箱");
  });

  it("渠道用中文 label,不露原始枚举(这段会直接进用户的 prompt 输入框)", () => {
    const out = videoPromptTemplate.mockRun(makeTask(), makeProfile());
    expect(out).toContain("抖音");
    expect(out).not.toContain("douyin");
    const bili = videoPromptTemplate.mockRun(makeTask({ channel: "bilibili" }), makeProfile());
    expect(bili).toContain("B站");
    expect(bili).not.toContain("bilibili");
  });

  it("有 angle 时拼接,无 angle 时不出现「,,」", () => {
    const withAngle = videoPromptTemplate.mockRun(makeTask(), makeProfile());
    expect(withAngle).toContain("用户惊喜瞬间");
    const noAngle = videoPromptTemplate.mockRun(makeTask({ angle: undefined }), makeProfile());
    expect(noAngle).not.toContain(",,");
  });

  it("有 profile.name 时拼接,无 name 时不出现「,,」", () => {
    const withName = videoPromptTemplate.mockRun(makeTask(), makeProfile());
    expect(withName).toContain("重力 Gravity");
    const noName = videoPromptTemplate.mockRun(makeTask(), makeProfile({ name: "" }));
    expect(noName).not.toContain(",,");
  });

  it("边界:angle=undefined + profile.name=\"\" 不抛", () => {
    expect(() =>
      videoPromptTemplate.mockRun(
        makeTask({ angle: undefined }),
        makeProfile({ name: "" }),
      ),
    ).not.toThrow();
  });
});


it('保留非写实方案，并给动作起止状态留出描述空间',()=>{
 const prompt=videoPromptTemplate(makeTask(),makeProfile(),{sourceText:'水彩小鸟从枝头飞向花朵',durationSec:6});
 expect(prompt).toContain('水彩小鸟');
 expect(prompt).toContain('180~320');
 expect(prompt).not.toContain('写实风格');
 expect(VIDEO_SYSTEM_PROMPT).toContain('起始状态');
 expect(VIDEO_SYSTEM_PROMPT).toContain('动作后的状态');
 expect(VIDEO_SYSTEM_PROMPT).toContain('固定镜头也可以');
});
