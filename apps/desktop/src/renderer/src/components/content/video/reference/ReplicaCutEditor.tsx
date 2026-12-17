import { useEffect, useRef, useState } from 'react';
import type { ReplicaShot } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { fileUrl } from '@/lib/fileUrl';
import { referenceError } from '@/lib/referenceError';

interface Props {
  taskId: string;
  referenceId: string;
  left: ReplicaShot;
  right: ReplicaShot;
  disabled: boolean;
  onCancel: () => void;
  onSave: (time: number) => void;
}

export default function ReplicaCutEditor({taskId, referenceId, left, right, disabled, onCancel, onSave}: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const stopAt = useRef<number | undefined>(undefined);
  const [cut, setCut] = useState(left.end);
  const [src, setSrc] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const min = Math.ceil(Math.max(left.start + .25, right.end - 15) * 100) / 100;
  const max = Math.floor(Math.min(right.end - .25, left.start + 15) * 100) / 100;

  useEffect(() => {
    let active = true;
    window.gravity.replica.preview(taskId, referenceId)
      .then(path => { if (active) setSrc(fileUrl(path)); })
      .catch(e => { if (active) setError(referenceError(e)); });
    return () => { active = false; };
  }, [taskId, referenceId]);

  function scrub(value: number) {
    const player = video.current;
    if (!player) return;
    player.pause();
    stopAt.current = undefined;
    player.currentTime = value;
    setCut(value);
  }

  async function replay() {
    const player = video.current;
    if (!player) return;
    player.currentTime = Math.max(left.start, cut - 1);
    stopAt.current = Math.min(right.end, cut + 1);
    try { await player.play(); } catch { setError('原片播放失败，请关闭后重新打开切点校准。'); }
  }

  return <section className="replica-compare" aria-label="校准分镜切点">
    <div className="replica-players"><figure>
      <figcaption>{left.title} → {right.title}</figcaption>
      <video ref={video} src={src || undefined} preload="auto" playsInline aria-label="原片切点预览"
        onLoadedMetadata={e => { e.currentTarget.currentTime = cut; }}
        onLoadedData={() => setReady(true)}
        onTimeUpdate={e => { if (stopAt.current !== undefined && e.currentTarget.currentTime >= stopAt.current) e.currentTarget.pause(); }}
        onError={() => setError('原片预览无法播放，请关闭后重新打开切点校准。')}/>
    </figure></div>
    <label>切点 · {cut.toFixed(2)} 秒
      <input type="range" min={min} max={max} step={.01} value={cut} aria-valuetext={cut.toFixed(2)+' 秒'}
        disabled={!ready || disabled || min >= max} onChange={e => scrub(Number(e.target.value))}/>
    </label>
    <p>前镜 {left.start.toFixed(2)}–{cut.toFixed(2)} 秒 · 后镜 {cut.toFixed(2)}–{right.end.toFixed(2)} 秒</p>
    {!ready && !error && <p role="status">正在载入原片…</p>}
    {min >= max && <p>相邻镜头已达到时长限制。</p>}
    {error && <p role="alert">{error}</p>}
    <div className="replica-actions">
      <Button variant="outline" disabled={!ready || disabled} onClick={()=>void replay()}>回放切点前后 1 秒</Button>
      <Button disabled={!ready || disabled || cut === left.end} onClick={()=>onSave(cut)}>保存切点与修改</Button>
      <Button variant="ghost" disabled={disabled} onClick={onCancel}>取消校准</Button>
    </div>
  </section>;
}
