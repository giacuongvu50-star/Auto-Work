import { imageCardDisplayPoints, type ImageCardCopy } from "@gravity/core";
export default function ImageCardEditor({ value, onChange, disabled, label = "" }: { value: ImageCardCopy; onChange: (card: ImageCardCopy) => void; disabled: boolean; label?: string }) {
  return <div className="generation-card-editor">
    <label>{label}标题<input aria-label={`${label}卡片标题`} value={value.heading} maxLength={40} disabled={disabled} onChange={event=>onChange({...value,heading:event.target.value})}/></label>
    <label>这张图要表达的观点<textarea aria-label={`${label}核心观点`} value={value.takeaway} maxLength={90} disabled={disabled} onChange={event=>onChange({...value,takeaway:event.target.value})}/></label>
    <label>内容要点（每行一条，最多 9 条）<textarea aria-label={`${label}卡片要点`} value={value.points.join("\n")} disabled={disabled} onChange={event=>onChange({...value,points:event.target.value.split("\n")})}/></label>
    <label><input type="checkbox" checked={value.showPoints??false} disabled={disabled} onChange={event=>onChange({...value,showPoints:event.target.checked})}/>将要点排版在图片上</label>
    <p className="generation-hint">分项图建议 1–3 条，每条不超过 24 字；总览用完整短目录，最多 6 条，每条不超过 16 字。拍摄和绘图要求请放进画面描述。</p>
    {value.showPoints && !imageCardDisplayPoints(value).length && <p role="status">当前要点过密或包含制作指令，出图将仅展示标题、观点和插画；原要点仍保留，可精简后展示。</p>}
  </div>;
}
