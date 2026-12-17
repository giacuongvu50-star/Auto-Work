import Link from "next/link";
import AdminShell, { AdminTip } from "@/components/admin/AdminShell";
import { requireAdminSession } from "@/lib/admin/session";
import { auditActionLabels, getAuditPage } from "@/lib/admin/auditRecords";
import { normalizeSearchParams, readRecordFilter, recordLink, type RawSearchParams } from "@/lib/admin/records";
export const dynamic="force-dynamic";
export const metadata={title:"操作审计 · 引力场 Gravity",robots:{index:false,follow:false}};
const time=new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",dateStyle:"short",timeStyle:"medium"});
const outcomes:Record<string,string>={started:"已发起",completed:"处理完成",changed:"变更已提交",rejected:"已拒绝",failed:"处理失败"};
export default async function AuditPage({searchParams}:{searchParams:Promise<RawSearchParams>}) {
  const raw=await searchParams,sp=normalizeSearchParams(raw),filter=readRecordFilter(raw,"",[]);
  await requireAdminSession(recordLink("/admin/audit",sp,{}));
  const page=filter.error?null:await getAuditPage(filter).catch(()=>null);
  return <AdminShell section="dashboard" eyebrow="" title="操作审计" subtitle="核对管理员操作与实际提交的关键数据变更。">
    <Link className="gravity-admin-mini-button" href="/admin/dashboard#security">返回登录与安全</Link>
    <section className="gravity-admin-panel">
      <h3>查找操作记录</h3>
      <form className="console-audit-filter" method="get">
        <label>动作代码、操作者或关联 ID<input name="q" defaultValue={filter.query} maxLength={200} placeholder="例如 session.login"/></label>
        <label>起始日期（UTC）<input type="date" name="from" defaultValue={filter.start}/></label>
        <label>结束日期（UTC）<input type="date" name="to" defaultValue={filter.end}/></label>
        <button type="submit" className="gravity-primary-button">查询记录</button><Link href="/admin/audit" className="gravity-admin-mini-button">重置筛选</Link><a href={recordLink("/admin/export",sp,{type:"audit",page:undefined})} className="gravity-admin-mini-button">导出审计 CSV</a>
      </form>
      <p className="gravity-admin-note">日期按 UTC 筛选，时间按北京时间显示。入口事件表示处理过程；“变更已提交”是与业务事务一起保存的字段快照。数据库服务记录可能来自定时任务，不代表管理员操作。</p>
      {filter.error?<AdminTip tone="error">{filter.error}</AdminTip>:!page?<AdminTip tone="error">审计记录暂时无法读取，请刷新重试。</AdminTip>:<>
        <p role="status">共 {page.total} 条 · 第 {page.page} / {page.pages} 页</p>
        {!page.items.length&&<p>没有符合条件的审计记录。可以调整日期或清除筛选。</p>}
        {page.items.map(row=><article className="console-audit-record" key={row.id}>
          <strong>{auditActionLabels[row.action]??row.action} · {outcomes[row.outcome]??row.outcome}</strong>
          <p>{time.format(row.created_at)} · {row.actor}</p><p>对象：<code>{row.target}</code></p>
          <details><summary>查看关联与变更详情</summary><p>动作代码：<code>{row.action}</code><br/>关联 ID：<code>{row.request_id}</code></p>
            {row.before_data!==null&&<><p>变更前</p><pre>{JSON.stringify(row.before_data,null,2)}</pre></>}
            {row.after_data!==null&&<><p>变更后</p><pre>{JSON.stringify(row.after_data,null,2)}</pre></>}
            {row.before_data===null&&row.after_data===null&&<p>此条为入口事件，无字段快照。使用关联 ID 可查询同一操作的变更。</p>}
          </details>
        </article>)}
        <nav className="gravity-admin-pager" aria-label="审计记录分页">
          {page.page>1&&<Link href={recordLink("/admin/audit",sp,{page:page.page-1})}>上一页</Link>}
          {page.page<page.pages&&<Link href={recordLink("/admin/audit",sp,{page:page.page+1})}>下一页</Link>}
        </nav>
      </>}
    </section>
  </AdminShell>;
}
