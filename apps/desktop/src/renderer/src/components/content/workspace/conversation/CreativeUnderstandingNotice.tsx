import { CREATIVE_CAMERA_LABELS, type ContentGenerationResult } from '@gravity/core';
import { Button } from '@/components/ui/button';
export default function CreativeUnderstandingNotice({result,hasDraft=false,onReplica}:{result:ContentGenerationResult;hasDraft?:boolean;onReplica?:()=>void}){
  const value=result.understanding;if(!value)return null;
  return <section aria-label="本次创作目标" role="status" className="space-y-2 rounded-lg border border-border bg-card p-4 text-sm">
    <p><strong>按你的想法：</strong>{value.goal}</p>
    {value.perspective&&<p>摄影机视角：{CREATIVE_CAMERA_LABELS[value.perspective.camera]}。{value.perspective.basis}</p>}
    {value.referenceFocus&&<p>参考范围：{value.referenceFocus}</p>}
    {!!value.change.length&&<p>要调整：{value.change.join('；')}</p>}
    {!!value.avoid.length&&<p>不采用：{value.avoid.join('；')}</p>}
    {result.nextAction&&<p>{result.error}</p>}
    {result.nextAction==='clarify'&&<p className="text-muted-foreground">在上方“我的创作想法”里补充即可，不用重新填写其他选项。</p>}
    {(result.nextAction==='reference_replica'||result.nextAction==='reference_analysis')&&<>
      {onReplica?<Button size="sm" variant="outline" onClick={onReplica}>进入参考拆解</Button>:<p className="text-muted-foreground">需要先接通参考分析服务，读取实际画面和声音。保存了参考文件不代表已完成分析。</p>}
      {hasDraft&&<p className="text-muted-foreground">本次未生成新稿，下方保留原稿。</p>}
    </>}
  </section>;
}
