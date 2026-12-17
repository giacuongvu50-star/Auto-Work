import { Fragment, useState } from "react";
import { formatZhihuBody, materialSlots, type Asset } from "@gravity/core";
import ZhihuImagePicker from "./ZhihuImagePicker";
import { fileUrl } from "@/lib/fileUrl";

export type ZhihuImages = (Asset | undefined)[];
/** 正文里的素材入口共用同一份选图结果，供发布助手按正文顺序上传。 */
export default function ZhihuArticle({ body, images, onChange, onCreateImage }: {
  body: string; images: ZhihuImages; onChange: (images: ZhihuImages) => void;
  onCreateImage?: (index: number, label: string) => void;
}) {
  const text = formatZhihuBody(body);
  const slots = materialSlots(text);
  const [selection, setSelection] = useState<{ body: string; index: number } | null>(null);
  const picking = selection?.body === body ? selection.index : null;
  const setPicking = (index: number | null) => setSelection(index === null ? null : { body, index });
  function select(index: number, asset: Asset) {
    const next = [...images];
    next[index] = asset;
    onChange(next);
  }
  return <div className="space-y-2 text-sm">
    <div className="selectable whitespace-pre-wrap leading-relaxed" data-testid="zhihu-article">
      {slots.map((slot, index) => <Fragment key={`${slot.start}-${index}`}>
        {text.slice(index ? slots[index - 1]!.end : 0, slot.start)}
        {index > 0 && slot.start === slots[index - 1]!.end && <span aria-hidden="true">　</span>}
        <button type="button" data-material-slot={index} className="text-primary underline underline-offset-2"
          onClick={() => setPicking(index)}>
          [素材：{slot.label}] {images[index] ? `已选 ${images[index]!.title}` : "点此选图"}
        </button>
        {images[index]?.filePath && <img src={fileUrl(images[index]!.filePath!)} alt={images[index]!.title} className="my-3 max-h-80 max-w-full rounded-lg object-contain" />}
      </Fragment>)}
      {slots.length ? text.slice(slots[slots.length - 1]!.end) : text}
    </div>
    {picking !== null && slots[picking] && <ZhihuImagePicker selectedAssetId={images[picking]?.id} usedImages={images.flatMap((asset,index)=>asset && slots[index] ? [{assetId:asset.id,label:`第 ${index+1} 处 · ${slots[index]!.label}`}] : [])} label={slots[picking]!.label} onClose={() => setPicking(null)} onSelect={asset => { select(picking, asset); setPicking(null); }} onCreate={onCreateImage ? () => { onCreateImage(picking, slots[picking]!.label); setPicking(null); } : undefined} />}
  </div>;
}
