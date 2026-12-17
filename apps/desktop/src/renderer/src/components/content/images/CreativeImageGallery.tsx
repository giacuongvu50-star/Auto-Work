import GeneratedImagePreview from './GeneratedImagePreview';
import '../workspace/drafts/creative-draft-preview.css';
export default function CreativeImageGallery({files,title,onUnavailable}:{files:string[];title:string;onUnavailable?:()=>void}){
 return <div className={files.length>1?'creative-image-series':'creative-draft-preview-canvas'}>
  {files.length>1&&<p className="creative-image-series-summary">共 {files.length} 张独立图片 · 按顺序逐张查看</p>}
  {files.map((file,i)=><div key={file} className="creative-image-series-page">{files.length>1&&<strong>第 {i+1} 张</strong>}<GeneratedImagePreview filePath={file} title={title+(files.length>1?' · 第'+(i+1)+'张':'')} openLabel={files.length>1?`放大查看第 ${i+1} 张`:'放大查看排版预览'} onUnavailable={onUnavailable}/></div>)}
 </div>;
}
export function creativeOutputFiles(output:{filePath?:string;body?:string}):string[]{
 try{const pages=JSON.parse(output.body??'{}').pages;if(Array.isArray(pages)&&pages.length&&pages.every(p=>typeof p.filePath==='string'))return pages.map(p=>p.filePath);}catch{}
 return output.filePath?[output.filePath]:[];
}
