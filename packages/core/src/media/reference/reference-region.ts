/** Normalized coordinates in the decoded source frame, before any scaling/padding. */
export interface ReferenceRegion { x:number; y:number; width:number; height:number }
export function parseReferenceRegion(raw:unknown):ReferenceRegion|undefined {
  if(raw===undefined||raw===null)return undefined;
  const r=raw as ReferenceRegion;
  if(!r||typeof r!=='object'||Array.isArray(r)||[r.x,r.y,r.width,r.height].some(v=>typeof v!=='number'||!Number.isFinite(v))||r.x<0||r.y<0||r.width<.02||r.height<.02||r.x+r.width>1.000001||r.y+r.height>1.000001)throw Error('请在视频画面内选择有效区域');
  const value={x:+r.x.toFixed(6),y:+r.y.toFixed(6),width:+r.width.toFixed(6),height:+r.height.toFixed(6)};
  return value.x===0&&value.y===0&&value.width===1&&value.height===1?undefined:value;
}
export function sameReferenceRegion(a:unknown,b:unknown){return JSON.stringify(parseReferenceRegion(a))===JSON.stringify(parseReferenceRegion(b));}
/** Only validated numeric values reach ffmpeg; round inward to even chroma boundaries. */
export function referenceCropFilter(raw:unknown):string {
  const r=parseReferenceRegion(raw);if(!r)return '';
  return `crop=w='floor(iw*${Math.min(1,r.x+r.width)}/2)*2-ceil(iw*${r.x}/2)*2':h='floor(ih*${Math.min(1,r.y+r.height)}/2)*2-ceil(ih*${r.y}/2)*2':x='ceil(iw*${r.x}/2)*2':y='ceil(ih*${r.y}/2)*2',`;
}
export const REFERENCE_REGION_AUDIO_NOTICE='画面已限定到选区；音轨仍来自原视频，不能仅凭裁切判断声音或台词属于选区中的人物。';
