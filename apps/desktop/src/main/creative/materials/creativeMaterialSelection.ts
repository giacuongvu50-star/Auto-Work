import { CREATIVE_MATERIAL_POOL_LIMIT } from '@gravity/core';
import type { Asset, CreativeKind } from '@gravity/core';

export const materialSelectionTag = (kind: CreativeKind) => `creative-material-selection:${kind}`;
export const selectableMaterial = (asset: Asset) => asset.source !== 'reference' &&
  ['image', 'screenshot', 'video'].includes(asset.type) && !!asset.filePath &&
  !/^[a-z][a-z0-9+.-]*:\/\//i.test(asset.filePath) &&
  !asset.tags?.some(tag => ['placeholder', 'creative-output'].includes(tag));

/** undefined 是尚未指定，空数组是用户明确取消全部关联，不能回退为全库。 */
export function readMaterialSelection(assets: Asset[], taskId: string, kind: CreativeKind): string[] | undefined {
  const record = assets.filter(a => a.taskId === taskId && a.tags?.includes(materialSelectionTag(kind))).sort((a,b) => b.createdAt-a.createdAt)[0];
  if (!record) return undefined;
  try {
    const raw = JSON.parse(record.body ?? '');
    const ids = Array.isArray(raw) ? raw : raw.media;
    if (!Array.isArray(ids) || ids.length > CREATIVE_MATERIAL_POOL_LIMIT || ids.some(id => typeof id !== 'string')) return [];
    return [...new Set(ids)] as string[];
  } catch { return []; }
}

export function validateMaterialSelection(ids: unknown, assets: Asset[]): string[] {
  if (!Array.isArray(ids) || ids.length > CREATIVE_MATERIAL_POOL_LIMIT || ids.some(id => typeof id !== 'string') || new Set(ids).size !== ids.length) throw Error(`本次素材池最多关联 ${CREATIVE_MATERIAL_POOL_LIMIT} 份不同的素材，与成品张数无关。`);
  if (ids.some(id => !assets.some(a => a.id === id && selectableMaterial(a)))) throw Error('所选素材已不可用，请重新从素材库选择。');
  return ids;
}
