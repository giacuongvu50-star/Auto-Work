import { MEDIA_SERVICE_MESSAGES } from '../../../../packages/core/src/providers/mediaServiceErrors';
import Link from 'next/link';
import { Activity, Server, Workflow } from 'lucide-react';
import ProductionServiceIcon from './ProductionServiceIcon';
import ProductionRefresh from './ProductionRefresh';
import ComfyDiagnosticButton from './ComfyDiagnosticButton';
import { runComfyDiagnostic } from '@/lib/admin/comfyActions';
import type { getComfySnapshot } from '@/lib/admin/comfy';
const kinds: Record<string,string> = { diagnostic: '免费连通测试', image: '单图制作', trial: '视频试片', final: '完整成片' };
const statuses: Record<string,string> = { queued:'等待执行', submitting:'正在提交', running:'自动执行中', collecting:'正在保存结果', succeeded:'结果已保存', failed:'执行未完成', uncertain:'需要核对原任务' };
const reviews:Record<string,string>={pending:'等待声画核对',running:'正在核对声画',close:'声画核对符合',different:'有偏差，待用户决定',uncertain:'效果尚不能确定',unavailable:'自动核对未完成'};
export default function ComfyRuntime({ snapshot, notice }: { snapshot: Awaited<ReturnType<typeof getComfySnapshot>>; notice?: string }) {
  return <section className="production-runtime" aria-labelledby="comfy-runtime-title">
    <div className="production-heading"><div><h2 id="comfy-runtime-title"><Workflow size={23} aria-hidden="true" /> ComfyUI 自动执行</h2><p>接收任务后自动运行。试片等待用户确认时，释放执行资源。</p></div>
      <div className="production-runtime-actions"><ProductionRefresh /><form action={runComfyDiagnostic}><ComfyDiagnosticButton ready={snapshot.connected && snapshot.nodesReady && snapshot.worker} /></form></div></div>
    <div className="production-runtime-health">
      <div><Server size={20} aria-hidden="true" /><span>本机执行器<strong>{snapshot.connected ? '已连接' : '未连接'}</strong></span></div>
      <div><Workflow size={20} aria-hidden="true" /><span>Gravity 节点<strong>{snapshot.nodesReady ? '已加载' : '等待加载'}</strong></span></div>
      <div><Activity size={20} aria-hidden="true" /><span>自动处理进程<strong>{snapshot.worker ? '运行中' : '未运行'}</strong></span></div>
    </div>
    {(!snapshot.connected || !snapshot.nodesReady || !snapshot.worker) && <p role="status" className="production-note">{!snapshot.connected ? '本机执行器尚未连接，请启动 ComfyUI 后刷新状态。' : !snapshot.nodesReady ? '执行器已连接，但 Gravity 节点未完整加载。更新节点并重启执行器后再试。' : '自动处理进程未运行。启动 Gravity 制作队列进程后，已排队的任务会继续处理。'}</p>}
    {notice && <p role="status" className="production-note">{notice === 'queued' ? '测试已进入持久化队列，后台会自动执行并保存结果。不会调用收费模型，也不会扣用户额度。' : '暂时无法启动测试，请检查本机连接与处理进程。'}</p>}
    <p className="production-runtime-scope">新视频链路：参考声画分析 → 专业脚本与要求核对 → 试片 → 用户确认 → 完整成片。试片和成片保存后自动核对实际声画；有偏差时由用户决定下一步。现有客户端生成暂未切换到这条新链路。</p>
    <p className="production-runtime-scope"><a className="production-button" href="/admin/production/workflows/graph" download>下载 ComfyUI 节点图</a> 导入本机 ComfyUI 可查看实际执行节点；模板不包含用户资料。</p>
    {snapshot.jobs.length ? <ol className="production-runtime-jobs">{snapshot.jobs.map(job => <li key={job.id}>
      <span className="production-runtime-symbol" data-service={job.kind === 'image' ? 'image' : job.kind === 'diagnostic' ? 'text' : 'video'}>{job.kind === 'diagnostic' ? <Activity size={21} aria-hidden="true" /> : <ProductionServiceIcon kind={job.kind === 'image' ? 'image' : 'video'} compact />}</span>
      <div><strong>{kinds[job.kind] ?? '制作任务'}</strong><span>任务 {job.id.slice(0,8)} · {new Date(job.createdAt).toLocaleString('zh-CN',{ timeZone:'Asia/Shanghai', hour12:false })}</span>{job.status==='failed'&&job.errorCode&&Object.hasOwn(MEDIA_SERVICE_MESSAGES,job.errorCode)&&<span>{MEDIA_SERVICE_MESSAGES[job.errorCode]}</span>}{job.status==='succeeded'&&reviews[job.reviewStatus]&&<span>{reviews[job.reviewStatus]}</span>}</div>
      <span className="production-status">{job.kind === 'trial' && job.status === 'succeeded' && !job.approved ? '等待用户确认' : statuses[job.status] ?? '状态待确认'}</span>
    </li>)}</ol> : <p className="production-note">尚无执行记录。运行一次免费测试，即可检查整条连接。</p>}
    <nav className="production-runtime-pagination" aria-label="工作流执行记录分页"><span>共 {snapshot.total} 条 · 每页 6 条 · 第 {snapshot.page} / {snapshot.pages} 页</span>
      {snapshot.page > 1 && <Link className="production-button" href={`?comfyPage=${snapshot.page-1}`}>上一页</Link>}
      {snapshot.page < snapshot.pages && <Link className="production-button" href={`?comfyPage=${snapshot.page+1}`}>下一页</Link>}
    </nav>
  </section>;
}
