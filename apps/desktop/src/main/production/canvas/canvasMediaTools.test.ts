import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/gravity-test-userdata', isReady: () => false },
}));

import { probeCanvasClip } from './canvasReel';
import {
  createCanvasTitleCard,
  cropCanvasVideo,
  extractCanvasVideoAudio,
  trimCanvasVideo,
} from './canvasMediaTools';

let workDir = '';

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'gravity-canvas-tools-'));
});

afterEach(async () => {
  if (workDir) {
    await rm(workDir, { recursive: true, force: true });
  }
});

describe('main/production/canvas/canvasMediaTools (真实 sharp + FFmpeg 离线链路)', () => {
  it('离线渲染标题卡 MP4，并串行验证单镜裁剪、1:1 画幅裁切与独立 MP3 音轨提取', async () => {
    // 1. sharp SVG -> PNG + FFmpeg 标题卡 MP4
    const card = await createCanvasTitleCard({
      title: 'Gravity 节点画布',
      subtitle: '离线 FFmpeg 专业工具箱实测',
      badge: 'PHASE 3',
      theme: 'obsidian',
      aspectRatio: '9:16',
      durationSeconds: 2.4,
      outputDir: workDir,
      outputFilename: 'title_card.mp4',
    });

    expect(card.posterPath).toBeTruthy();
    const cardMeta = await probeCanvasClip(card.filePath);
    expect(cardMeta.width).toBe(720);
    expect(cardMeta.height).toBe(1280);
    expect(cardMeta.audio).toBe(true);
    expect(cardMeta.seconds).toBeGreaterThanOrEqual(2.0);

    // 2. 单镜精准裁剪（0.4s -> 1.6s）
    const trimmed = await trimCanvasVideo({
      videoPath: card.filePath,
      startSeconds: 0.4,
      endSeconds: 1.6,
      outputDir: workDir,
      outputFilename: 'trimmed.mp4',
    });
    expect(trimmed.posterPath).toBeTruthy();
    const trimmedMeta = await probeCanvasClip(trimmed.filePath);
    expect(trimmedMeta.seconds).toBeGreaterThanOrEqual(0.9);
    expect(trimmedMeta.seconds).toBeLessThanOrEqual(1.6);

    // 3. 1:1 智能居中画幅裁切
    const cropped = await cropCanvasVideo({
      videoPath: trimmed.filePath,
      aspectRatio: '1:1',
      outputDir: workDir,
      outputFilename: 'cropped_square.mp4',
    });
    const croppedMeta = await probeCanvasClip(cropped.filePath);
    expect(croppedMeta.width).toBe(1080);
    expect(croppedMeta.height).toBe(1080);
    expect(cropped.aspectRatio).toBe('1:1');

    // 4. 从视频提取独立 MP3 音轨
    const audio = await extractCanvasVideoAudio({
      videoPath: trimmed.filePath,
      outputDir: workDir,
      outputFilename: 'extracted.mp3',
    });
    const audioStat = await stat(audio.filePath);
    expect(audioStat.size).toBeGreaterThan(512);
    expect(audio.durationSeconds).toBeGreaterThan(0);
  });
});
