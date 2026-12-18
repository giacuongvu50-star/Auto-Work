import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';
import type { CanvasReelTransition, CanvasSubtitleStyle } from '@gravity/core';
import { runVideoEncoder } from '../../media/video/explainerRender';
import { clipMetadata } from '../../media/video/storyRender';
import { videoEncoderPath } from '../../media/video/videoEncoderPath';
import { renderCreativeHtml } from '../../media/reference/referenceCreativeRender';

export interface ProbeVideoInfo {
  seconds: number;
  width: number | null;
  height: number | null;
  audio: boolean;
}

export interface CanvasReelClipSpec {
  path: string;
  trimStart?: number;
  trimEnd?: number;
  subtitle?: string;
  audioPath?: string | null;
  muteGeneratedVoice?: boolean;
}

const REEL_SIZES: Record<string, [number, number]> = {
  '16:9': [1280, 720],
  '9:16': [720, 1280],
  '1:1': [1080, 1080],
  '4:3': [1280, 960],
  '3:4': [960, 1280],
};

const VALID_XFADE: Record<Exclude<CanvasReelTransition, 'none'>, string> = {
  fade: 'fade',
  dissolve: 'dissolve',
  wipeleft: 'wipeleft',
};

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** 探测本地视频时长、分辨率与是否含音轨 */
export function probeCanvasClip(filePath: string): Promise<ProbeVideoInfo> {
  return new Promise((resolve, reject) =>
    execFile(
      videoEncoderPath(),
      ['-hide_banner', '-i', filePath],
      { windowsHide: true, timeout: 30000, maxBuffer: 256 * 1024 },
      (_error, _stdout, stderr) => {
        const durMatch = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
        const seconds = durMatch
          ? Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3])
          : 0;
        if (!Number.isFinite(seconds) || seconds <= 0 || !/Stream[^\n]*Video:/.test(stderr)) {
          return reject(new Error('视频片段无法解码或时长异常'));
        }
        const dimMatch = /Video:.*?,\s*(\d{2,5})x(\d{2,5})\b/.exec(stderr);
        resolve({
          seconds,
          width: dimMatch ? Number(dimMatch[1]) : null,
          height: dimMatch ? Number(dimMatch[2]) : null,
          audio: /Stream[^\n]*Audio:/.test(stderr),
        });
      }
    )
  );
}

/** 抽取视频首帧或尾帧为本地 JPG，供卡片缩略图预览与下一镜尾帧接续使用 */
export async function extractCanvasVideoFrame(
  videoPath: string,
  outDir: string,
  filename: string,
  position: 'first' | 'last'
): Promise<string | null> {
  try {
    await mkdir(outDir, { recursive: true });
    const args =
      position === 'last'
        ? ['-sseof', '-0.15', '-i', videoPath, '-an', '-frames:v', '1', '-q:v', '2', filename]
        : ['-ss', '0.05', '-i', videoPath, '-an', '-frames:v', '1', '-q:v', '2', filename];
    await runVideoEncoder(args, outDir);
    const outPath = join(outDir, filename);
    const info = await stat(outPath);
    return info.size > 256 ? outPath : null;
  } catch {
    return null;
  }
}

/** 抽取均匀分布的多帧缩略图胶片条，供成片轻剪辑面板可视化定位入出点 */
export async function extractCanvasFilmstrip(
  videoPath: string,
  cacheRoot: string,
  count = 5
): Promise<{ frames: Array<{ time: number; path: string }>; duration: number }> {
  const safeCount = Math.min(8, Math.max(2, Math.round(count)));
  const info = await probeCanvasClip(videoPath);
  const fileStat = await stat(videoPath);
  const key = createHash('sha256')
    .update(`${videoPath}:${fileStat.size}:${fileStat.mtimeMs}:${safeCount}`)
    .digest('hex')
    .slice(0, 16);
  const dir = join(cacheRoot, 'filmstrip', key);
  await mkdir(dir, { recursive: true });

  const frames: Array<{ time: number; path: string }> = [];
  for (let i = 0; i < safeCount; i += 1) {
    const ratio = safeCount === 1 ? 0 : i / (safeCount - 1);
    const t = Math.max(0.02, Math.min(Math.max(0.05, info.seconds - 0.08), info.seconds * ratio));
    const name = `f_${i}.jpg`;
    const outPath = join(dir, name);
    if (!existsSync(outPath)) {
      await runVideoEncoder(
        [
          '-ss',
          t.toFixed(3),
          '-i',
          videoPath,
          '-an',
          '-frames:v',
          '1',
          '-vf',
          'scale=180:-2',
          '-q:v',
          '4',
          name,
        ],
        dir
      ).catch(() => {});
    }
    if (existsSync(outPath)) {
      frames.push({ time: Math.round(t * 100) / 100, path: outPath });
    }
  }
  return { frames, duration: Math.round(info.seconds * 100) / 100 };
}

/** 生成与 Electron 无关的安全静音占位 MP3（当未配置 TTS 密钥时保证音画链路可跑通） */
export async function renderSilentAudioMp3(
  outputPath: string,
  durationSeconds: number,
  workDir: string
): Promise<void> {
  const dur = Math.max(1, Math.min(60, durationSeconds));
  await mkdir(workDir, { recursive: true });
  await runVideoEncoder(
    [
      '-f',
      'lavfi',
      '-i',
      'anullsrc=channel_layout=mono:sample_rate=32000',
      '-t',
      dur.toFixed(2),
      '-c:a',
      'libmp3lame',
      '-b:a',
      '128k',
      outputPath,
    ],
    workDir
  );
}

/** 在离线/Mock 模式下渲染带镜头标题与提示词摘要的真实视觉分镜预览图（非 GUI 环境返回 false 自动回退） */
export async function renderPlaceholderImagePng(
  outputPath: string,
  aspectRatio: string,
  title: string,
  prompt: string,
  workDir: string
): Promise<boolean> {
  if (!app?.isReady?.()) return false;
  try {
    const [rawW, rawH] = REEL_SIZES[aspectRatio] ?? REEL_SIZES['9:16'];
    const width = Math.round(rawW * 0.75);
    const height = Math.round(rawH * 0.75);
    await mkdir(workDir, { recursive: true });
    const palette = [
      ['#1e1b4b', '#312e81', '#6366f1'],
      ['#0f172a', '#1e3a5f', '#38bdf8'],
      ['#2e1065', '#4c1d95', '#a855f7'],
      ['#132a13', '#1b4332', '#34d399'],
    ];
    let hash = 0;
    for (let i = 0; i < title.length; i += 1) hash = (hash * 31 + title.charCodeAt(i)) >>> 0;
    const [c1, c2, accent] = palette[hash % palette.length];
    const safeTitle = escapeHtml((title || '分镜画面').slice(0, 36));
    const safePrompt = escapeHtml((prompt || '本地 Mock 分镜预览帧').slice(0, 120));
    const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;font-family:'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif;background:radial-gradient(circle at 80% 18%,${accent}55,transparent 52%),linear-gradient(155deg,${c1} 0%,${c2} 100%);color:#f8fafc}main{box-sizing:border-box;width:100%;height:100%;padding:34px;display:flex;flex-direction:column;justify-content:space-between}.badge{display:inline-flex;align-items:center;gap:8px;align-self:flex-start;padding:7px 14px;border-radius:999px;background:rgba(255,255,255,0.12);border:1px solid rgba(255,255,255,0.22);font-size:16px;font-weight:600;letter-spacing:.04em;color:#e0e7ff}.center{display:flex;flex-direction:column;gap:14px}.title{margin:0;font-size:34px;font-weight:800;line-height:1.25;letter-spacing:-.02em;text-shadow:0 4px 18px rgba(0,0,0,.35)}.desc{margin:0;font-size:20px;line-height:1.6;color:rgba(226,232,240,.88);background:rgba(15,23,42,.36);border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:16px 20px}.foot{display:flex;justify-content:space-between;align-items:center;font-size:15px;color:rgba(203,213,225,.75)}</style><main><div class="badge">GRAVITY · 本地 Mock 预览帧</div><div class="center"><h1 class="title">${safeTitle}</h1><p class="desc">${safePrompt}</p></div><div class="foot"><span>${escapeHtml(aspectRatio || '9:16')}</span><span>接入云端模型后自动替换为真实画面</span></div></main>`;
    const renderedPath = await renderCreativeHtml(html, workDir, `mock_frame_${Date.now()}_${hash}`, width, height);
    const buf = await readFile(renderedPath);
    await writeFile(outputPath, buf);
    await unlink(renderedPath).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

/** 在离线/Mock 模式下基于首帧图或深色底板合成真实可播 MP4，确保抽帧、剪辑、字幕烧录与成片合并全链路可跑通 */
export async function renderPlaceholderVideoMp4(
  outputPath: string,
  durationSeconds: number,
  aspectRatio: string,
  sourceImagePath: string | null | undefined,
  workDir: string
): Promise<void> {
  const dur = Math.max(1.5, Math.min(10, durationSeconds));
  const [width, height] = REEL_SIZES[aspectRatio] ?? REEL_SIZES['9:16'];
  await mkdir(workDir, { recursive: true });
  const hasImage = Boolean(sourceImagePath && existsSync(sourceImagePath));
  const args = hasImage
    ? [
        '-loop',
        '1',
        '-i',
        sourceImagePath!,
        '-t',
        dur.toFixed(2),
        '-vf',
        `scale=${width}:${height}:force_original_aspect_ratio=decrease,crop=trunc(iw/2)*2:trunc(ih/2)*2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=24,format=yuv420p`,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        '24',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        outputPath,
      ]
    : [
        '-f',
        'lavfi',
        '-i',
        `color=c=#1e1b4b:s=${width}x${height}:r=24`,
        '-t',
        dur.toFixed(2),
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        '24',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        outputPath,
      ];
  await runVideoEncoder(args, workDir);
}

/** 渲染高质量中文字幕透明 PNG（支持 3 套短视频常用样式预设；无 GUI 环境自动降级跳过） */
async function renderSubtitleOverlayPng(
  text: string,
  dir: string,
  name: string,
  width: number,
  height: number,
  style: CanvasSubtitleStyle = 'card'
): Promise<string | null> {
  const cleaned = text.trim();
  if (!cleaned) return null;
  // 仅在 Electron 主进程就绪时调用 BrowserWindow 离屏渲染，单元测试无 Electron 窗口时安全跳过
  if (!app?.isReady?.()) return null;
  try {
    const bandHeight = Math.round(height * 0.16);
    const fontSize = width >= 1000 ? 34 : 30;
    const pStyle =
      style === 'outline'
        ? `margin:0;padding:6px 14px;background:transparent;color:#ffffff;font-size:${fontSize + 2}px;font-weight:700;line-height:1.35;text-align:center;-webkit-text-stroke:2px rgba(0,0,0,0.88);paint-order:stroke fill;text-shadow:0 3px 10px rgba(0,0,0,0.85);max-width:92%;overflow-wrap:anywhere`
        : style === 'highlight'
          ? `margin:0;padding:8px 20px;border-radius:14px;background:rgba(15,18,30,0.78);border:1.5px solid rgba(250,204,21,0.55);color:#fde047;font-size:${fontSize}px;font-weight:700;line-height:1.35;text-align:center;text-shadow:0 2px 8px rgba(0,0,0,0.75);max-width:92%;overflow-wrap:anywhere`
          : `margin:0;padding:8px 18px;border-radius:12px;background:rgba(12,14,22,0.72);color:#ffffff;font-size:${fontSize}px;font-weight:600;line-height:1.35;text-align:center;text-shadow:0 2px 6px rgba(0,0,0,0.65);max-width:92%;overflow-wrap:anywhere`;
    const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><style>html,body{margin:0;background:transparent;font-family:'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif}main{height:${bandHeight}px;width:${width}px;box-sizing:border-box;padding:12px 36px 26px;display:flex;align-items:flex-end;justify-content:center}p{${pStyle}}</style><main><p>${escapeHtml(cleaned.slice(0, 90))}</p></main>`;
    return await renderCreativeHtml(html, dir, name, width, bandHeight);
  } catch {
    return null;
  }
}

function resolveTargetRatio(
  requested: string,
  firstW: number | null,
  firstH: number | null
): { ratio: string; size: [number, number] } {
  if (REEL_SIZES[requested]) {
    return { ratio: requested, size: REEL_SIZES[requested] };
  }
  if (firstW && firstH) {
    if (firstH > firstW * 1.15) return { ratio: '9:16', size: REEL_SIZES['9:16'] };
    if (Math.abs(firstW - firstH) <= Math.max(firstW, firstH) * 0.12) {
      return { ratio: '1:1', size: REEL_SIZES['1:1'] };
    }
  }
  return { ratio: '16:9', size: REEL_SIZES['16:9'] };
}

export interface ExportCanvasReelOptions {
  clipPaths?: string[];
  clips?: CanvasReelClipSpec[];
  audioPaths?: string[];
  outputDir: string;
  outputFilename: string;
  aspectRatio?: string;
  transition?: CanvasReelTransition;
  transitionDuration?: number;
  burnSubtitles?: boolean;
  subtitleStyle?: CanvasSubtitleStyle;
  bgmVolume?: number;
  bgmDucking?: boolean;
  signal?: AbortSignal;
  onProgress?: (info: { percent: number; stage: string }) => void;
}

/**
 * 构建全局 BGM 混音 filter_complex：
 * - bgmDucking=true（默认）：基于主轨人声/原声做 sidechaincompress 自动闪避，
 *   有人声时平滑压低 BGM，无人声时自然回升，成片听感更接近专业剪辑。
 * - bgmDucking=false：固定音量铺底 + 片尾淡出。
 */
export function buildBgmMixFilterComplex(opts: {
  audioCount: number;
  durationSeconds: number;
  bgmVolume?: number;
  bgmDucking?: boolean;
}): { filters: string[]; outputLabel: string } {
  const count = Math.max(1, Math.min(4, Math.floor(opts.audioCount)));
  const rawBgmVol = typeof opts.bgmVolume === 'number' && Number.isFinite(opts.bgmVolume) ? opts.bgmVolume : 0.26;
  const bgmVol = Math.max(0.05, Math.min(0.85, rawBgmVol));
  const dur = Math.max(0.5, opts.durationSeconds);
  const fadeDur = Math.min(1.2, Math.max(0.3, dur * 0.2));
  const fadeStart = Math.max(0, dur - fadeDur);
  const ducking = opts.bgmDucking !== false;

  const filters: string[] = [];
  const bgmLabels: string[] = [];
  for (let idx = 0; idx < count; idx += 1) {
    const label = `[bgm_${idx}]`;
    filters.push(
      `[${idx + 1}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${dur.toFixed(3)},afade=t=out:st=${fadeStart.toFixed(3)}:d=${fadeDur.toFixed(3)},volume=${bgmVol.toFixed(2)}${label}`
    );
    bgmLabels.push(label);
  }

  let bgmTrack = bgmLabels[0];
  if (bgmLabels.length > 1) {
    filters.push(
      `${bgmLabels.join('')}amix=inputs=${bgmLabels.length}:duration=longest:dropout_transition=2,volume=${bgmLabels.length}[bgm_sum]`
    );
    bgmTrack = '[bgm_sum]';
  }

  if (ducking) {
    filters.push('[0:a]volume=1.0,asplit=2[voice_mix][voice_sc]');
    filters.push(
      `${bgmTrack}[voice_sc]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=320:makeup=1[bgm_ducked]`
    );
    filters.push(
      '[voice_mix][bgm_ducked]amix=inputs=2:duration=first:dropout_transition=2,volume=2,alimiter=level=0:limit=0.98[aout]'
    );
  } else {
    filters.push('[0:a]volume=1.0[a0]');
    filters.push(
      `[a0]${bgmTrack}amix=inputs=2:duration=first:dropout_transition=2,volume=2,alimiter=level=0:limit=0.98[aout]`
    );
  }

  return { filters, outputLabel: '[aout]' };
}

export interface ExportCanvasReelOutput {
  filePath: string;
  posterPath: string | null;
  durationSeconds: number;
  clipCount: number;
  aspectRatio: string;
}

/**
 * 使用 Gravity 内置 FFmpeg 将 1–12 段镜头归一化并合成单一可播/可发 MP4：
 * 支持单镜入出点裁切（trim）、单镜独立配音叠加、中文字幕烧录、xfade/acrossfade 平滑转场与全局 BGM 混音。
 */
export async function renderCanvasReelMp4(
  opts: ExportCanvasReelOptions
): Promise<ExportCanvasReelOutput> {
  const specs: CanvasReelClipSpec[] =
    opts.clips && opts.clips.length > 0
      ? opts.clips.filter((c) => typeof c.path === 'string' && c.path.trim().length > 0)
      : (opts.clipPaths ?? [])
          .filter((p) => typeof p === 'string' && p.trim().length > 0)
          .map((p) => ({ path: p }));

  if (specs.length === 0) {
    throw new Error('没有可用于合并的视频镜头');
  }

  await mkdir(opts.outputDir, { recursive: true });
  const firstMeta = await probeCanvasClip(specs[0].path);
  const { ratio, size } = resolveTargetRatio(
    opts.aspectRatio || 'auto',
    firstMeta.width,
    firstMeta.height
  );
  const [width, height] = size;

  const tempBase = join(app?.getPath?.('temp') || opts.outputDir, 'gravity-canvas-reel-');
  const workDir = await mkdtemp(tempBase);
  const outputPath = join(opts.outputDir, opts.outputFilename);
  const report = (percent: number, stage: string) => {
    opts.onProgress?.({ percent: Math.max(0, Math.min(100, Math.round(percent))), stage });
  };
  const assertNotAborted = () => {
    if (opts.signal?.aborted) throw new Error('已取消成片合成');
  };

  try {
    assertNotAborted();
    report(5, `正在准备 ${specs.length} 个视频镜头…`);
    const normalizedSegs: Array<{ name: string; duration: number }> = [];
    const burnSubtitles = opts.burnSubtitles !== false;

    for (let i = 0; i < specs.length; i += 1) {
      assertNotAborted();
      const segPct = 10 + Math.round((i / specs.length) * 58);
      report(segPct, `正在预处理第 ${i + 1}/${specs.length} 镜…`);
      const spec = specs[i];
      const meta = await clipMetadata(spec.path);
      const rawStart = typeof spec.trimStart === 'number' && Number.isFinite(spec.trimStart) ? spec.trimStart : 0;
      const start = Math.max(0, Math.min(Math.max(0, meta.seconds - 0.4), rawStart));
      const rawEnd =
        typeof spec.trimEnd === 'number' && Number.isFinite(spec.trimEnd) && spec.trimEnd > 0
          ? spec.trimEnd
          : meta.seconds;
      const end = Math.max(start + 0.4, Math.min(meta.seconds, rawEnd));
      const segDur = Math.max(0.4, end - start);

      const segName = `seg-${String(i).padStart(3, '0')}.mp4`;
      const hasShotVoice = Boolean(spec.audioPath && existsSync(spec.audioPath));
      const subtitlePng =
        burnSubtitles && spec.subtitle?.trim()
          ? await renderSubtitleOverlayPng(
              spec.subtitle,
              workDir,
              `sub-${i}`,
              width,
              height,
              opts.subtitleStyle ?? 'card'
            )
          : null;

      // 输入组装：0 = 视频，1 = 静音或原声/配音，可选 2 = 字幕 PNG
      const inputs: string[] = [];
      if (start > 0.01) inputs.push('-ss', start.toFixed(3));
      inputs.push('-i', spec.path);

      let nextInputIdx = 1;
      let nullAudioIdx: number | null = null;
      if (!meta.audio) {
        inputs.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
        nullAudioIdx = nextInputIdx++;
      }

      let voiceIdx: number | null = null;
      if (hasShotVoice && spec.audioPath) {
        inputs.push('-i', spec.audioPath);
        voiceIdx = nextInputIdx++;
      }

      let subIdx: number | null = null;
      if (subtitlePng) {
        inputs.push('-loop', '1', '-i', subtitlePng);
        subIdx = nextInputIdx++;
      }

      const filters: string[] = [];
      const baseVideoFilter = `scale=${width}:${height}:force_original_aspect_ratio=decrease,crop=trunc(iw/2)*2:trunc(ih/2)*2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p`;
      if (subIdx !== null) {
        const bandHeight = Math.round(height * 0.16);
        filters.push(`[0:v]${baseVideoFilter}[vbase]`);
        filters.push(`[vbase][${subIdx}:v]overlay=0:${height - bandHeight}:shortest=1[vout]`);
      } else {
        filters.push(`[0:v]${baseVideoFilter}[vout]`);
      }

      const baseAudioStream = meta.audio ? '[0:a]' : `[${nullAudioIdx}:a]`;
      if (voiceIdx !== null && spec.muteGeneratedVoice) {
        // 音频引导生成的视频可能复述台词，合成只保留原配音。
        filters.push(`[${voiceIdx}:a]aresample=48000,atrim=start=${start},asetpts=PTS-STARTPTS,aformat=channel_layouts=stereo,apad[aout]`);
      } else if (voiceIdx !== null) {
        // 原声压低至 0.35（闪避），清晰叠加单镜配音
        filters.push(`${baseAudioStream}aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo,volume=0.35,apad[abed]`);
        filters.push(`[${voiceIdx}:a]aresample=48000,aformat=channel_layouts=stereo,volume=1.0,apad[avoice]`);
        filters.push(`[abed][avoice]amix=inputs=2:duration=first,volume=2,alimiter=level=0:limit=0.98[aout]`);
      } else {
        filters.push(`${baseAudioStream}aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo,apad[aout]`);
      }

      await runVideoEncoder(
        [
          ...inputs,
          '-filter_complex',
          filters.join(';'),
          '-map',
          '[vout]',
          '-map',
          '[aout]',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '20',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-ar',
          '48000',
          '-ac',
          '2',
          '-t',
          segDur.toFixed(3),
          segName,
        ],
        workDir,
        opts.signal
      );

      assertNotAborted();
      const segInfo = await probeCanvasClip(join(workDir, segName));
      normalizedSegs.push({ name: segName, duration: segInfo.seconds });
    }

    const audioPaths = (opts.audioPaths ?? []).filter((p) => typeof p === 'string' && p.trim().length > 0 && existsSync(p));
    const mergedTarget = audioPaths.length > 0 ? join(workDir, 'merged.mp4') : outputPath;

    const txKey = opts.transition && opts.transition !== 'none' ? VALID_XFADE[opts.transition] : null;
    const minSegDur = Math.min(...normalizedSegs.map((s) => s.duration));
    const reqTxDur = typeof opts.transitionDuration === 'number' && Number.isFinite(opts.transitionDuration) ? opts.transitionDuration : 0.45;
    const txDur = Math.max(0.15, Math.min(reqTxDur, minSegDur * 0.4));

    assertNotAborted();
    report(72, txKey && normalizedSegs.length >= 2 && minSegDur >= 0.8
      ? `正在转场拼接 ${normalizedSegs.length} 个镜头…`
      : `正在无缝拼接 ${normalizedSegs.length} 个镜头…`);

    if (txKey && normalizedSegs.length >= 2 && minSegDur >= 0.8) {
      // 画面叠化与音频交叉淡变
      const txInputs: string[] = [];
      for (const seg of normalizedSegs) {
        txInputs.push('-i', seg.name);
      }
      const vChains: string[] = [];
      const aChains: string[] = [];
      let prevV = '[0:v]';
      let prevA = '[0:a]';
      let cumDur = normalizedSegs[0].duration;

      for (let i = 1; i < normalizedSegs.length; i += 1) {
        const offset = Math.max(0.05, cumDur - txDur);
        const outV = i === normalizedSegs.length - 1 ? '[vfinal]' : `[vx${i}]`;
        const outA = i === normalizedSegs.length - 1 ? '[afinal]' : `[ax${i}]`;
        // Only blend the overlap so older bundled encoders can render transitions without xfade.
        const start = offset.toFixed(3), duration = txDur.toFixed(3);
        const progress = `min(1,T/${duration})`;
        const blend = txKey === 'wipeleft' ? `if(gte(X,W*(1-${progress})),B,A)`
          : txKey === 'dissolve' ? `if(lt(mod(abs(sin(X*12.9898+Y*78.233)*43758.5453),1),${progress}),B,A)`
          : `A*(1-${progress})+B*${progress}`;
        vChains.push(
          `${prevV}split[head${i}][tail${i}]`,
          `[head${i}]trim=end=${start},setpts=PTS-STARTPTS[pre${i}]`,
          `[tail${i}]trim=start=${start},setpts=PTS-STARTPTS[left${i}]`,
          `[${i}:v]split[front${i}][back${i}]`,
          `[front${i}]trim=end=${duration},setpts=PTS-STARTPTS[right${i}]`,
          `[back${i}]trim=start=${duration},setpts=PTS-STARTPTS[post${i}]`,
          `[left${i}][right${i}]blend=all_expr='${blend}':shortest=1[mix${i}]`,
          `[pre${i}][mix${i}][post${i}]concat=n=3:v=1:a=0${outV}`
        );
        aChains.push(`${prevA}[${i}:a]acrossfade=d=${txDur.toFixed(3)}:c1=tri:c2=tri${outA}`);
        prevV = outV;
        prevA = outA;
        cumDur = offset + normalizedSegs[i].duration;
      }

      await runVideoEncoder(
        [
          ...txInputs,
          '-filter_complex',
          [...vChains, ...aChains].join(';'),
          '-map',
          '[vfinal]',
          '-map',
          '[afinal]',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '19',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-movflags',
          '+faststart',
          mergedTarget,
        ],
        workDir,
        opts.signal
      );
    } else {
      // 快速无缝硬切拼接
      writeFileSync(
        join(workDir, 'concat.txt'),
        normalizedSegs.map((s) => `file '${s.name}'`).join('\n'),
        'utf8'
      );

      await runVideoEncoder(
        [
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          'concat.txt',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '19',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-movflags',
          '+faststart',
          mergedTarget,
        ],
        workDir,
        opts.signal
      );
    }

    if (audioPaths.length > 0) {
      assertNotAborted();
      report(86, opts.bgmDucking !== false ? '正在执行 BGM 人声自动闪避与混音…' : '正在混入背景音乐…');
      const mergedMeta = await probeCanvasClip(mergedTarget);
      const bgmFiles = audioPaths.slice(0, 4);
      const mixArgs = ['-i', mergedTarget];
      for (const aud of bgmFiles) {
        mixArgs.push('-stream_loop', '-1', '-i', aud);
      }
      const { filters, outputLabel } = buildBgmMixFilterComplex({
        audioCount: bgmFiles.length,
        durationSeconds: mergedMeta.seconds,
        bgmVolume: opts.bgmVolume,
        bgmDucking: opts.bgmDucking,
      });
      mixArgs.push(
        '-filter_complex',
        filters.join(';'),
        '-map',
        '0:v:0',
        '-map',
        outputLabel,
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        outputPath
      );
      await runVideoEncoder(mixArgs, workDir, opts.signal);
    }

    assertNotAborted();
    report(95, '正在提取成片封面…');
    const finalMeta = await probeCanvasClip(outputPath);
    const posterName = opts.outputFilename.replace(/\.mp4$/i, '_poster.jpg');
    const posterPath = await extractCanvasVideoFrame(outputPath, opts.outputDir, posterName, 'first');
    report(100, '成片合成完成');

    return {
      filePath: outputPath,
      posterPath,
      durationSeconds: Math.round(finalMeta.seconds * 100) / 100,
      clipCount: specs.length,
      aspectRatio: ratio,
    };
  } catch (err) {
    if (opts.signal?.aborted) {
      await rm(outputPath, { force: true, maxRetries: 3, retryDelay: 120 }).catch(() => {});
    }
    throw err;
  } finally {
    await rm(workDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 }).catch(() => {});
  }
}
