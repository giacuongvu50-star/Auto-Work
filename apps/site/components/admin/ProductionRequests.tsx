import Link from 'next/link';
import { Inbox, ChevronLeft, ChevronRight, Info } from 'lucide-react';
import { mediaLabels, statusLabels, productionLink, type ProductionFilter, type ProductionHealthSummary, type ProductionSnapshot, type ProductionRequest } from '@/lib/admin/productionTypes';
import ProductionRefresh from './ProductionRefresh';
import ProductionServiceIcon from './ProductionServiceIcon';

const phaseLabels = { trial: '试片交付', final: '完整视频', standalone: '独立片段' };
const stateDetails: Record<ProductionRequest['status'], string> = {
  reserved: '本地已预留请求，尚无明确提交结果。可能仍在提交，也可能遇到超时；需要先核对原请求，不能直接判定失败或重复生成。',
  submitted: '模型已接收请求。后续状态由现有生成链路查询；此页面只读取记录，不会额外提交或轮询模型。',
  ready: '模型结果已可获取。这里尚不能证明文件已保存、整片检查通过，或用户已收到完整作品。',
  completed: '本次同步接口已返回，不代表整条创作任务完成，也不代表用户确认效果。',
  rejected: '请求被拒绝或模型报告失败。已有结果不应重做；需结合服务侧诊断核对原因。此页面不展示上游原始报错，以免包含用户数据。',
  unknown: '该状态暂未识别，请核对服务版本。',
};
function date(value: string | null) {
  return value ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value)) : '未记录';
}

export default function ProductionRequests({ snapshot, filter, health }: { snapshot: ProductionSnapshot; filter: ProductionFilter; health?: ProductionHealthSummary | null }) {
  return <>
    <div className="production-heading"><div><h2>生成请求</h2><p>平台真实调用记录；当前未接入完整制作任务追踪。</p></div><ProductionRefresh /></div>
    <div className="production-stats" aria-label="全平台请求累计统计">
      <div><span>累计请求</span><strong>{snapshot.counts.total}</strong></div>
      <div><span>尚无最终结果</span><strong>{snapshot.counts.pending}</strong></div>
      <div><span>模型已返回</span><strong>{snapshot.counts.returned}</strong></div>
      <div><span>请求未完成</span><strong>{snapshot.counts.rejected}</strong></div>
    </div>
    <div className="production-note"><Info size={19} aria-hidden="true" /><p>这里显示视频、图片及相关服务调用。文案任务、作品规格、用户确认与交付进度尚未上报，不能据此判断整条制作任务是否完成。</p></div>
    {health && (health.byKind.length > 0 || health.recentFaults.length > 0) && (
      <section className="production-usage" aria-labelledby="production-health-title">
        <h2 id="production-health-title">近 {health.windowHours} 小时服务维度与故障归因</h2>
        <p>仅汇总脱敏运维类别（无提示词或用户内容）。发现余额不足或鉴权异常时，可直接前往 <Link href="/admin/production/services">模型与服务</Link> 探测或熔断。</p>
        {health.byKind.length > 0 && (
          <dl>
            {health.byKind.map((row) => (
              <div key={row.kind}>
                <dt>{row.kind === 'unknown' ? '未知类型' : mediaLabels[row.kind]}</dt>
                <dd>
                  共 {row.total} · 返回 {row.returned} · 未完成 {row.rejected}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {health.recentFaults.length > 0 ? (
          <dl>
            {health.recentFaults.map((fault) => (
              <div key={fault.kind}>
                <dt>{fault.label}</dt>
                <dd>
                  {fault.count} 次（最近 {date(fault.lastSeenAt)}）
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p>近 {health.windowHours} 小时未记录到平台托管 AI 供应商侧故障。</p>
        )}
      </section>
    )}
    <form className="production-filters" action="/admin/production">
      <label>服务类型<select name="kind" defaultValue={filter.kind}><option value="">全部类型</option>{Object.entries(mediaLabels).map(([key, label]) => <option key={key} value={key} data-service={key}>{label}</option>)}</select></label>
      <label>请求状态<select name="status" defaultValue={filter.status}><option value="">全部状态</option>{Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <button type="submit" className="production-button primary">筛选请求</button>
      {(filter.kind || filter.status) && <Link className="production-button" href="/admin/production">清除筛选</Link>}
    </form>
    {snapshot.items.length ? <div className="production-requests">{snapshot.items.map(item => <article className="production-request" key={item.id}>
      <ProductionServiceIcon kind={item.kind} />
      <div className="production-request-body"><div className="production-request-main"><div><strong data-service={item.kind} className="production-service-label">{item.kind === 'unknown' ? '未知类型' : mediaLabels[item.kind]}</strong><span className={`production-status ${item.status}`}>{item.status === 'unknown' ? '未知状态' : statusLabels[item.status]}</span></div><time dateTime={item.createdAt ?? undefined}>{date(item.createdAt)} 提交</time></div>
      <div className="production-request-meta"><code title={item.id}>请求 {item.id.slice(0, 8)}</code><span>{item.phase ? phaseLabels[item.phase] : '未关联视频计次轮次'}</span></div>
      <details><summary>查看状态说明</summary><p>{stateDetails[item.status]}</p><dl><dt>请求编号</dt><dd><code>{item.id}</code></dd><dt>交付与确认</dt><dd>此记录不提供作品交付或用户确认状态。</dd></dl></details></div>
    </article>)}</div> : <div className="production-empty"><Inbox size={34} aria-hidden="true" /><h3>{filter.kind || filter.status ? '没有符合筛选条件的请求' : '还没有生成请求'}</h3><p>{filter.kind || filter.status ? '调整筛选条件，或清除筛选查看全部记录。' : '用户通过平台模型服务发起生成后，这里会显示运行记录。'}</p></div>}
    <nav className="production-pagination" aria-label="生成请求分页"><span>共 {snapshot.total} 条 · 每页 6 条</span><div>{snapshot.page > 1 ? <Link href={productionLink(filter, snapshot.page - 1)} className="production-button" aria-label="上一页"><ChevronLeft size={18} />上一页</Link> : <span className="production-button disabled" aria-disabled="true">上一页</span>}<span aria-live="polite">{snapshot.page} / {snapshot.pages}</span>{snapshot.page < snapshot.pages ? <Link href={productionLink(filter, snapshot.page + 1)} className="production-button" aria-label="下一页">下一页<ChevronRight size={18} /></Link> : <span className="production-button disabled" aria-disabled="true">下一页</span>}</div></nav>
    <section className="production-usage" aria-labelledby="production-usage-title"><h2 id="production-usage-title">今日视频成功计次</h2><p>北京时间，所有用户合计。来自服务端结算记录，不按请求数或分镜数累加。</p><dl><div><dt>试片交付</dt><dd>{snapshot.usage.trial} 次</dd></div><div><dt>完整视频</dt><dd>{snapshot.usage.final} 次</dd></div><div><dt>独立片段</dt><dd>{snapshot.usage.standalone} 次</dd></div></dl><p>每版试片成功交付计 1 次，重做成功另计；完整成片成功交付另计 1 次。同一结果重复确认不重复计量。独立片段为未关联两阶段流程的独立生成记录。</p></section>
    <p className="production-updated">最近读取：{date(snapshot.fetchedAt)}（北京时间）。页面可见且未展开详情时，每 30 秒刷新。</p>
  </>;
}
