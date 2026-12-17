import { expect, it } from "vitest";
import { bodyWithoutMaterialSlots, materialSlots, textWithoutMaterialSlots } from "./material-slots";
import { cleanXhsBody } from "../../prompts/xhs-body";

it("识别知乎正文中每处素材位置及新旧冒号写法", () => {
  const body = "开头\n[素材:步骤图]\n中间 [素材：结果图]\n结尾";
  expect(materialSlots(body).map(slot => slot.label)).toEqual(["步骤图", "结果图"]);
  expect(textWithoutMaterialSlots(body)).toBe("开头\n\n中间 \n结尾");
});

it("相邻的两个素材标记仍是两个独立选图位置", () => {
  expect(materialSlots("[素材:图一][素材:图二]").map(slot => slot.label)).toEqual(["图一", "图二"]);
});

it("去掉素材标记时收拾行尾空格和连续空行", () => {
  expect(bodyWithoutMaterialSlots("开头\n[素材:步骤图]\n中间 [素材：结果图]\n结尾"))
    .toBe("开头\n\n中间\n结尾");
});

it("小红书正文移除素材占位和正文加素材小节", () => {
  expect(cleanXhsBody("开头\n\n正文+素材\n\n做法：[素材:截图]\n\n结尾"))
    .toBe("开头\n\n做法：\n\n结尾");
});
