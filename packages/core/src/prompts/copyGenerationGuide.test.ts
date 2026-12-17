import { expect, it } from "vitest";
import { buildCopyGenerationInstruction } from "./copyGenerationGuide";
it("未选择不注入默认风格；无效选项被忽略", () => {
  expect(buildCopyGenerationInstruction("", "", "")).toBe("");
  expect(buildCopyGenerationInstruction("unknown", "unknown", "  ")).toBe("");
});
it("体验和成果保留证据要求，补充输入不突破硬限制", () => {
  expect(buildCopyGenerationInstruction("experience", "", "")).toContain("不编造故事");
  expect(buildCopyGenerationInstruction("result", "", "")).toContain("不虚构对比数据");
  expect(buildCopyGenerationInstruction("introduce", "short", "详细一点")).toContain("以此为准");
  expect(buildCopyGenerationInstruction("introduce", "short", "详细一点")).toContain("平台硬性限制");
});

it('视频可选要求用镜头和秒数，不套产品用途及文章字数',()=>{
 const instruction=buildCopyGenerationInstruction('daily','short','','video');expect(instruction).toContain('生活场景');expect(instruction).toContain('15—30秒');expect(instruction).not.toContain('100—200');expect(instruction).not.toContain('一个用途');
 expect(buildCopyGenerationInstruction('introduce','','','video')).toBe('');expect(buildCopyGenerationInstruction('','','','video')).toBe('');
});
it('个人创作使用真实经历，不自动变为产品介绍',()=>{
 const instruction=buildCopyGenerationInstruction('experience','short','','personal');expect(instruction).toContain('真实经历');expect(instruction).not.toContain('真实使用经历');expect(instruction).toContain('场景或观点');
});
