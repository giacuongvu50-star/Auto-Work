import type {ReferenceEvidence} from './production-video';

/** Resolve only mechanical source-time errors. Never change evidence IDs or shot content. */
export function resolveReferenceWindows(draft:Record<string,any>,reference:ReferenceEvidence|null):Record<string,any>{
 if(!reference||!Array.isArray(draft.shots))return draft;
 return {...draft,shots:draft.shots.map((shot:any)=>{
  if(!shot||!Array.isArray(shot.referenceIds)||!shot.referenceIds.length)return shot;
  const ids:unknown[]=shot.referenceIds;
  if(new Set(ids).size!==ids.length)return shot;
  const segments=ids.map((id:unknown)=>reference.segments.find(s=>s.id===id));
  if(segments.some(s=>!s))return shot;
  const valid=(w:any)=>w&&Number.isFinite(w.start)&&Number.isFinite(w.end)&&w.start>=0&&w.end<=reference.duration&&w.end-w.start>=2&&w.end-w.start<=6&&segments.every(s=>s!.start<w.end&&s!.end>w.start);
  if(valid(shot.referenceWindow))return shot;
  const supplied=shot.referenceWindow;
  // An explicit overlong/invalid clip may encode a deliberate action range;
  // do not silently shorten it. Only repair a well-formed but misbound window.
  if(supplied&&(!Number.isFinite(supplied.start)||!Number.isFinite(supplied.end)||supplied.start<0||supplied.end>reference.duration||supplied.end-supplied.start<2||supplied.end-supplied.start>6))return shot;
  const start=Math.min(...segments.map(s=>s!.start)),end=Math.max(...segments.map(s=>s!.end));
  const length=Math.min(6,Math.max(2,end-start));
  const a=Math.max(0,Math.min(reference.duration-length,(start+end-length)/2));
  const window={start:a,end:a+length};
  // Distant/disjoint evidence that cannot fit in one clip still requires a model repair.
  if(!valid(window))return shot;
  return {...shot,referenceWindow:window};
 })};
}
