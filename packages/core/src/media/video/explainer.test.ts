import { describe, it, expect } from "vitest";
import { parseExplainerPlan } from "./explainer";
const plan = { title: "部署前检查", scenes: [
  { heading: "先检查环境", points: ["核对环境变量"], narration: "先检查环境变量是否配置正确。" },
  { heading: "准备回滚", points: ["备份旧版本"], narration: "上线之前备份旧版本，出现问题就回滚。" },
] };
describe("讲解分镜校验", () => {
  it("保留口播和卡片信息，接受模型的 JSON 围栏", () => expect(parseExplainerPlan(`\`\`\`json\n${JSON.stringify(plan)}\n\`\`\``)).toEqual(plan));
  it.each([[], [plan.scenes[0]], Array(25).fill(plan.scenes[0])])("拒绝不完整或过多分镜", scenes => expect(() => parseExplainerPlan(JSON.stringify({ ...plan, scenes }))).toThrow());
  it.each(["【填具体案例】", "[素材：真实数据]", "字".repeat(101)])("拒绝无法直接配音的文本", narration => expect(() => parseExplainerPlan(JSON.stringify({ ...plan, scenes: [{ ...plan.scenes[0], narration }, plan.scenes[1]] }))).toThrow());
});

it("直接提取现有口播，保留措辞并剔除拍摄指令和素材占位符", async () => {
  const { presenterPlanFromScript } = await import("./explainer");
  const plan = presenterPlanFromScript("部署", '【00:00】画面:01.png。口播:"本地能跑，线上却打不开。上线前我会先检查配置，再备份旧版本。"[素材:未提供的截图]\n画面:02.png。口播:“出问题能退回去，比发布成功更重要。”');
  expect(plan.scenes.map(s => s.narration).join("")).toBe("本地能跑，线上却打不开。上线前我会先检查配置，再备份旧版本。出问题能退回去，比发布成功更重要。");
  expect(plan.scenes.every(s => s.narration.length <= 42)).toBe(true);
  expect(() => presenterPlanFromScript("部署", "短句")).toThrow(/完整口播/);
});
