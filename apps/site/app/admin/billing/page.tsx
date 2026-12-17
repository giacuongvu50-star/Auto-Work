import AdminSubmitButton from "@/components/admin/AdminSubmitButton";
import RevenueTrend from "@/components/admin/RevenueTrend";
import RecordSearch, { RecordPager } from "@/components/admin/RecordSearch";
import { ConsoleMetrics, ConsoleDistribution } from "@/components/admin/ConsoleSections";
import { getConsoleOverview } from "@/lib/admin/consoleOverview";
import AdminShell, { AdminTip } from "@/components/admin/AdminShell";
import { triggerMonthlyCloseAction } from "@/lib/admin/actions";
import { fmtDate, fmtMoney, statusText } from "@/lib/admin/format";
import { getInvoiceStats, getMrrSummary } from "@/lib/admin/queries";
import { requireAdminSession } from "@/lib/admin/session";
import { getInvoicePage, getPaymentPage, readRecordFilter, normalizeSearchParams, recordLink, type RawSearchParams } from "@/lib/admin/records";

export const metadata = { title: "收入 · 引力场 Gravity 控制台", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
const invoiceStatuses=[{value:"",label:"全部"},{value:"issued",label:"待支付"},{value:"paid",label:"已支付"},{value:"draft",label:"草稿"},{value:"void",label:"已作废"}];
const paymentStatuses=[{value:"",label:"全部"},{value:"live",label:"非模拟"},{value:"mock",label:"模拟"}];

export default async function AdminBillingPage({searchParams}:{searchParams:Promise<RawSearchParams>}) {

  const sp=normalizeSearchParams(await searchParams);
  await requireAdminSession(recordLink("/admin/billing",sp,{}));
  // 旧的状态入口仍可使用，新检索的两个列表各自保存上下文。
  if(sp.status&&!sp.invoicestatus)sp.invoicestatus=sp.status;
  delete sp.status;
  const invoiceFilter=readRecordFilter(sp,"invoice",invoiceStatuses.map(s=>s.value)),paymentFilter=readRecordFilter(sp,"payment",paymentStatuses.map(s=>s.value));
  const [mrr,invoiceStats,overview]=await Promise.all([getMrrSummary(),getInvoiceStats(),getConsoleOverview(30)]);
  const [invoices,payments]=await Promise.allSettled([invoiceFilter.error?Promise.resolve(null):getInvoicePage(invoiceFilter),paymentFilter.error?Promise.resolve(null):getPaymentPage(paymentFilter)]);
  const activeSubs=mrr.planBreakdown.reduce((s,p)=>s+p.count,0);
  return <AdminShell section="billing" eyebrow="REVENUE" title="收入" subtitle="分别核对成功支付、订阅估算与月度账单。" badge={`MRR 估算 ${fmtMoney(mrr.mrrCents)}`}>
    {sp.ok==="close"&&<AdminTip>月底出账已执行：{sp.summary??"完成"}。</AdminTip>}
    {sp.error==="no_secret"&&<AdminTip tone="error">出账服务未配置调用凭据，请联系维护人员检查；本次出账未执行。</AdminTip>}
    {sp.error==="upstream"&&<AdminTip tone="error">出账服务暂不可用，请核对服务日志后重试。</AdminTip>}
    <ConsoleMetrics items={[{label:"本月非模拟成功支付",value:fmtMoney(overview.paidCents-overview.simulatedCents),note:`模拟成功支付 ${fmtMoney(overview.simulatedCents)}`,icon:"wallet"},{label:"成功支付订单",value:overview.paidCount,note:"本月成功订单，包含模拟",icon:"receipt"},{label:"月度经常性收入估算",value:fmtMoney(mrr.mrrCents),note:`${activeSubs} 个活跃或逾期订阅`,icon:"trendingUp"},{label:"本月待处理账单",value:invoiceStats.totalIssued-invoiceStats.paidCount-invoiceStats.voidCount,note:"本月出账 · 未支付且未作废",icon:"fileClock"}]}/>
    <div className="console-info-grid"><RevenueTrend values={overview.days.map(day=>({label:day.label,value:day.receipts,simulated:day.simulated}))}/><ConsoleDistribution title="订阅账号结构" rows={mrr.planBreakdown} footer={<><p className="console-foot">月度经常性收入估算 <b>{fmtMoney(mrr.mrrCents)}</b></p><p className="gravity-admin-note">按当前档位价格估算，包含逾期订阅，与支付金额分别展示。</p></>}/></div>
    <details className="console-content-editor"><summary>统计口径与手动月底出账</summary><div className="gravity-admin-grid-2">
      <section className="gravity-admin-panel"><h3>支付统计口径</h3><p>本月成功支付总额 {fmtMoney(overview.paidCents)} = 非模拟 {fmtMoney(overview.paidCents-overview.simulatedCents)} + 模拟 {fmtMoney(overview.simulatedCents)}。</p><p className="gravity-admin-note">按成功时间的 UTC 自然月汇总。成功支付不等于银行实际到账或扣除退款后的净收入；账单与支付订单不相加。</p></section>
      <section className="gravity-admin-panel"><h3>手动月底出账</h3><p className="gravity-admin-note">为已到期的活跃订阅生成下一期账单。重复执行不会重复出账，结果在下方账单中核对。</p><form action={triggerMonthlyCloseAction}><AdminSubmitButton className="gravity-primary-button">立即执行月底出账</AdminSubmitButton></form></section>
    </div></details>
    <section className="gravity-admin-panel" id="paymentrecords"><div style={{display:"flex",flexWrap:"wrap",justifyContent:"space-between",alignItems:"center",gap:"8px"}}><h3>成功支付记录</h3><a className="gravity-admin-mini-button" href={recordLink("/admin/export",sp,{type:"payments",paymentpage:undefined,invoicepage:undefined})}>导出支付 CSV</a></div><RecordSearch prefix="payment" title="支付" filter={paymentFilter} sp={sp} statuses={paymentStatuses} dateNote="日期按成功时间的 UTC 日期筛选"/>
      {payments.status==="rejected"?<AdminTip tone="error">支付记录查询失败，请刷新重试。</AdminTip>:payments.value&&!paymentFilter.error?<>
        {payments.value.items.length?<div className="console-table-scroll" tabIndex={0} role="region" aria-label="成功支付记录"><table className="gravity-admin-table"><thead><tr><th>订单</th><th>用户</th><th>档位</th><th>金额</th><th>支付渠道</th><th>成功时间</th></tr></thead><tbody>{payments.value.items.map(p=><tr key={p.id}><td className="gravity-admin-mono">{p.id}</td><td><a className="gravity-admin-link" href={`/admin/users/${encodeURIComponent(p.userId)}`}>{p.email}</a></td><td>{p.plan}</td><td>{fmtMoney(p.amountCents)}</td><td>{p.provider==="mock"?"模拟支付":p.provider}</td><td>{p.succeededAt?fmtDate(p.succeededAt):"未记录时间"}</td></tr>)}</tbody></table></div>:<p className="gravity-admin-empty">没有匹配当前条件的成功支付记录。</p>}
        <RecordPager result={payments.value} path="/admin/billing" sp={sp} parameter="paymentpage" hash="#paymentrecords"/>
      </>:null}
    </section>
    <section className="gravity-admin-panel" id="invoicerecords"><div style={{display:"flex",flexWrap:"wrap",justifyContent:"space-between",alignItems:"center",gap:"8px"}}><h3>账单记录</h3><a className="gravity-admin-mini-button" href={recordLink("/admin/export",sp,{type:"invoices",paymentpage:undefined,invoicepage:undefined})}>导出账单 CSV</a></div><RecordSearch prefix="invoice" title="账单" filter={invoiceFilter} sp={sp} statuses={invoiceStatuses} dateNote="日期筛选与所选区间相交的账期，按 UTC 日期"/>
      {invoices.status==="rejected"?<AdminTip tone="error">账单查询失败，请刷新重试。</AdminTip>:invoices.value&&!invoiceFilter.error?<>
        {invoices.value.items.length?<div className="console-table-scroll" tabIndex={0} role="region" aria-label="账单记录"><table className="gravity-admin-table"><thead><tr><th>账单 ID</th><th>用户</th><th>账期</th><th>小计</th><th>超量</th><th>合计</th><th>状态</th><th>出账</th><th>支付</th></tr></thead><tbody>{invoices.value.items.map(i=><tr key={i.id}><td className="gravity-admin-mono">{i.id}</td><td><a className="gravity-admin-link" href={`/admin/users/${encodeURIComponent(i.userId)}`}>{i.email}</a></td><td>{fmtDate(i.periodStart)} → {fmtDate(i.periodEnd)}</td><td>{fmtMoney(i.subtotalCents)}</td><td>{i.overageCents?fmtMoney(i.overageCents):"—"}</td><td><strong>{fmtMoney(i.totalCents)}</strong></td><td>{statusText(i.status)}</td><td>{fmtDate(i.issuedAt)}</td><td>{fmtDate(i.paidAt)}</td></tr>)}</tbody></table></div>:<p className="gravity-admin-empty">没有匹配当前条件的账单。</p>}
        <RecordPager result={invoices.value} path="/admin/billing" sp={sp} parameter="invoicepage" hash="#invoicerecords"/>
      </>:null}
    </section>
  </AdminShell>;
}
