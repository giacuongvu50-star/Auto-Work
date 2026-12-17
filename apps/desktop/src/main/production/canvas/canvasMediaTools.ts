import { randomUUID } from 'node:crypto';
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import sharp from 'sharp';
import { checkedAssetPath } from '../../assets/library/assetOpen';
import { runVideoEncoder } from '../../media/video/explainerRender';
import { addAsset, getActiveProfileId } from '../../repo';
import { extractCanvasVideoFrame, probeCanvasClip } from './canvasReel';

export type CanvasCropRatio = '9:16' | '3:4' | '16:9' | '1:1' | '4:3';
export type CanvasTitleCardTheme = 'obsidian' | 'sunrise' | 'editorial' | 'emerald';

export interface CanvasVideoToolResult {
  filePath: string;
  posterPath: string | null;
  durationSeconds: number;
  aspectRatio?: string;
  assetId?: string;
}

export interface CanvasAudioExtractResult {
  filePath: string;
  durationSeconds: number;
}

const CROP_SIZES: Record<CanvasCropRatio, [number, number]> = {
  '9:16': [720, 1280],
  '3:4': [960, 1280],
  '16:9': [1280, 720],
  '1:1': [1080, 1080],
  '4:3': [1280, 960],
};

const TITLE_THEMES: Record<
  CanvasTitleCardTheme,
  {
    bgStart: string;
    bgEnd: string;
    glow: string;
    badgeBg: string;
    badgeText: string;
    titleColor: string;
    subtitleColor: string;
    accentLine: string;
  }
> = {
  obsidian: {
    bgStart: '#0d0f1a',
    bgEnd: '#1e1b4b',
    glow: '#8b5cf6',
    badgeBg: 'rgba(139, 92, 246, 0.25)',
    badgeText: '#ddd6fe',
    titleColor: '#ffffff',
    subtitleColor: '#cbd5e1',
    accentLine: '#a78bfa',
  },
  sunrise: {
    bgStart: '#1f1210',
    bgEnd: '#7c2d12',
    glow: '#f59e0b',
    badgeBg: 'rgba(251, 191, 36, 0.24)',
    badgeText: '#fef3c7',
    titleColor: '#fffbeb',
    subtitleColor: '#fde68a',
    accentLine: '#fbbf24',
  },
  editorial: {
    bgStart: '#f8fafc',
    bgEnd: '#e2e8f0',
    glow: '#6366f1',
    badgeBg: 'rgba(79, 70, 229, 0.12)',
    badgeText: '#4338ca',
    titleColor: '#0f172a',
    subtitleColor: '#475569',
    accentLine: '#4f46e5',
  },
  emerald: {
    bgStart: '#041b15',
    bgEnd: '#065f46',
    glow: '#10b981',
    badgeBg: 'rgba(16, 185, 129, 0.24)',
    badgeText: '#d1fae5',
    titleColor: '#ecfdf5',
    subtitleColor: '#a7f3d0',
    accentLine: '#34d399',
  },
};

function escapeXml(str: string): string {
  return str.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function wrapLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const clean = text.replace(/\r/g, '').trim();
  if (!clean) return [];
  const rawLines = clean.split('\n').map((l) => l.trim()).filter(Boolean);
  const out: string[] = [];
  for (const para of rawLines) {
    let cursor = 0;
    while (cursor < para.length && out.length < maxLines) {
      out.push(para.slice(cursor, cursor + maxCharsPerLine));
      cursor += maxCharsPerLine;
    }
  }
  return out.slice(0, maxLines);
}

/** 本地 FFmpeg 单镜精准裁剪（无损兼容后续 xfade 拼接） */
export async function trimCanvasVideo(opts: {
  videoPath: string;
  startSeconds: number;
  endSeconds: number;
  outputDir: string;
  outputFilename: string;
}): Promise<CanvasVideoToolResult> {
  await mkdir(opts.outputDir, { recursive: true });
  const info = await probeCanvasClip(opts.videoPath);
  const start = Math.max(0, Math.min(info.seconds - 0.3, Number(opts.startSeconds) || 0));
  const rawEnd = Number(opts.endSeconds);
  const end = Math.max(start + 0.3, Math.min(info.seconds, Number.isFinite(rawEnd) ? rawEnd : info.seconds));
  const span = Math.max(0.3, end - start);

  const outPath = join(opts.outputDir, opts.outputFilename);
  const args: string[] = ['-ss', start.toFixed(3), '-t', span.toFixed(3), '-i', opts.videoPath];

  if (!info.audio) {
    args.push('-f', 'lavfi', '-t', span.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
  }

  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-shortest',
    '-movflags',
    '+faststart',
    opts.outputFilename
  );

  await runVideoEncoder(args, opts.outputDir);
  const posterPath = await extractCanvasVideoFrame(
    outPath,
    opts.outputDir,
    `${opts.outputFilename}.jpg`,
    'first'
  );
  const finalMeta = await probeCanvasClip(outPath).catch(() => ({ seconds: span }));

  return {
    filePath: outPath,
    posterPath,
    durationSeconds: Math.round(finalMeta.seconds * 10) / 10,
  };
}

/** 本地 FFmpeg 智能居中画幅比例裁切（9:16 / 16:9 / 1:1 / 4:3） */
export async function cropCanvasVideo(opts: {
  videoPath: string;
  aspectRatio: CanvasCropRatio;
  outputDir: string;
  outputFilename: string;
}): Promise<CanvasVideoToolResult> {
  await mkdir(opts.outputDir, { recursive: true });
  const size = CROP_SIZES[opts.aspectRatio] ?? CROP_SIZES['9:16'];
  const [width, height] = size;
  const info = await probeCanvasClip(opts.videoPath);

  const outPath = join(opts.outputDir, opts.outputFilename);
  const vf = `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`;
  const args: string[] = ['-i', opts.videoPath];

  if (!info.audio) {
    args.push(
      '-f',
      'lavfi',
      '-t',
      info.seconds.toFixed(3),
      '-i',
      'anullsrc=channel_layout=stereo:sample_rate=44100'
    );
  }

  args.push(
    '-vf',
    vf,
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-shortest',
    '-movflags',
    '+faststart',
    opts.outputFilename
  );

  await runVideoEncoder(args, opts.outputDir);
  const posterPath = await extractCanvasVideoFrame(
    outPath,
    opts.outputDir,
    `${opts.outputFilename}.jpg`,
    'first'
  );

  return {
    filePath: outPath,
    posterPath,
    durationSeconds: Math.round(info.seconds * 10) / 10,
    aspectRatio: opts.aspectRatio,
  };
}

/** 本地 FFmpeg 从视频提取独立 MP3 音轨 */
export async function extractCanvasVideoAudio(opts: {
  videoPath: string;
  outputDir: string;
  outputFilename: string;
}): Promise<CanvasAudioExtractResult> {
  await mkdir(opts.outputDir, { recursive: true });
  const info = await probeCanvasClip(opts.videoPath);
  if (!info.audio) {
    throw new Error('该视频片段不包含音轨，无法提取独立音频');
  }

  const outPath = join(opts.outputDir, opts.outputFilename);
  await runVideoEncoder(
    ['-i', opts.videoPath, '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', opts.outputFilename],
    opts.outputDir
  );
  const fstat = await stat(outPath);
  if (fstat.size < 256) {
    throw new Error('音频提取产物异常，请检查原视频音轨');
  }

  return {
    filePath: outPath,
    durationSeconds: Math.round(info.seconds * 10) / 10,
  };
}

/** 本地 sharp + FFmpeg 离线生成高质感片头/片尾/口播金句标题卡 MP4 */
export async function createCanvasTitleCard(opts: {
  title: string;
  subtitle?: string;
  badge?: string;
  theme?: CanvasTitleCardTheme;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  durationSeconds?: number;
  outputDir: string;
  outputFilename: string;
}): Promise<CanvasVideoToolResult> {
  const cleanTitle = opts.title.trim();
  if (!cleanTitle) {
    throw new Error('标题卡主标题不能为空');
  }

  await mkdir(opts.outputDir, { recursive: true });
  const ratio: '9:16' | '16:9' | '1:1' =
    opts.aspectRatio === '16:9' || opts.aspectRatio === '1:1' ? opts.aspectRatio : '9:16';
  const [width, height] = CROP_SIZES[ratio];
  const duration = Math.max(1.5, Math.min(10, Number(opts.durationSeconds) || 3));
  const theme = TITLE_THEMES[opts.theme ?? 'obsidian'] ?? TITLE_THEMES.obsidian;

  const isPortrait = height > width;
  const titleFontSize = isPortrait ? 64 : 68;
  const subFontSize = isPortrait ? 30 : 32;
  const titleLines = wrapLines(cleanTitle, isPortrait ? 10 : 18, 3);
  const subLines = wrapLines(opts.subtitle ?? '', isPortrait ? 18 : 30, 2);
  const badgeText = (opts.badge ?? '').trim().slice(0, 24);

  const centerX = Math.round(width / 2);
  const titleLineHeight = Math.round(titleFontSize * 1.32);
  const subLineHeight = Math.round(subFontSize * 1.45);
  const totalTextHeight =
    titleLines.length * titleLineHeight +
    (subLines.length > 0 ? 28 + subLines.length * subLineHeight : 0) +
    (badgeText ? 64 : 0);
  let cursorY = Math.round((height - totalTextHeight) / 2);

  const badgeSvg = badgeText
    ? (() => {
        const pillW = Math.min(width - 120, Math.max(180, badgeText.length * 26 + 56));
        const pillX = Math.round((width - pillW) / 2);
        const pillY = cursorY;
        cursorY += 72;
        return `
          <rect x="${pillX}" y="${pillY}" width="${pillW}" height="44" rx="22" fill="${theme.badgeBg}" />
          <text x="${centerX}" y="${pillY + 29}" text-anchor="middle" fill="${theme.badgeText}" font-size="22" font-weight="600" font-family="PingFang SC, Hiragino Sans GB, Microsoft YaHei, Noto Sans CJK SC, sans-serif">${escapeXml(badgeText)}</text>
        `;
      })()
    : '';

  const titleSvg = titleLines
    .map((line, idx) => {
      const y = cursorY + titleFontSize + idx * titleLineHeight;
      return `<text x="${centerX}" y="${y}" text-anchor="middle" fill="${theme.titleColor}" font-size="${titleFontSize}" font-weight="700" font-family="PingFang SC, Hiragino Sans GB, Microsoft YaHei, Noto Sans CJK SC, sans-serif">${escapeXml(line)}</text>`;
    })
    .join('\n');

  cursorY += titleLines.length * titleLineHeight + 18;

  const lineSvg = `<rect x="${centerX - 44}" y="${cursorY}" width="88" height="4" rx="2" fill="${theme.accentLine}" opacity="0.9" />`;
  cursorY += 28;

  const subSvg = subLines
    .map((line, idx) => {
      const y = cursorY + subFontSize + idx * subLineHeight;
      return `<text x="${centerX}" y="${y}" text-anchor="middle" fill="${theme.subtitleColor}" font-size="${subFontSize}" font-weight="400" font-family="PingFang SC, Hiragino Sans GB, Microsoft YaHei, Noto Sans CJK SC, sans-serif">${escapeXml(line)}</text>`;
    })
    .join('\n');

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${theme.bgStart}" />
      <stop offset="100%" stop-color="${theme.bgEnd}" />
    </linearGradient>
    <radialGradient id="glowGrad" cx="50%" cy="38%" r="55%">
      <stop offset="0%" stop-color="${theme.glow}" stop-opacity="0.32" />
      <stop offset="100%" stop-color="${theme.glow}" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bgGrad)" />
  <rect width="${width}" height="${height}" fill="url(#glowGrad)" />
  <rect x="36" y="36" width="${width - 72}" height="${height - 72}" rx="28" fill="none" stroke="${theme.accentLine}" stroke-opacity="0.22" stroke-width="2" />
  ${badgeSvg}
  ${titleSvg}
  ${lineSvg}
  ${subSvg}
</svg>`;

  const posterName = `${opts.outputFilename}.png`;
  const posterPath = join(opts.outputDir, posterName);
  await sharp(Buffer.from(svg)).png().toFile(posterPath);

  const fadeDur = Math.min(0.45, duration / 4);
  const fadeOutStart = Math.max(0.2, duration - fadeDur);
  const vf = `fade=t=in:st=0:d=${fadeDur.toFixed(2)},fade=t=out:st=${fadeOutStart.toFixed(2)}:d=${fadeDur.toFixed(2)}`;

  await runVideoEncoder(
    [
      '-loop',
      '1',
      '-t',
      duration.toFixed(2),
      '-i',
      posterName,
      '-f',
      'lavfi',
      '-t',
      duration.toFixed(2),
      '-i',
      'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-vf',
      vf,
      '-r',
      '30',
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '19',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-ar',
      '44100',
      '-ac',
      '2',
      '-shortest',
      '-movflags',
      '+faststart',
      opts.outputFilename,
    ],
    opts.outputDir
  );

  return {
    filePath: join(opts.outputDir, opts.outputFilename),
    posterPath,
    durationSeconds: Math.round(duration * 10) / 10,
    aspectRatio: ratio,
  };
}

// ---- IPC 动作封装（带受控路径校验与资产库入库） ----

async function resolveCanvasToolsEnv(canvasId: string) {
  const profileId = (await getActiveProfileId()) || 'default';
  const assetRoot = join(app.getPath('userData'), 'assets', profileId);
  const toolsDir = join(assetRoot, 'canvas', canvasId, 'tools');
  await mkdir(toolsDir, { recursive: true });
  return { profileId, assetRoot, toolsDir };
}

export async function trimCanvasVideoAction(
  canvasId: string,
  input: { videoPath: string; startSeconds: number; endSeconds: number; title?: string }
): Promise<CanvasVideoToolResult> {
  const { profileId, assetRoot, toolsDir } = await resolveCanvasToolsEnv(canvasId);
  const safeVideo = await checkedAssetPath(assetRoot, input.videoPath, 'media');
  const filename = `trim_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.mp4`;
  const res = await trimCanvasVideo({
    videoPath: safeVideo,
    startSeconds: input.startSeconds,
    endSeconds: input.endSeconds,
    outputDir: toolsDir,
    outputFilename: filename,
  });

  const assetId = `asset_${randomUUID().slice(0, 12)}`;
  await addAsset({
    id: assetId,
    profileId,
    kind: 'generated',
    type: 'video',
    title: input.title?.trim() || '画布裁剪片段',
    filePath: res.filePath,
    tags: ['canvas', 'canvas-trim', `canvas:${canvasId}`],
    createdAt: Date.now(),
  }).catch(() => {});

  return { ...res, assetId };
}

export async function cropCanvasVideoAction(
  canvasId: string,
  input: { videoPath: string; aspectRatio: CanvasCropRatio; title?: string }
): Promise<CanvasVideoToolResult> {
  const { profileId, assetRoot, toolsDir } = await resolveCanvasToolsEnv(canvasId);
  const safeVideo = await checkedAssetPath(assetRoot, input.videoPath, 'media');
  const filename = `crop_${input.aspectRatio.replace(':', 'x')}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.mp4`;
  const res = await cropCanvasVideo({
    videoPath: safeVideo,
    aspectRatio: input.aspectRatio,
    outputDir: toolsDir,
    outputFilename: filename,
  });

  const assetId = `asset_${randomUUID().slice(0, 12)}`;
  await addAsset({
    id: assetId,
    profileId,
    kind: 'generated',
    type: 'video',
    title: input.title?.trim() || `裁切 ${input.aspectRatio}`,
    filePath: res.filePath,
    tags: ['canvas', 'canvas-crop', `canvas:${canvasId}`],
    createdAt: Date.now(),
  }).catch(() => {});

  return { ...res, assetId };
}

export async function extractCanvasAudioAction(
  canvasId: string,
  input: { videoPath: string }
): Promise<CanvasAudioExtractResult> {
  const { assetRoot, toolsDir } = await resolveCanvasToolsEnv(canvasId);
  const safeVideo = await checkedAssetPath(assetRoot, input.videoPath, 'media');
  const filename = `audio_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.mp3`;
  return extractCanvasVideoAudio({
    videoPath: safeVideo,
    outputDir: toolsDir,
    outputFilename: filename,
  });
}

export async function createCanvasTitleCardAction(
  canvasId: string,
  input: {
    title: string;
    subtitle?: string;
    badge?: string;
    theme?: CanvasTitleCardTheme;
    aspectRatio?: '9:16' | '16:9' | '1:1';
    durationSeconds?: number;
  }
): Promise<CanvasVideoToolResult> {
  const { profileId, toolsDir } = await resolveCanvasToolsEnv(canvasId);
  const filename = `title_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.mp4`;
  const res = await createCanvasTitleCard({
    ...input,
    outputDir: toolsDir,
    outputFilename: filename,
  });

  const assetId = `asset_${randomUUID().slice(0, 12)}`;
  await addAsset({
    id: assetId,
    profileId,
    kind: 'generated',
    type: 'video',
    title: `标题卡 · ${input.title.trim().slice(0, 24)}`,
    filePath: res.filePath,
    tags: ['canvas', 'canvas-title-card', `canvas:${canvasId}`],
    createdAt: Date.now(),
  }).catch(() => {});

  return { ...res, assetId };
}
