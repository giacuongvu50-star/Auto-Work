import { assetDisposition, reorderPaths } from "./assetDisposition";
import { useEffect, useRef, useState } from "react";
import type { Asset } from "@gravity/core";
import { ArrowUp, ArrowDown, CheckCircle2, GripVertical, ImageOff, Maximize2, X } from "lucide-react";
import { fileUrl } from "@/lib/fileUrl";
import "./publish-image-picker.css";

function ImagePreview({ asset }: { asset: Asset }) {
  const [failed, setFailed] = useState(false);
  return failed || !asset.filePath
    ? <div className="gravity-publish-image-unavailable"><ImageOff size={24}/><span>图片暂时无法读取</span></div>
    : <img src={fileUrl(asset.filePath)} alt={asset.title} loading="lazy" onError={() => setFailed(true)}/>;
}

function LargePreview({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="gravity-publish-image-dialog" aria-label="配图大图预览" onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div><header><strong>{asset.title}</strong><button type="button" aria-label="关闭图片预览" onClick={onClose}><X size={20}/></button></header><ImagePreview key={asset.filePath} asset={asset}/></div>
  </dialog>;
}

export default function PublishImagePicker({ assets, paths, onChange, variantId, disabled = false }: {
  assets: Asset[]; variantId?: string; paths: string[]; onChange: (paths: string[]) => void; disabled?: boolean;
}) {
  const dragging=useRef<number|null>(null);
  const [moveFeedback, setMoveFeedback] = useState<{path:string;from:number;to:number;order:string}|null>(null);
  function move(from:number,to:number) {
    if(disabled || from===to || from<0 || to<0 || from>=paths.length || to>=paths.length)return;
    const next=reorderPaths(paths,from,to);
    onChange(next);
    setMoveFeedback({path:paths[from],from,to,order:JSON.stringify(next)});
  }
  const feedback=moveFeedback?.order===JSON.stringify(paths)?moveFeedback:null;
  const [preview, setPreview] = useState<Asset | null>(null);
  return <div className="gravity-publish-image-picker">
    <p className="gravity-publish-image-count">已选 {paths.length} 张 · 点击图片勾选，数字表示上传顺序；可拖动下方列表排序</p>
    <div className="gravity-publish-sort-feedback" role="status" aria-live="polite" aria-atomic="true">
      {feedback ? <><CheckCircle2 size={17} aria-hidden="true"/><span>已将「{assets.find(asset=>asset.filePath===feedback.path)?.title??'配图'}」从第 {feedback.from+1} 张移到第 {feedback.to+1} 张，发布时按此顺序上传。</span></> : paths.length>1 ? <span>第 1 张最先上传；可用前移 / 后移按钮调整。</span> : null}
    </div>
    {paths.length>1 && <ol className="gravity-publish-sort-list" aria-label="发布配图顺序">{paths.map((path,index)=><li key={path} data-moved={feedback?.path===path} draggable={!disabled}
      onDragStart={event=>{if(disabled){event.preventDefault();return;}dragging.current=index;event.dataTransfer.setData("text/plain",path);event.dataTransfer.effectAllowed="move";}}
      onDragEnd={()=>{dragging.current=null;}}
      onDragOver={event=>{if(!disabled&&dragging.current!==null)event.preventDefault();}}
      onDrop={event=>{event.preventDefault();if(dragging.current!==null)move(dragging.current,index);dragging.current=null;}}>
      <GripVertical className="gravity-publish-sort-grip" size={17} aria-hidden="true"/>
      <span className="gravity-publish-sort-name" title={assets.find(asset=>asset.filePath===path)?.title??'配图'}><strong>{index+1}.</strong> {assets.find(asset=>asset.filePath===path)?.title??'配图'}</span>
      <div className="gravity-publish-sort-actions">{([-1,1] as const).map(delta=><button key={delta} type="button" disabled={disabled||index+delta<0||index+delta>=paths.length} aria-label={`第 ${index+1} 张${delta<0?'前移':'后移'}`} title={index+delta<0?'已经是第一张':index+delta>=paths.length?'已经是最后一张':delta<0?'向前移动一位':'向后移动一位'} onClick={()=>move(index,index+delta)}>{delta<0?<ArrowUp size={16} aria-hidden="true"/>:<ArrowDown size={16} aria-hidden="true"/>}{delta<0?'前移':'后移'}</button>)}</div>
    </li>)}</ol>}
    <div className="gravity-publish-image-grid">{assets.map(asset => {
      const order = paths.indexOf(asset.filePath ?? "");
      return <div key={asset.id} className="gravity-publish-image-card" data-selected={order >= 0}>
        <label>
          <div className="gravity-publish-image-thumb"><ImagePreview key={asset.filePath} asset={asset}/></div>
          <input type="checkbox" aria-label={asset.title} checked={order >= 0} disabled={disabled || !asset.filePath} onChange={event => { if (asset.filePath) onChange(event.target.checked ? [...paths, asset.filePath] : paths.filter(path => path !== asset.filePath)); }}/>
          {order >= 0 && <span className="gravity-publish-image-order" aria-hidden="true">{order + 1}</span>}
          <span className="text-xs text-muted-foreground">{assetDisposition(asset,assets,paths)} · 本任务{variantId && asset.tags?.includes(`variant:${variantId}`)?" · 当前方案":" · 历史素材"}</span><span className="gravity-publish-image-title" title={asset.title}>{asset.title}</span>
        </label>
        <button type="button" className="gravity-publish-image-expand" aria-label={`查看大图：${asset.title}`} onClick={() => setPreview(asset)}><Maximize2 size={15}/><span>查看大图</span></button>
      </div>;
    })}</div>
    {preview && <LargePreview asset={preview} onClose={() => setPreview(null)}/>}
  </div>;
}
