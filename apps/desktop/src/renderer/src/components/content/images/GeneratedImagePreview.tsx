import { useEffect, useRef, useState } from "react";
import { Maximize2, X, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fileUrl } from "@/lib/fileUrl";

export default function GeneratedImagePreview({ filePath, title, unavailableText, onUnavailable, openLabel = '放大查看生成图片' }: { filePath: string; title: string; unavailableText?:string; onUnavailable?:()=>void; openLabel?:string }) {
  const [failed,setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  if(failed)return <p role="alert">{unavailableText??"图片预览加载失败，请在素材库检查原文件，或重新生成。"}</p>;
  return <>
    <button type="button" className="generation-image-open" aria-label={openLabel} onClick={() => setOpen(true)}>
      <img src={fileUrl(filePath)} alt={title} onError={()=>{setFailed(true);onUnavailable?.();}} className="generation-result-image" data-testid="studio-result-image" />
      <span><Maximize2 size={15} /> 点击放大查看</span>
    </button>
    {open && <ImageDialog filePath={filePath} title={title} close={() => setOpen(false)} />}
  </>;
}

function ImageDialog({ filePath, title, close }: { filePath: string; title: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [zoom, setZoom] = useState(1);
  const viewer = useRef<HTMLDivElement>(null);
  const [original, setOriginal] = useState(false);
  const [offset, setOffset] = useState({x:0,y:0});
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{id:number;x:number;y:number;left:number;top:number;offsetX:number;offsetY:number} | undefined>(undefined);
  const zoomRef = useRef(zoom); zoomRef.current = zoom;
  const offsetRef = useRef(offset); offsetRef.current = offset;
  function reset() { setZoom(1); setOriginal(false); setOffset({x:0,y:0}); }
  function currentScale() {
    const rect=viewer.current?.getBoundingClientRect();
    return original && size && rect ? size.width / Math.min(size.width,Math.max(1,rect.width-32),Math.max(1,rect.height-32)*size.width/size.height) : zoomRef.current;
  }
  function scaleTo(next:number, x=0, y=0) {
    if(original && viewer.current) {
      const rect=viewer.current.getBoundingClientRect(), imageRect=viewer.current.querySelector("img")?.getBoundingClientRect();
      zoomRef.current=currentScale();
      offsetRef.current=imageRect ? {x:imageRect.left+imageRect.width/2-rect.left-rect.width/2,y:imageRect.top+imageRect.height/2-rect.top-rect.height/2} : {x:0,y:0};
    }

    next = Math.max(1,Math.min(8,next));
    const ratio = next / zoomRef.current;
    const previous = offsetRef.current;
    const position = next === 1 ? {x:0,y:0} : {x:x-(x-previous.x)*ratio,y:y-(y-previous.y)*ratio};
    zoomRef.current=next; offsetRef.current=position;
    setOriginal(false); setOffset(position); setZoom(next);
  }
  const [size, setSize] = useState<{width:number;height:number}>();
  useEffect(() => {
    const element = viewer.current;
    if(!element)return;
    const wheel = (event:WheelEvent) => {
      event.preventDefault();
      const rect=element.getBoundingClientRect();
      scaleTo(currentScale()*Math.exp(-Math.max(-100,Math.min(100,event.deltaY))*.002),event.clientX-rect.left-rect.width/2,event.clientY-rect.top-rect.height/2);
    };
    element.addEventListener("wheel",wheel,{passive:false});
    return ()=>element.removeEventListener("wheel",wheel);
  },[original,size]);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="generation-image-dialog" aria-label={`图片预览：${title}`} onCancel={close}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="generation-image-dialog-body">
      <header><strong>{title}</strong><div>
        <Button variant="ghost" size="icon" aria-label="缩小图片" disabled={zoom === 1 && !original} onClick={() => scaleTo(currentScale()-.5)}><ZoomOut /></Button>
        <Button variant="ghost" size="sm" onClick={reset}>适应窗口</Button>
        <Button variant="ghost" size="sm" disabled={!size} onClick={() => {setOriginal(true);setZoom(1);setOffset({x:0,y:0});}}>原始尺寸</Button>
        <Button variant="ghost" size="icon" aria-label="放大图片" disabled={zoom >= 8} onClick={() => scaleTo(currentScale()+.5)}><ZoomIn /></Button>
        <Button autoFocus variant="ghost" size="icon" aria-label="关闭图片预览" onClick={close}><X /></Button>
      </div></header>
      <div ref={viewer} className={`generation-image-viewer ${dragging ? "is-dragging" : ""} ${original ? "is-original" : ""}`} tabIndex={0} role="region" aria-label="图片查看区域"
        onDoubleClick={reset}
        onKeyDown={event=>{if(["+","=","-","0","ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key)){event.preventDefault();if(event.key==="0")reset();else if(event.key==="-")scaleTo(currentScale()-.5);else if(event.key==="+"||event.key==="=")scaleTo(currentScale()+.5);else if(original && viewer.current){viewer.current.scrollLeft+=event.key==="ArrowLeft"?-40:event.key==="ArrowRight"?40:0;viewer.current.scrollTop+=event.key==="ArrowUp"?-40:event.key==="ArrowDown"?40:0;}else setOffset(previous=>({x:previous.x+(event.key==="ArrowLeft"?40:event.key==="ArrowRight"?-40:0),y:previous.y+(event.key==="ArrowUp"?40:event.key==="ArrowDown"?-40:0)}));}}}
        onPointerDown={event=>{if(event.button!==0 || drag.current)return;event.preventDefault();const element=event.currentTarget;element.setPointerCapture?.(event.pointerId);drag.current={id:event.pointerId,x:event.clientX,y:event.clientY,left:element.scrollLeft,top:element.scrollTop,offsetX:offset.x,offsetY:offset.y};setDragging(true);}}
        onPointerMove={event=>{const start=drag.current;if(!start||start.id!==event.pointerId)return;const dx=event.clientX-start.x,dy=event.clientY-start.y;if(original){event.currentTarget.scrollLeft=start.left-dx;event.currentTarget.scrollTop=start.top-dy;}else setOffset({x:start.offsetX+dx,y:start.offsetY+dy});}}
        onPointerUp={event=>{if(drag.current?.id!==event.pointerId)return;event.currentTarget.releasePointerCapture?.(event.pointerId);drag.current=undefined;setDragging(false);}}
        onPointerCancel={()=>{drag.current=undefined;setDragging(false);}}
        onLostPointerCapture={()=>{drag.current=undefined;setDragging(false);}}>
        <div className="generation-image-stage" style={original ? {} : {transform:`translate(${offset.x}px, ${offset.y}px) scale(${zoom})`}}>
        <img src={fileUrl(filePath)} alt={title} data-testid="studio-preview-image" onLoad={event=>setSize({width:event.currentTarget.naturalWidth,height:event.currentTarget.naturalHeight})} draggable={false} style={original && size ? {width:size.width,maxWidth:"none",maxHeight:"none"} : {}} />
        </div>
      </div>
      <footer>{original ? "原始尺寸" : zoom === 1 ? "适应窗口" : `${zoom.toFixed(2)} 倍放大`}{size && <span>原图 {size.width} × {size.height} 像素</span>}<span>滚轮缩放 · 拖拽查看 · 双击复位 · Esc 关闭</span></footer>
    </div>
  </dialog>;
}
