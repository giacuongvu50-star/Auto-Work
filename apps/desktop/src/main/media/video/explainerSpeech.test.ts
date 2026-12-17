import { afterEach, expect, it, vi } from "vitest";
import { synthesizeNarration } from "./explainerSpeech";
afterEach(() => vi.unstubAllGlobals());
it("发送实际口播而非拍摄指令，并使用音频回读时长", async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ base_resp: { status_code: 0 }, data: { audio: "aabbcc" }, extra_info: { audio_length: 2450 } }) });
  vi.stubGlobal("fetch", fetch);
  const res = await synthesizeNarration("test-key", "上线前先准备回滚。", "male");
  const sent = JSON.parse(fetch.mock.calls[0][1].body);
  expect(sent.text).toBe("上线前先准备回滚。");
  expect(sent.audio_setting.format).toBe("mp3");
  expect(res.duration).toBe(2.45);
  expect(res.audio.length).toBe(3);
});
it("配音缺失时停止合成，不制作无声假成片", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: {}, extra_info: {} }) }));
  await expect(synthesizeNarration("test", "测试", "female")).rejects.toThrow("未返回有效音频");
});
