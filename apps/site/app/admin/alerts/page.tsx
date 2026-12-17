import { Suspense } from "react";
import AdminSubmitButton from "@/components/admin/AdminSubmitButton";
import OperationConfirmation from "@/components/admin/OperationConfirmation";
import { RecordPager } from "@/components/admin/RecordSearch";
import { ConsoleMetrics } from "@/components/admin/ConsoleSections";
import AdminShell, { AdminTip } from "@/components/admin/AdminShell";
import { clearDedupeAction, retryFailedOutboxBatchAction, retryOutboxAction } from "@/lib/admin/actions";
import { fmtDateTime, fmtTime, planBg, planFg } from "@/lib/admin/format";
import { getChannelHealth, getOutboxStats, OUTBOX_STATUSES, type OutboxStatus } from "@/lib/admin/queries";
import { getProductionHealthSummary } from "@/lib/admin/production";
import { getAlertPage, readRecordFilter, normalizeSearchParams, recordLink, type RawSearchParams } from "@/lib/admin/records";
import { requireAdminSession } from "@/lib/admin/session";

export const metadata={title:"异常 · 引力场 Gravity 控制台",robots:{index:false,follow:false}};
export const dynamic="force-dynamic";
const labels:Record<OutboxStatus,string>={pending:"待发送",sent:"已发送",failed_permanent:"停止重试"};
const hints:Record<OutboxStatus,string>={pending:"发送任务每分钟检查一次。等待过久时，请核对邮件服务与最近错误。",sent:"通知已投递，记录只读；投递成功不表示原业务异常已修复。",failed_permanent:"自动重试已停止或去重限制已人为释放，请分别核对原因。"};

async function AISupplyHealth(){
  const health=await getProductionHealthSummary(24).catch(()=>null);
  return <section className="gravity-admin-panel" id="ai-supply-health">
    <div style={{display:"flex",flexWrap:"wrap",justifyContent:"space-between",alignItems:"center",gap:"8px"}}>
      <h3>平台 AI 媒体供给异常（近 24 小时）{health?`（${health.recentFaults.reduce((s,f)=>s+f.count,0)} 次）`:""}</h3>
      <a className="gravity-admin-mini-button" href="/admin/production/services">检查密钥 / 应急熔断 →</a>
    </div>
    <p className="gravity-admin-note">汇总平台托管生图/视频通道的余额不足（1008）、鉴权失败、限流与上游异常（仅运维计数，不含用户提示词）。</p>
    {!health?<AdminTip tone="error">AI 供给异常暂不可用，请刷新重试。</AdminTip>:health.recentFaults.length?<div className="console-table-scroll" tabIndex={0} role="region" aria-label="AI 媒体供给异常"><table className="gravity-admin-table"><thead><tr><th>故障类别</th><th>近 24 小时次数</th><th>最近发生</th><th>建议处理</th></tr></thead><tbody>{health.recentFaults.map(f=><tr key={f.kind}><td><strong>{f.label}</strong></td><td>{f.count}</td><td>{f.lastSeenAt?fmtTime(new Date(f.lastSeenAt)):"—"}</td><td><a className="gravity-admin-link" href="/admin/production/services">前往模型与服务排查</a></td></tr>)}</tbody></table></div>:<p className="gravity-admin-empty">近 24 小时未记录到平台 AI 媒体供应商故障。</p>}
  </section>;
}

async function ChannelIssues(){
  const channels=await getChannelHealth().catch(()=>null);
  return <section className="gravity-admin-panel" id="channel-issues"><h3>渠道账号异常{channels?`（${channels.issues.length}）`:""}</h3>
    <p className="gravity-admin-note">包括已自动停用、连续失败至少 3 次、授权已过期或未来 7 天到期的账号。</p>
    {!channels?<AdminTip tone="error">渠道状态暂不可用，请刷新重试。</AdminTip>:<>
      {channels.failedSchemas.length>0&&<AdminTip tone="error">有 {new Set(channels.failedSchemas).size} 个租户读取失败，统计不完整。</AdminTip>}
      {channels.issues.length?<div className="console-table-scroll" tabIndex={0} role="region" aria-label="渠道异常账号"><table className="gravity-admin-table"><thead><tr><th>用户</th><th>渠道</th><th>账号</th><th>来源</th><th>连续失败</th><th>异常原因</th></tr></thead><tbody>{channels.issues.map(i=><tr key={`${i.source}-${i.profileId}-${i.displayName}-${i.channel}`}><td>{i.email?<a className="gravity-admin-link" href={`/admin/users/${encodeURIComponent(i.userId)}`}>{i.email}</a>:<span className="gravity-admin-mono">{i.tenantId}</span>}</td><td><span className="gravity-admin-badge" style={{background:planBg(i.channel),color:planFg(i.channel)}}>{i.channel}</span></td><td>{i.displayName||"—"}</td><td>{i.source==="channel"?"官方 API":"自动化"}</td><td>{i.consecutiveFailures}</td><td className="console-error-summary">{[i.autoDisabled?"已自动停用":null,i.tokenExpiring?"授权已过期或即将到期":null,i.consecutiveFailures>=3?"连续失败":null].filter(Boolean).join(" · ")}</td></tr>)}</tbody></table></div>:<p className="gravity-admin-empty">当前已读取的账号未发现上述异常。</p>}
      <details className="console-daily-data"><summary>查看渠道汇总与排障信息</summary><p className="gravity-admin-note">按已接入的官方 API 与自动化渠道账号汇总；用户档案中可进一步核对订阅与账号信息。</p>{channels.byChannel.map(c=><p key={c.channel}>{c.channel} · 共 {c.total} · 停用 {c.autoDisabled} · 连续失败 {c.failing}</p>)}</details>
    </>}
  </section>;
}

export default async function AdminAlertsPage({searchParams}:{searchParams:Promise<RawSearchParams>}){
  const sp=normalizeSearchParams(await searchParams);
  await requireAdminSession(recordLink("/admin/alerts",sp,{}));
  const status:OutboxStatus=OUTBOX_STATUSES.includes(sp.status as OutboxStatus)?sp.status as OutboxStatus:"pending";
  const category=status==="failed_permanent"&&["delivery","released"].includes(sp.category??"")?sp.category!:"";
  const filter=readRecordFilter(sp,"",[]);
  const page=filter.page;
  const [statsResult,recordsResult]=await Promise.allSettled([getOutboxStats(),getAlertPage(status,category,page,filter.query)]);
  const stats=statsResult.status==="fulfilled"?statsResult.value:null,records=recordsResult.status==="fulfilled"?recordsResult.value:null;
  return <AdminShell section="alerts" eyebrow="ALERTS" title="异常告警" subtitle="核对异常来源、受影响用户与通知投递结果。" badge={stats?`待发送 ${stats.pending}`:"投递数据暂不可用"}>
    {sp.ok==="retry"&&<AdminTip>已重置该条通知并回到待发送队列，下一轮发送任务将尝试投递；原业务异常仍需核对。<a className="gravity-admin-link" href="/admin/alerts">查看待发送队列</a></AdminTip>}
    {sp.ok==="retry_batch"&&<AdminTip>已批量重置 {sp.summary??"0"} 条投递失败记录回到待发送队列（自动跳过已发送、租约中与超 23 小时幂等时限的记录）。<a className="gravity-admin-link" href="/admin/alerts">查看待发送队列</a></AdminTip>}
    {sp.ok==="dedupe"&&<AdminTip>已释放去重限制，实际影响 {sp.cleared??"0"} 条记录。新事件可以写入，原业务异常未自动修复。<a className="gravity-admin-link" href="/admin/alerts?status=failed_permanent&category=released">查看释放记录</a></AdminTip>}
    {sp.error&&<AdminTip tone="error">{sp.error==="preview"?"预览已过期或记录发生变化，请重新预览后确认；本次操作未执行。":sp.error==="sent"?"这条通知已经投递过，不能重复重试。":sp.error==="missing"?"记录已不存在，请刷新队列。":"本次操作未完成，请刷新记录后重试。"}</AdminTip>}
    <ConsoleMetrics items={[{label:"待发送",value:stats?.pending??"—",note:stats?.oldestPending?`最早 ${fmtTime(stats.oldestPending)}`:"等待发送任务",icon:"bell"},{label:"停止重试的投递",value:stats?.deliveryFailed??"—",note:"排除人为释放记录",icon:"alertOctagon"},{label:"已发送",value:stats?.sent??"—",note:"通知投递不等于问题修复",icon:"send"},{label:"人为释放记录",value:stats?.released??"—",note:"保留历史，分类核对",icon:"shieldOff"}]}/>
    <div className="gravity-admin-tabs">{OUTBOX_STATUSES.map(s=><a key={s} href={recordLink("/admin/alerts",sp,{status:s==="pending"?undefined:s,category:undefined,page:1})} className={s===status?"on":undefined} aria-current={s===status?"true":undefined}>{labels[s]}（{stats?.[s]??"—"}）</a>)}</div>
    {status==="failed_permanent"&&<div className="gravity-admin-tabs">{[{value:"",label:"全部记录"},{value:"delivery",label:"投递失败"},{value:"released",label:"人为释放"}].map(c=><a key={c.value} className={category===c.value?"on":undefined} aria-current={category===c.value?"true":undefined} href={recordLink("/admin/alerts",sp,{category:c.value,page:1})}>{c.label}</a>)}</div>}
    <section className="gravity-admin-panel" id="alert-records"><div style={{display:"flex",flexWrap:"wrap",justifyContent:"space-between",alignItems:"center",gap:"8px"}}><h3>{labels[status]}记录</h3>{status==="failed_permanent"&&category!=="released"&&(stats?.deliveryFailed??0)>0&&<form action={retryFailedOutboxBatchAction}><AdminSubmitButton className="gravity-admin-mini-button">批量重试失败投递（最多 50 条）</AdminSubmitButton></form>}</div><p className="gravity-admin-note">{hints[status]}</p>
      <form action="/admin/alerts" className="console-search" method="get"><label htmlFor="alert-search">搜索告警</label><input id="alert-search" name="q" defaultValue={filter.query} placeholder="用户邮箱、事件类型或错误信息" maxLength={200}/>{status!=="pending"&&<input type="hidden" name="status" value={status}/>}{category&&<input type="hidden" name="category" value={category}/>}<AdminSubmitButton className="gravity-primary-button">筛选</AdminSubmitButton>{filter.query&&<a className="gravity-admin-mini-button" href={recordLink("/admin/alerts",sp,{q:undefined,page:1})}>清除搜索</a>}</form>
      {!records?<AdminTip tone="error">告警记录查询失败，请刷新重试。</AdminTip>:<>
        {records.items.length?<div className="console-table-scroll console-alert-scroll" tabIndex={0} role="region" aria-label="告警投递与处理记录"><table className="gravity-admin-table console-alert-table"><thead><tr><th>事件</th><th>受影响用户</th><th>投递状态</th><th>发生时间</th><th>原因与详情</th><th className="console-sticky-action">处理</th></tr></thead><tbody>{records.items.map(r=><tr key={r.id}>
          <td data-label="事件"><strong>{r.eventType}</strong></td>
          <td data-label="受影响用户">{r.userId&&r.email?<a className="gravity-admin-link" href={`/admin/users/${encodeURIComponent(r.userId)}`}>{r.email}</a>:<span>未找到对应用户</span>}</td>
          <td data-label="投递状态">{r.lastError==="admin: clear-dedupe"?"人为释放":labels[r.status as OutboxStatus]??r.status}{r.sentAt&&<small className="console-cell-note">曾于 {fmtDateTime(r.sentAt)} 投递</small>}</td>
          <td data-label="发生时间">{fmtTime(r.createdAt)}</td>
          <td data-label="原因与详情"><div className="console-error-summary">{r.lastError==="admin: clear-dedupe"?"管理员释放去重限制":r.lastError||"暂无错误记录"}</div><details className="console-alert-detail"><summary>查看完整详情</summary><dl><dt>租户</dt><dd>{r.tenantId}</dd><dt>通知收件人</dt><dd>{r.recipientEmail}</dd><dt>事件模板</dt><dd>{r.templateKey}</dd><dt>去重键</dt><dd>{r.dedupeKey||"无"}</dd><dt>尝试次数</dt><dd>{r.attempts}</dd><dt>下次尝试</dt><dd>{r.status==="pending"?fmtDateTime(r.nextAttemptAt):"—"}</dd><dt>发生时间（北京时间）</dt><dd>{fmtDateTime(r.createdAt)}</dd><dt>完整错误</dt><dd>{r.lastError||"—"}</dd></dl></details></td>
          <td data-label="处理" className="console-sticky-action">{status!=="sent"&&!r.sentAt?<div className="gravity-admin-row-actions">
            <form action={retryOutboxAction}><input type="hidden" name="id" value={r.id}/><input type="hidden" name="status" value={status}/><AdminSubmitButton className="gravity-admin-mini-button">重试投递</AdminSubmitButton></form>
            {r.dedupeKey&&<form action={clearDedupeAction}><input type="hidden" name="tenantId" value={r.tenantId}/><input type="hidden" name="templateKey" value={r.templateKey}/><input type="hidden" name="dedupeKey" value={r.dedupeKey}/><input type="hidden" name="status" value={status}/><OperationConfirmation kind="dedupe" label="释放去重限制"/></form>}
          </div>:<span className="gravity-admin-note">投递历史只读</span>}</td>
        </tr>)}</tbody></table></div>:<p className="gravity-admin-empty">没有匹配当前分类的记录。</p>}
        <RecordPager result={records} path="/admin/alerts" sp={sp} parameter="page" hash="#alert-records"/>
      </>}
    </section>
    <Suspense fallback={<section className="gravity-admin-panel" id="ai-supply-health" role="status">正在读取平台 AI 供给状态…</section>}><AISupplyHealth/></Suspense>
    <Suspense fallback={<section className="gravity-admin-panel" id="channel-issues" role="status">正在读取渠道账号状态…</section>}><ChannelIssues/></Suspense>
    <section className="gravity-admin-panel"><h3>处理顺序</h3><ol className="console-bullets"><li>查看事件、完整原因和受影响用户。</li><li>核对业务任务、账单或渠道授权状态。</li><li>修复原因后，按需重试投递或释放去重限制；分别核对业务结果与通知结果。</li></ol></section>
  </AdminShell>;
}
