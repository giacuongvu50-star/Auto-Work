import { expect, it } from "vitest";
import { checkDeepSeekRoute } from "./checkDeepSeekRoute";

it.each([
  ["deepseek-flash", true, "未注明"],
  ["deepseek-v4.1-flash-1214", true, "版本一致"],
  ["deepseek-v4.1-flash-1017", false, "无法确认"],
  [undefined, false, "未提供模型名"],
] as const)("checks the reported model %s", async (model, ok, hint) => {
  const result = await checkDeepSeekRoute("test", async (url, init) => {
    expect(url).toBe("https://api.deepseek.com/chat/completions");
    expect(JSON.parse(String(init?.body)).model).toBe("deepseek-flash");
    return Response.json({ model, choices: [{ message: { content: "OK" } }] });
  });
  expect(result.ok).toBe(ok);
  expect(result.message).toContain(hint);
});
