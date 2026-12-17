import { describe, expect, it } from 'vitest';
import { runVideoEncoder } from '../../media/video/explainerRender';
import { buildBgmMixFilterComplex } from './canvasReel';

describe('buildBgmMixFilterComplex', () => {
  it('enables FFmpeg sidechaincompress auto-ducking by default', () => {
    const { filters, outputLabel } = buildBgmMixFilterComplex({
      audioCount: 1,
      durationSeconds: 12,
      bgmVolume: 0.26,
    });
    const joined = filters.join(';');
    expect(outputLabel).toBe('[aout]');
    expect(joined).toContain('asplit=2[voice_mix][voice_sc]');
    expect(joined).toContain('sidechaincompress=threshold=0.03:ratio=6:attack=40:release=320:makeup=1[bgm_ducked]');
    expect(joined).toContain('[voice_mix][bgm_ducked]amix=inputs=2');
    expect(joined).toContain('afade=t=out:st=10.800:d=1.200,volume=0.26');
  });

  it('uses flat BGM mix when bgmDucking is explicitly false', () => {
    const { filters } = buildBgmMixFilterComplex({
      audioCount: 1,
      durationSeconds: 8,
      bgmVolume: 0.4,
      bgmDucking: false,
    });
    const joined = filters.join(';');
    expect(joined).not.toContain('sidechaincompress');
    expect(joined).toContain('[0:a]volume=1.0[a0]');
    expect(joined).toContain('[a0][bgm_0]amix=inputs=2');
  });

  it('merges multiple BGM tracks before ducking and clamps volume bounds', () => {
    const { filters } = buildBgmMixFilterComplex({
      audioCount: 2,
      durationSeconds: 10,
      bgmVolume: 5,
      bgmDucking: true,
    });
    const joined = filters.join(';');
    expect(joined).toContain('volume=0.85[bgm_0]');
    expect(joined).toContain('volume=0.85[bgm_1]');
    expect(joined).toContain('[bgm_0][bgm_1]amix=inputs=2');
    expect(joined).toContain('[bgm_sum][voice_sc]sidechaincompress');
  });

  it('rejects immediately when AbortSignal is already aborted', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(runVideoEncoder(['-version'], process.cwd(), ctrl.signal)).rejects.toThrow('已取消成片合成');
  });
});
