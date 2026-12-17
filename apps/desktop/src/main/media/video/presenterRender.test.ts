import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
const fixture = vi.hoisted(() => ({ png: Buffer.alloc(0), audio: Buffer.alloc(0), video: Buffer.alloc(0), closed: false, generate: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {
  webContents = { executeJavaScript: vi.fn(), capturePage: async () => ({ toPNG: () => fixture.png }) };
  loadURL = vi.fn(); destroy() { fixture.closed = true; }
} }));
vi.mock("./explainerSpeech", () => ({ synthesizeNarration: async () => ({ audio: fixture.audio, duration: 3.2 }) }));
vi.mock("../../videoProviders/minimaxH3", () => ({ createMinimaxVideoProvider: (_key: string, options: unknown) => ({ generate: async (request: unknown) => {
  fixture.generate(options, request); return { buffer: fixture.video, taskId: "host-task", durationSec: 4 };
} }) }));
import { presenterCaptionHtml, probePresenterClip, renderPresenterVideo } from "./presenterRender";
let dir: string;
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
it.each(["standard", "ultra"] as const)("%s 质量真实编码人物、案例图和字幕，保留原片声画同步", async (quality) => {
  fixture.generate.mockClear();
  dir = mkdtempSync(join(tmpdir(), "gravity-presenter-test-"));
  execFileSync(ffmpeg.path, ["-loglevel", "error", "-f", "lavfi", "-i", "color=c=white:s=1280x720", "-frames:v", "1", join(dir, "fixture.png")]);
  execFileSync(ffmpeg.path, ["-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=3.2", "-ar", "32000", join(dir, "fixture.mp3")]);
  execFileSync(ffmpeg.path, ["-loglevel", "error", "-f", "lavfi", "-i", "color=c=green:s=1280x720:r=25:d=4", "-f", "lavfi", "-i", "sine=frequency=660:duration=4", "-c:a", "aac", "-ar", "32000", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", join(dir, "host.mp4")]);
  fixture.png = readFileSync(join(dir, "fixture.png")); fixture.audio = readFileSync(join(dir, "fixture.mp3")); fixture.video = readFileSync(join(dir, "host.mp4"));
  const scene = { heading: "备份", points: ["备份旧版本"], narration: "上线前先备份旧版本。" };
  const result = await renderPresenterVideo({ quality, plan: { title: "部署", scenes: [scene, scene, scene] }, apiKey: "unused", voice: "male", portrait: false, dir, portraitBytes: fixture.png, cutaways: [fixture.png], onProgress: vi.fn() });
  // 不同平台 FFmpeg 的 AAC 封装可能补齐音频帧，不能假定容器恰好 4 秒。
  expect(result.durationSec).toBeGreaterThanOrEqual(12);
  expect(result.durationSec).toBeLessThanOrEqual(12.24);
  expect(fixture.generate.mock.calls[0][1]).toEqual(expect.objectContaining({modelId:"MiniMax-H3-Lite", resolution: quality === "ultra" ? "768P" : "480P"}));
  expect(readFileSync(result.filePath).length).toBeGreaterThan(1000);
  const subtitleTimes = [...readFileSync(join(dir, "subtitles.srt"), "utf8").matchAll(/(\d\d):(\d\d):(\d\d),(\d{3})/g)]
    .map(([,h,m,s,ms]) => Number(h)*3600+Number(m)*60+Number(s)+Number(ms)/1000);
  expect(subtitleTimes).toHaveLength(6);
  expect(subtitleTimes[0]).toBe(0);
  expect(subtitleTimes[1]).toBe(subtitleTimes[2]);
  expect(subtitleTimes[3]).toBe(subtitleTimes[4]);
  expect(subtitleTimes[5]).toBeCloseTo(result.durationSec,3);
  expect(fixture.generate).toHaveBeenCalledTimes(3);
  const references = fixture.generate.mock.calls.map(call => call[0].referenceImageUrl);
  expect(new Set(references).size).toBe(1);
  expect(fixture.generate.mock.calls[0][0].referenceAudioUrl).toMatch(/^data:audio\/mp3;base64,/);
  const pcm = execFileSync(ffmpeg.path, ["-loglevel", "error", "-i", result.filePath, "-vn", "-ac", "1", "-ar", "32000", "-f", "s16le", "pipe:1"], { maxBuffer: 2 * 1024 * 1024 });
  expect(pcm.length / 64000).toBeGreaterThanOrEqual(11.9);
  // Source video has 660 Hz audio; reference TTS is 440 Hz. Preserve source.
  let crossings = 0;
  for (let i = 32000; i < 64000; i += 2) if (pcm.readInt16LE(i - 2) <= 0 && pcm.readInt16LE(i) > 0) crossings++;
  expect(crossings * 2).toBeGreaterThan(640);
  expect(crossings * 2).toBeLessThan(680);
  expect(fixture.closed).toBe(true);
}, 30000);
it("字幕只含口播短句并转义 HTML", () => {
  const html = presenterCaptionHtml("<script>不执行</script>", false);
  expect(html).toContain("&lt;script&gt;"); expect(html).not.toContain("<script>");
});

it("拒绝没有原声音轨的片段，不回退为覆盖参考配音", async () => {
  dir = mkdtempSync(join(tmpdir(), "gravity-presenter-silent-"));
  const path = join(dir, "silent.mp4");
  execFileSync(ffmpeg.path, ["-loglevel", "error", "-f", "lavfi", "-i", "color=c=green:s=320x240:r=25:d=1", "-c:v", "libx264", "-preset", "ultrafast", path]);
  await expect(probePresenterClip(path)).rejects.toThrow(/缺少有效原声/);
});
