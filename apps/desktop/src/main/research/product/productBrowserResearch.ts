import {beginProductAssets,finishProductAssets} from './websiteAssets';
import { activeBrowserWorkspace } from '../../browserWorkspace';

export async function researchProduct(url: string, signal?: AbortSignal) {
  const workspace = await activeBrowserWorkspace();
  signal?.throwIfAborted();
  const scan=beginProductAssets(url).catch(()=>undefined);
  const result=await workspace.readProduct(url, signal ?? new AbortController().signal);
  if(!result.ok)return result;
  const assets=await scan;
  signal?.throwIfAborted();
  const assetNotice=assets===undefined?'官网素材采集失败，可在素材库重新同步':
    await finishProductAssets(assets,signal).catch(()=>'官网素材未能保存，请检查当前档案后重新同步');
  signal?.throwIfAborted();
  return {...result,assetNotice};
}
