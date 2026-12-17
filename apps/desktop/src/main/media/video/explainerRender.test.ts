import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
const fixtures = vi.hoisted(() => ({ png: Buffer.alloc(0), audio: Buffer.alloc(0), closed: false }));
vi.mock("electron", () => ({ BrowserWindow: class {
  webContents = { executeJavaScript: vi.fn(), capturePage: async () => ({ toPNG: () => fixtures.png }) };
  loadURL = vi.fn(); destroy() { fixtures.closed = true; }
} }));
vi.mock("./explainerSpeech", () => ({ synthesizeNarration: async () => ({ audio: fixtures.audio, duration: 1 }) }));
import { explainerCardHtml, renderExplainerVideo } from "./explainerRender";
let dir: string;
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
it("真实编码两段卡片与音轨为完整 MP4，并输出字幕时间轴", async () => {
  dir = mkdtempSync(join(tmpdir(), "gravity-explainer-test-"));
  execFileSync(ffmpeg.path, ["-loglevel", "error", "-f", "lavfi", "-i", "color=c=white:s=1280x720", "-frames:v", "1", join(dir, "fixture.png")]);
  execFileSync(ffmpeg.path, ["-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-ar", "32000", join(dir, "fixture.mp3")]);
  fixtures.png = readFileSync(join(dir, "fixture.png")); fixtures.audio = readFileSync(join(dir, "fixture.mp3"));
  const progress = vi.fn();
  const result = await renderExplainerVideo({ plan: { title: "部署", scenes: [
    { heading: "备份", points: ["备份旧版本"], narration: "上线前先备份。" },
    { heading: "回滚", points: ["检查回滚流程"], narration: "出现问题可以回滚。" },
  ] }, apiKey: "unused", voice: "male", portrait: false, dir, onProgress: progress });
  expect(result.durationSec).toBe(2);
  expect(readFileSync(result.filePath).length).toBeGreaterThan(1000);
  expect(readFileSync(join(dir, "subtitles.srt"), "utf8")).toContain("00:00:01,000 --> 00:00:02,000");
  expect(fixtures.closed).toBe(true);
  // Decode the exported audio. AAC padding is allowed, missing half a segment isn't.
  const pcm = execFileSync(ffmpeg.path, ["-loglevel", "error", "-i", result.filePath, "-vn", "-ac", "1", "-ar", "32000", "-f", "s16le", "pipe:1"]);
  expect(pcm.length / (32000 * 2)).toBeGreaterThanOrEqual(1.9);
}, 20000);
it("卡片按普通文本排版，不执行文案里的 HTML", () => {
  const html = explainerCardHtml("<script>标题</script>", { heading: "重点", points: ["<img src=x>"], narration: "口播" }, 0, 2, true);
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("<script>");
});
