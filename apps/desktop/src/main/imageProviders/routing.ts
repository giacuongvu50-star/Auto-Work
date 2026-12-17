import { imageModelForQuality, type ImageQuality, type ImageModelId } from '@gravity/core';
/** Quality is independent from style. Legacy jobs retain their previous MiniMax tier. */
export function routeImageGeneration(input: {quality?: string; modelId?: string; style?: string}): {quality:ImageQuality;source:'minimax';modelId:ImageModelId} {
  if (input.quality !== undefined && input.quality !== 'quick' && input.quality !== 'standard') throw new Error('请选择有效的图片质量');
  const quality = input.quality ?? (input.modelId === 'image-01-live' && !input.style ? 'quick' : 'standard');
  return {quality, source:'minimax', modelId:imageModelForQuality(quality,input.style)};
}
