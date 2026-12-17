import { BrowserWindow } from "electron";
import { videoEncoderPath } from "./videoEncoderPath";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExplainerPlan, ExplainerScene } from "@gravity/core";
import { synthesizeNarration } from "./explainerSpeech";

const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function explainerCardHtml(title: string, scene: ExplainerScene, index: number, total: number, portrait: boolean): string {
  return `<!doctype html><html><meta charset="utf-8"><style>
  *{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;background:#f6f4ef;color:#20251f;font-family:"PingFang SC","Microsoft YaHei",sans-serif}
  main{height:100vh;padding:${portrait ? "86px 60px" : "50px 76px"};display:flex;flex-direction:column;overflow:hidden}
  header{font-size:24px;color:#545e50;display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #b5bfad;padding-bottom:22px}
  header span:first-child{max-width:85%;overflow-wrap:anywhere}section{flex:1;display:flex;flex-direction:column;justify-content:center;gap:32px}
  h1{font-size:44px;line-height:1.3;margin:0;overflow-wrap:anywhere;letter-spacing:-1px}
  ul{padding:0;margin:0;list-style:none;display:flex;flex-direction:column;gap:22px}
  li{font-size:30px;line-height:1.5;overflow-wrap:anywhere;display:flex;gap:18px}li b{color:#527247;font-weight:500;min-width:32px}
  footer{font-size:24px;line-height:1.65;overflow-wrap:anywhere;padding-top:24px;border-top:2px solid #b5bfad;color:#30392c;min-height:120px}
  </style><main><header><span>${escape(title)}</span><span>${index + 1} / ${total}</span></header><section><h1>${escape(scene.heading)}</h1><ul>${scene.points.map((p, i) => `<li><b>${i + 1}</b><span>${escape(p)}</span></li>`).join("")}</ul></section><footer>${escape(scene.narration)}</footer></main></html>`;
}

export function runVideoEncoder(args: string[], cwd: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("已取消成片合成"));
      return;
    }
    const child = spawn(videoEncoderPath(), ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd, windowsHide: true });
    let error = "";
    let aborted = false;
    child.stderr.on("data", chunk => { error = (error + String(chunk)).slice(-2000); });
    const onAbort = () => {
      aborted = true;
      try { child.kill(); } catch { /* ignore */ }
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const cleanup = () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
    };
    const timeout = setTimeout(() => { child.kill(); }, 5 * 60_000);
    child.once("error", err => { cleanup(); reject(aborted ? new Error("已取消成片合成") : err); });
    child.once("close", code => {
      cleanup();
      if (aborted || signal?.aborted) {
        reject(new Error("已取消成片合成"));
        return;
      }
      code === 0 ? resolve() : reject(new Error(`视频合成失败：${error || "编码器超时或已退出"}`));
    });
  });
}

export async function renderExplainerVideo(options: {
  plan: ExplainerPlan; apiKey: string; voice: "male" | "female"; portrait: boolean; dir: string;
  onProgress: (stage: string) => void;
}): Promise<{ filePath: string; durationSec: number }> {
  const { plan, dir, portrait } = options;
  const width = portrait ? 720 : 1280, height = portrait ? 1280 : 720;
  const window = new BrowserWindow({ show: false, width, height, useContentSize: true,
    webPreferences: { offscreen: true, sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false } });
  let durationSec = 0;
  const subtitles: string[] = [];
  const srtTime = (sec: number) => { const n = Math.round(sec * 1000); return `${String(Math.floor(n / 3600000)).padStart(2, "0")}:${String(Math.floor(n / 60000) % 60).padStart(2, "0")}:${String(Math.floor(n / 1000) % 60).padStart(2, "0")},${String(n % 1000).padStart(3, "0")}`; };
  try {
    for (const [i, scene] of plan.scenes.entries()) {
      options.onProgress(`配音与卡片 ${i + 1} / ${plan.scenes.length}`);
      const speech = await synthesizeNarration(options.apiKey, scene.narration, options.voice);
      writeFileSync(join(dir, `audio-${i}.mp3`), speech.audio);
      await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(explainerCardHtml(plan.title, scene, i, plan.scenes.length, portrait))}`);
      await window.webContents.executeJavaScript("document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))");
      const frame = await window.webContents.capturePage();
      writeFileSync(join(dir, `card-${i}.png`), frame.toPNG());
      const frames = Math.ceil(speech.duration * 25);
      await runVideoEncoder(["-loop", "1", "-framerate", "25", "-i", `card-${i}.png`, "-i", `audio-${i}.mp3`,
        "-vf", `scale=${width}:${height},setsar=1`, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-ar", "32000", "-ac", "1", "-af", "apad", "-t", String(frames / 25), "-movflags", "+faststart", `clip-${i}.mp4`], dir);
      subtitles.push(`${i + 1}\n${srtTime(durationSec)} --> ${srtTime(durationSec + frames / 25)}\n${scene.narration}\n`);
      durationSec += frames / 25;
    }
    options.onProgress("合成完整讲解视频");
    writeFileSync(join(dir, "clips.txt"), plan.scenes.map((_, i) => `file 'clip-${i}.mp4'`).join("\n"));
    await runVideoEncoder(["-f", "concat", "-safe", "1", "-i", "clips.txt", "-c", "copy", "-movflags", "+faststart", "video.mp4"], dir);
    writeFileSync(join(dir, "subtitles.srt"), subtitles.join("\n"));
    writeFileSync(join(dir, "storyboard.json"), JSON.stringify(plan, null, 2));
    return { filePath: join(dir, "video.mp4"), durationSec };
  } finally { window.destroy(); }
}
