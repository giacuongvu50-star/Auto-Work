import { describe, expect, it } from 'vitest';
import { imageModelForQuality, imageQualityFromModel, VIDEO_QUALITIES, videoPresetForQuality } from './mediaQuality';
import { defaultVideoDuration, isVideoDurationValid, isVideoResolutionValid } from './video';

describe('media quality routing', () => {
  it('routes image quality and preserves style support', () => {
    expect(imageModelForQuality('quick')).toBe('image-01-live');
    expect(imageModelForQuality('standard')).toBe('image-01');
    expect(imageModelForQuality('standard', '水彩')).toBe('image-01-live');
    expect(imageQualityFromModel('image-01-live')).toBe('quick');
    expect(imageQualityFromModel('image-01')).toBe('standard');
  });
  it('uses valid resolution and duration combinations for every tier and orientation', () => {
    for (const {id} of VIDEO_QUALITIES) for (const portrait of [false, true]) {
      const {modelId, resolution} = videoPresetForQuality(id, portrait);
      expect(isVideoResolutionValid(modelId, resolution)).toBe(true);
      expect(isVideoDurationValid(modelId, resolution, defaultVideoDuration(modelId, resolution))).toBe(true);
      if (portrait) expect(modelId).toBe('MiniMax-H3');
    }
    expect(videoPresetForQuality('fine')).toEqual({modelId:'MiniMax-Hailuo-2.3', resolution:'1080P'});
    expect(videoPresetForQuality('fine', true).resolution).toBe('2K');
  });
});
