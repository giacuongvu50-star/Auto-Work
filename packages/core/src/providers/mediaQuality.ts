import type { ImageModelId } from '../types';
import type { VideoModelId, VideoResolution } from './video';

export type ImageQuality = 'quick' | 'standard';
export type VideoQuality = 'standard' | 'fine' | 'ultra';
export const IMAGE_QUALITIES = [
  { id: 'standard', label: '通用写实', note: '适合产品展示、生活场景和写实摄影，侧重光影与材质。' },
  { id: 'quick', label: '风格插画', note: '适合手绘、漫画和创意配图，可在下方指定画风。' },
] as const;
export const VIDEO_QUALITIES = [
  { id: 'standard', label: '标准', note: '768P，适合预览和日常创作。' },
  { id: 'fine', label: '精细', note: '1080P；竖屏任务使用 2K，生成更慢、消耗更高。' },
  { id: 'ultra', label: '超清', note: '2K，适合最终成片；生成更慢，需要额外的视频按量额度。' },
] as const;
export function imageModelForQuality(quality: ImageQuality, style = ''): ImageModelId {
  return quality === 'quick' || style ? 'image-01-live' : 'image-01';
}
export function imageQualityFromModel(model: string): ImageQuality {
  return model === 'image-01-live' ? 'quick' : 'standard';
}
export function videoPresetForQuality(quality: VideoQuality, portrait = false): {modelId: VideoModelId; resolution: VideoResolution} {
  if (portrait || quality === 'ultra') return {modelId: 'MiniMax-H3', resolution: quality === 'standard' ? '768P' : '2K'};
  return {modelId: 'MiniMax-Hailuo-2.3', resolution: quality === 'fine' ? '1080P' : '768P'};
}
