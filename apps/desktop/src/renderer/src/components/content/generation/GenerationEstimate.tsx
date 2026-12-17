import GenerationBudgetControl from "./GenerationBudgetControl";
interface Props {
  taskId?: string; kind: 'image' | 'video'; count: number; sample?: boolean;
  quota: { enforced: boolean; remaining: number; source: string } | null;
}
export default function GenerationEstimate({ taskId, kind, count, sample, quota }: Props) {
  const unit = kind === 'image' ? '张' : '条';
  return <div className="generation-estimate space-y-2 px-5 py-3 text-xs text-muted-foreground" aria-label="预计生成消耗">
    <p>本次计划 {count} {unit}。
      {quota ? quota.enforced ? `预计占用 ${count} ${unit}应用额度，今日剩余 ${quota.remaining} ${unit}${quota.source === 'server' ? '。' : '（暂用缓存或默认额度）。'}` : '当前生成占位产物，不占应用额度。' : '应用额度暂未获取，提交时会再次检查。'}</p>
    {quota?.enforced !== false && <details><summary>查看模型请求与计费说明</summary><p>{kind === 'image' ? `模型绘图预计 ${count}–${count * 2} 次请求（含可能的一次自动修复/张），另含质量检查。` : '视频服务按生成质量、时长和输出分辨率计费。'}实际费用以服务商账单为准，当前未接入可靠价格；检查失败也可能产生费用。</p></details>}
    {sample && <details><summary>试样额度说明</summary><p>也可先生成 1 张试样：占用至多 1 张应用额度，绘图请求 1–2 次；满意后继续剩余图片，试样不重复生成。占位模式不占额度。</p></details>}
    {quota?.enforced && quota.remaining < count && <p className="text-destructive">当前额度不足以完成本次生成，请先减少数量或等待额度恢复。</p>}
    {taskId && <GenerationBudgetControl key={taskId} taskId={taskId}/>}
  </div>;
}
