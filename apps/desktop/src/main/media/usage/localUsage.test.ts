import { beforeEach, expect, it, vi } from "vitest";
const values = vi.hoisted(() => new Map<string, string>());
vi.mock("../../storage", () => ({
  getSetting: (key: string) => values.get(key) ?? null,
  setSetting: (key: string, value: string) => values.set(key, value),
}));
import { getLocalMonthlyUsage, recordByokTextUsage } from "./localUsage";
beforeEach(() => values.clear());

it("按本地自然月汇总并区分自有 Key 与 Codex，排除其他月份与未来日期", () => {
  values.set("image_usage_2026-10-01", '{"image-01":5,"codex-local":2}');
  values.set("image_usage_2026-09-30", '{"image-01":100}');
  values.set("image_usage_2026-10-21", '{"image-01":100}');
  values.set("video_usage_2026-10-02", '{"MiniMax-H3":3,"explainer":1}');
  const date = new Date(2026, 9, 20);
  recordByokTextUsage(date); recordByokTextUsage(date);
  expect(getLocalMonthlyUsage(date)).toEqual({ month: "2026-10", byokImages: 5, localImages: 2, videos: 4, byokTextCalls: 2 });
  expect(getLocalMonthlyUsage(new Date(2026, 10, 1)).byokTextCalls).toBe(0);
});
it("损坏或非法计数不会显示为使用量", () => {
  values.set("image_usage_2026-10-01", '{"negative":-1,"fraction":2.5,"text":"7","image-01":4}');
  values.set("video_usage_2026-10-01", "[100]");
  values.set("byok_text_usage_2026-10-01", "损坏");
  expect(getLocalMonthlyUsage(new Date(2026, 9, 1))).toMatchObject({ byokImages: 4, videos: 0, byokTextCalls: 0 });
});
