import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Asset } from '@gravity/core';
import type { CreativeDraft } from '../../media/reference/referenceCreative';
import { checkedAssetPath } from '../../assets/library/assetOpen';
import { renderReferenceImage } from '../../media/reference/referenceCreativeRender';

const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const fingerprint = (path: string) => digest(readFileSync(path));
type Preview={filePath:string;filePaths?:string[]};
const pending = new Map<string, Promise<Preview>>();
let queue: Promise<unknown> = Promise.resolve();

/** 只生成本地预览文件，不写素材记录、验收或额度。 */
export async function previewCreativeDraft(draft: CreativeDraft, assets: Asset[], root: string, check: () => void): Promise<Preview> {
  if (draft.kind !== 'image') throw Error('此预览仅用于图片排版');
  const materials = new Map<string, {path:string;type:'image'|'video'}>();
  for (const id of new Set(draft.plan.shots.map(s=>s.assetId))) {
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || !draft.materialIds.includes(id)) throw Error('预览素材编号无效');
    const asset = assets.find(a=>a.id===id && ['image','screenshot','video'].includes(a.type) && !a.tags?.includes('placeholder') && a.source!=='reference');
    if (!asset) throw Error('预览素材已失效，请重新准备方案');
    const path = await checkedAssetPath(root, asset.filePath);
    materials.set(id, {path, type:asset.type==='video'?'video':'image'});
  }
  const verify = () => {
    check();
    for (const [id, item] of materials) {
      if (fingerprint(item.path)!==draft.fingerprints?.[id]) throw Error('素材已改变，请重新准备方案后预览');
    }
  };
  verify();
  const key = digest(JSON.stringify(['image-preview-v2', draft.plan, [...materials].map(([id])=>[id,draft.fingerprints[id]])]));
  const dir = join(root, 'creative-preview', key);
  let work = pending.get(dir);
  if (!work) {
    work = queue.then(async () => {
      verify();
      const file = join(dir, draft.plan.imageDelivery?'image-01.png':'image.png'), meta = join(dir, 'preview.json');
      try {
        const checked = await checkedAssetPath(root, file);
        const saved=JSON.parse(readFileSync(meta,'utf8'));
        const files:string[]=saved.filePaths??[checked];
        if(files.length!==(draft.plan.imageDelivery?.count??1))throw Error('缓存页数不完整');
        for(const [i,path] of files.entries())if(fingerprint(await checkedAssetPath(root,path))!==saved.hashes?.[i])throw Error('缓存页损坏');
        return {filePath:checked,...(draft.plan.imageDelivery?{filePaths:files}:{})};
      } catch { /* 缓存缺失或损坏，重新本地排版。 */ }
      mkdirSync(dir, {recursive:true});
      const result = await renderReferenceImage(draft.plan, materials, dir, check);
      verify();
      const files=result.filePaths??[result.filePath];
      if(files.length!==(draft.plan.imageDelivery?.count??1))throw Error('图片预览尚未完成全部页');
      writeFileSync(meta, JSON.stringify({filePaths:files,hashes:files.map(fingerprint)}), {mode:0o600});
      return {filePath:await checkedAssetPath(root,result.filePath),...(draft.plan.imageDelivery?{filePaths:files}:{})};
    });
    pending.set(dir, work);
    queue = work.catch(()=>undefined);
    void work.finally(()=>{if(pending.get(dir)===work)pending.delete(dir);}).catch(()=>undefined);
  }
  const result = await work;
  verify();
  return result;
}
