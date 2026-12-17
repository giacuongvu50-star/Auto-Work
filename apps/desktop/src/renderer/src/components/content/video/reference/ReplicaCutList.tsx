import { useEffect, useState } from 'react';
import type { ReplicaPlan } from '@gravity/core';
import type { ReplicaCutFrames } from '../../../../../../main/media/reference/replicaCutFrames';
import { referenceError } from '@/lib/referenceError';
import { Button } from '@/components/ui/button';

export default function ReplicaCutList({plan, disabled, onSelect}: {
  plan: ReplicaPlan; disabled: boolean; onSelect: (index: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{id:string; frames?:ReplicaCutFrames[]; error?:string}>();
  const id = plan.id;
  const loaded = result?.id === id;
  useEffect(() => {
    if (!open || loaded) return;
    let active = true;
    window.gravity.replica.cutFrames(plan.taskId,id)
      .then(frames => { if (active) setResult({id,frames}); })
      .catch(e => { if (active) setResult({id,error:referenceError(e)}); });
    return () => { active = false; };
  }, [open,loaded,id,plan.taskId]);

  return <details className="replica-cut-list" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>切点预览 · {plan.shots.length-1} 处</summary>
    {open && <>
      {!loaded && <p role="status">正在读取切点两侧的画面…</p>}
      {loaded && result.error && <p role="alert">{result.error} <Button variant="outline" onClick={()=>setResult(undefined)}>重新读取</Button></p>}
      <div className="replica-cut-grid">{plan.shots.slice(0,-1).map((shot,i)=>{
        const pair = loaded ? result.frames?.[i] : undefined;
        return <button type="button" key={shot.id} disabled={disabled} onClick={()=>onSelect(i)}
          aria-label={'校准第 '+(i+1)+' 个切点，'+shot.end.toFixed(2)+' 秒'}>
          <strong>镜头 {i+1} → {i+2} · {shot.end.toFixed(2)} 秒</strong>
          {pair && <span className="replica-cut-images">{[pair.before,pair.after].map((image,side)=>
            <span key={side}>{image ? <img src={image} alt={side?'切点后首帧':'切点前末帧'}/> : '无对应帧'}</span>)}</span>}
          <small>{shot.title} → {plan.shots[i+1]!.title}</small>
        </button>;
      })}</div>
    </>}
  </details>;
}
