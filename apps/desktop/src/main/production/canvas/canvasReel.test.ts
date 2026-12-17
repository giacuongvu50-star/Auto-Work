import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir() },
}));

import { runVideoEncoder } from '../../media/video/explainerRender';
import {
  extractCanvasFilmstrip,
  extractCanvasVideoFrame,
  probeCanvasClip,
  renderCanvasReelMp4,
  renderSilentAudioMp3,
} from './canvasReel';

describe('Gravity main-process canvas FFmpeg reel & tail frame synthesizer', () => {
  it.each(['fade', 'dissolve', 'wipeleft'] as const)('merges vertical clips with %s, poster and tail frame', async (transition) => {
    const workDir = mkdtempSync(join(tmpdir(), 'gravity-canvas-test-'));
    try {
      const clip1 = join(workDir, 'clip1.mp4');
      const clip2 = join(workDir, 'clip2.mp4');
      await runVideoEncoder(
        ['-f', 'lavfi', '-i', 'color=c=red:s=180x320:r=24', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', 'clip1.mp4'],
        workDir
      );
      await runVideoEncoder(
        ['-f', 'lavfi', '-i', 'color=c=blue:s=180x320:r=24', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', 'clip2.mp4'],
        workDir
      );

      const tail = await extractCanvasVideoFrame(clip1, workDir, 'tail1.jpg', 'last');
      expect(tail).not.toBeNull();
      expect(statSync(tail!).size).toBeGreaterThan(500);

      const strip = await extractCanvasFilmstrip(clip1, workDir, 5);
      expect(strip.frames.length).toBe(5);
      expect(strip.duration).toBeGreaterThanOrEqual(1.8);

      const voice1 = join(workDir, 'voice1.mp3');
      await renderSilentAudioMp3(voice1, 1.2, workDir);
      expect(statSync(voice1).size).toBeGreaterThan(500);

      const bgmTrack = join(workDir, 'bgm.mp3');
      await renderSilentAudioMp3(bgmTrack, 1.0, workDir);

      const res = await renderCanvasReelMp4({
        clips: [
          { path: clip1, trimStart: 0.2, trimEnd: 1.6, audioPath: voice1, subtitle: '第一镜测试字幕' },
          { path: clip2, trimStart: 0.1, trimEnd: 1.5, subtitle: '第二镜测试字幕' },
        ],
        audioPaths: [bgmTrack],
        bgmVolume: 0.22,
        subtitleStyle: 'outline',
        transition,
        transitionDuration: 0.4,
        outputDir: workDir,
        outputFilename: 'final_reel.mp4',
        aspectRatio: 'auto',
      });

      expect(res.aspectRatio).toBe('9:16');
      expect(res.clipCount).toBe(2);
      // 1.4s + 1.4s - 0.4s xfade ≈ 2.4s
      expect(res.durationSeconds).toBeGreaterThanOrEqual(2.0);
      expect(res.durationSeconds).toBeLessThanOrEqual(2.8);
      expect(statSync(res.filePath).size).toBeGreaterThan(2000);
      expect(res.posterPath).not.toBeNull();
      expect(statSync(res.posterPath!).size).toBeGreaterThan(500);

      const probed = await probeCanvasClip(res.filePath);
      expect(probed.audio).toBe(true);
      expect(probed.width).toBe(720);
      expect(probed.height).toBe(1280);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 60000);
});
