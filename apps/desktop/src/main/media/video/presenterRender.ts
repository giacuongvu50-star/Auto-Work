import { BrowserWindow, nativeImage } from "electron";
import { videoEncoderPath } from "./videoEncoderPath";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExplainerPlan } from "@gravity/core";
import { synthesizeNarration } from "./explainerSpeech";
import { runVideoEncoder } from "./explainerRender";
import { createMinimaxVideoProvider } from "../../videoProviders/minimaxH3";
import { createMiniMaxImageProvider } from "../../imageProviders/minimax";

const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export function presenterCaptionHtml(text: string, portrait: boolean, scale = 1) {
  return `<html><meta charset="utf-8"><style>html,body{margin:0;background:transparent;height:100%;font-family:"PingFang SC","Microsoft YaHei",sans-serif}body{display:flex;align-items:flex-end;justify-content:center}p{margin:0 0 ${(portrait ? 120 : 45) * scale}px;padding:${12 * scale}px ${24 * scale}px;max-width:88%;background:rgba(0,0,0,.7);color:white;border-radius:${8 * scale}px;font-size:${(portrait ? 30 : 28) * scale}px;line-height:1.5;text-align:center;overflow-wrap:anywhere}</style><p>${escape(text)}</p></html>`;
}
/** Read the actual container duration; H3 task duration may omit lead-in/out. */
export function probePresenterClip(path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(videoEncoderPath(), ["-hide_banner", "-i", path], { windowsHide: true, timeout: 30_000, maxBuffer: 128 * 1024 }, (_error, _out, stderr) => {
      const match = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
      if (!match || !/Stream[^\n]*Audio:/.test(stderr)) { reject(new Error("人物片段缺少有效原声，不能替换音轨伪装成同步口播")); return; }
      const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
      if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 30) { reject(new Error("人物片段时长异常")); return; }
      resolve(Math.ceil(seconds * 25) / 25);
    });
  });
}
export async function renderPresenterVideo(options: {
  plan: ExplainerPlan; apiKey: string; voice: "male" | "female"; portrait: boolean; dir: string;
  quality?: "standard" | "ultra"; portraitBytes?: Buffer; cutaways: Buffer[]; onProgress: (stage: string) => void;
}) {
  const { plan, dir, portrait } = options;
  const scale = options.quality === "ultra" ? 2 : 1;
  const width = (portrait ? 720 : 1280) * scale, height = (portrait ? 1280 : 720) * scale;
  let portraitBytes = options.portraitBytes;
  if (!portraitBytes) {
    options.onProgress("创建本条视频的 AI 主持人形象");
    const image = await createMiniMaxImageProvider(options.apiKey).generate({
      prompt: `Photorealistic fictional Chinese adult ${options.voice === "male" ? "male" : "female"} technology presenter, medium close up, facing camera, friendly confident expression, plain navy shirt, understated modern studio, soft natural lighting, real human proportions, no animal, no illustration, no text, no logo, no watermark.`, aspectRatio: "1:1" });
    portraitBytes = nativeImage.createFromBuffer(Buffer.from(image.buffer)).toPNG();
  }
  writeFileSync(join(dir, "presenter.png"), portraitBytes);
  const imageUrl = `data:image/png;base64,${portraitBytes.toString("base64")}`;
  const window = new BrowserWindow({ show: false, width, height, useContentSize: true, transparent: true,
    webPreferences: { offscreen: true, sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false } });
  let durationSec = 0;
  const srt: string[] = [];
  const timestamp = (s: number) => { const n = Math.round(s * 1000); return `${String(Math.floor(n / 3600000)).padStart(2,"0")}:${String(Math.floor(n / 60000) % 60).padStart(2,"0")}:${String(Math.floor(n / 1000) % 60).padStart(2,"0")},${String(n % 1000).padStart(3,"0")}`; };
  try {
    for (const [i, scene] of plan.scenes.entries()) {
      options.onProgress(`人物口播 ${i + 1} / ${plan.scenes.length}：生成配音`);
      const speech = await synthesizeNarration(options.apiKey, scene.narration, options.voice);
      if (speech.duration < 2 || speech.duration > 14.5) throw new Error("单段配音超出人物视频时长范围，请缩短这一段口播");
      const requestedDuration = Math.max(4, Math.min(15, Math.ceil(speech.duration + 1.25)));
      writeFileSync(join(dir, `audio-${i}.mp3`), speech.audio);
      const clip = await createMinimaxVideoProvider(options.apiKey, {
        referenceImageUrl: imageUrl, referenceAudioUrl: `data:audio/mp3;base64,${speech.audio.toString("base64")}`,
      }).generate({ modelId: "MiniMax-H3-Lite", resolution: options.quality === "ultra" ? "768P" : "480P", duration: requestedDuration, ratio: portrait ? "9:16" : "16:9",
        prompt: `Single continuous medium close-up of the person in reference image 1 speaking directly to camera in Mandarin. Preserve the same face, clothing and studio in all shots. Natural eye contact, restrained gestures, subtle camera push-in. Generate the dialogue and visible lip movements together as native synchronized audiovisual output. Use reference audio 1 for the voice and delivery. Preserve the complete spoken line; no extra words, background music or sound effects. Exact dialogue: “${scene.narration}”. No slides, no written text, no subtitles, no animal characters.`,
        onProgress: p => options.onProgress(`人物口播 ${i + 1} / ${plan.scenes.length}：${p.status === "queued" ? "排队" : "生成中"}，已等 ${Math.round(p.elapsedMs / 1000)} 秒`),
      });
      writeFileSync(join(dir, `host-${i}.mp4`), clip.buffer);
      writeFileSync(join(dir, `task-${i}.json`), JSON.stringify({ taskId: clip.taskId, duration: clip.durationSec }));
      const duration = await probePresenterClip(join(dir, `host-${i}.mp4`));
      await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(presenterCaptionHtml(scene.narration, portrait, scale))}`);
      await window.webContents.executeJavaScript("document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))");
      writeFileSync(join(dir, `caption-${i}.png`), (await window.webContents.capturePage()).toPNG());
      const inputs = ["-i", `host-${i}.mp4`, "-loop", "1", "-i", `caption-${i}.png`];
      let filters = `[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=25[host];`;
      let base = "host";
      // Real supplied screenshots only. First and final shots remain on camera.
      if (i > 0 && i < plan.scenes.length - 1 && options.cutaways.length) {
        writeFileSync(join(dir, `case-${i}.png`), options.cutaways[(i - 1) % options.cutaways.length]);
        inputs.push("-loop", "1", "-i", `case-${i}.png`);
        filters += `[2:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0x15181c,setsar=1[case];[host][case]overlay=0:0:shortest=1:enable='between(t,2,${duration - .4})'[visual];`;
        base = "visual";
      }
      filters += `[${base}][1:v]overlay=0:0:format=auto:shortest=1[v]`;
      options.onProgress(`剪辑人物、案例与字幕 ${i + 1} / ${plan.scenes.length}`);
      // Keep the jointly generated native voice and its timing. TTS is a reference only.
      await runVideoEncoder([...inputs, "-filter_complex", filters, "-map", "[v]", "-map", "0:a", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "32000", "-ac", "1", "-af", "apad", "-t", String(duration), "-movflags", "+faststart", `clip-${i}.mp4`], dir);
      srt.push(`${i + 1}\n${timestamp(durationSec)} --> ${timestamp(durationSec + duration)}\n${scene.narration}\n`);
      durationSec += duration;
    }
    writeFileSync(join(dir, "clips.txt"), plan.scenes.map((_, i) => `file 'clip-${i}.mp4'`).join("\n"));
    await runVideoEncoder(["-f", "concat", "-safe", "1", "-i", "clips.txt", "-c", "copy", "-movflags", "+faststart", "video.mp4"], dir);
    writeFileSync(join(dir, "storyboard.json"), JSON.stringify(plan, null, 2));
    writeFileSync(join(dir, "subtitles.srt"), srt.join("\n"));
    return { filePath: join(dir, "video.mp4"), durationSec, portraitBytes };
  } finally { window.destroy(); }
}
