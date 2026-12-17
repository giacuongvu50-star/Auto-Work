import { useState } from 'react';
import type { PublishJob } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { requiresVerification } from '../../../../main/publish/delivery/publishRecovery';
export default function VerificationRecovery({job,onDone}:{job:PublishJob;onDone:()=>void}) {
  const [confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const meta=job.payload.extension;
  if(!meta||meta.submittedAt||meta.phase!=='needs_action'||!requiresVerification(meta.message))return null;
  const resume=async()=>{if(!confirmed||busy)return;setBusy(true);setError('');try{await window.gravity.publish.resumeExtension(job.id,true);setConfirmed(false);onDone();}catch(e){setError(e instanceof Error?e.message:'暂时无法继续');}finally{setBusy(false);}};
  return <div className="space-y-2 text-sm" aria-label="验证接管">
    <p>请在保留的原投稿页完成验证，先查看同一账号的作品管理。后台已停下，不会自动反复上传。</p>
    <p className="text-xs text-muted-foreground">如果已发布或正在审核，请登记作品或核对结果。下面的操作会恢复上传与填表，仅在确认尚未提交时使用。</p>
    <label className="flex items-start gap-2"><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>我已完成验证，并确认原投稿未提交、作品列表中没有此作品</label>
    <Button size="sm" variant="outline" disabled={!confirmed||busy} onClick={()=>void resume()}>{busy?'正在恢复…':'确认未提交，恢复发布'}</Button>
    {error&&<p role="alert" className="text-destructive">{error}</p>}
  </div>;
}
