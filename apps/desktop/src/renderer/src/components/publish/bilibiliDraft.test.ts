import { expect, it } from "vitest";
import type { Asset } from "@gravity/core";
import { bilibiliCategory, bilibiliDeclaration, bilibiliDescription } from "./bilibiliDraft";

it("extracts only the opening narration rather than promising the full script", () => {
  expect(bilibiliDescription('[00:00-00:15] 画面:文档。口播:选型先排约束。\n[00:15-01:20] 画面:清单。口播:后续内容。'))
    .toBe("选型先排约束。");
  expect(bilibiliDescription('【封面】技术选型\n画面:后台界面。[素材:待补]')).toBe("");
  expect(bilibiliDescription('已有简介')).toBe('已有简介');
});

it("recommends tech for the user's topic, leaves ambiguous and unknown topics for review", () => {
  expect(bilibiliCategory({ title: '项目技术选型全过程:后台/小程序/部署怎么定', hashtags: [] })).toBe('科技数码');
  expect(bilibiliCategory({ title: '今天聊聊', hashtags: [] })).toBe('');
  expect(bilibiliCategory({ title: '大模型与软件开发', hashtags: [] })).toBe('');
});

it("uses asset provenance, never infers an AI declaration from the video's topic", () => {
  expect(bilibiliDeclaration({ type: 'video', kind: 'generated' } as Asset)).toBe('含AI生成内容');
  expect(bilibiliDeclaration({ type: 'video', title: '人工智能教程', source: 'user' } as Asset)).toBe('');
  expect(bilibiliDeclaration()).toBe('');
});
