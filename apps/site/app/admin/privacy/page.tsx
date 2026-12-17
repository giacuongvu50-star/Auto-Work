import { and, desc, eq } from "drizzle-orm";
import { ShieldCheck } from "lucide-react";
import AdminShell from "@/components/admin/AdminShell";
import { fmtDateTime, fmtTime } from "@/lib/admin/format";
import { getPendingPrivacyCount } from "@/lib/admin/queries";
import { requireAdminSession } from "@/lib/admin/session";
import { getDb } from "@/lib/db/client";
import { privacyRequests, users } from "@/lib/db/schema";
export const dynamic="force-dynamic";
export const metadata={title:"人工注销申请 · Gravity",robots:{index:false,follow:false}};
export default async function PrivacyRequestsPage({searchParams}:{searchParams:Promise<{page?:string}>}) {
  await requireAdminSession("/admin/privacy");
  const input=Number((await searchParams).page??1), page=Number.isSafeInteger(input)?Math.min(10000,Math.max(1,input)):1;
  const [rows, pendingTotal]=await Promise.all([
    getDb().select({id:privacyRequests.id,email:users.email,userId:users.id,updatedAt:privacyRequests.updatedAt})
      .from(privacyRequests).innerJoin(users,eq(users.id,privacyRequests.userId)).where(and(eq(privacyRequests.status,"requested")))
      .orderBy(desc(privacyRequests.updatedAt),desc(privacyRequests.id)).limit(26).offset((page-1)*25),
    getPendingPrivacyCount().catch(()=>0),
  ]);
  return <AdminShell section="users" eyebrow="PRIVACY" title="人工注销申请" subtitle="申请不会自动删除账号。请核对身份、云端数据、计费记录、本地文件与备份处理范围后再安排操作。" badge={pendingTotal > 0 ? `待处理 ${pendingTotal} 条` : "当前无积压"}>
    <div style={{marginBottom:"16px"}}><a className="gravity-admin-mini-button" href="/admin/users">← 返回用户管理</a></div>
    <div className="gravity-admin-panel">
      <h3>待处理注销队列</h3>
      <p className="gravity-admin-note">本页只展示申请。处理流程见部署手册，不能以撤回或隐藏申请代替完成注销。</p>
      {rows.length > 0 ? (
        <div className="console-table-scroll" tabIndex={0} role="region" aria-label="人工注销申请"><table className="gravity-admin-table"><thead><tr><th>用户</th><th>申请编号</th><th>最近提交（北京时间）</th><th/></tr></thead><tbody>
          {rows.slice(0,25).map(row=><tr key={row.id}><td><a className="gravity-admin-link" href={`/admin/users/${encodeURIComponent(row.userId)}`}>{row.email}</a></td><td className="gravity-admin-mono">{row.id}</td><td>{fmtDateTime(row.updatedAt)}<small className="console-cell-note">{fmtTime(row.updatedAt)}</small></td><td style={{textAlign:"right"}}><a className="gravity-admin-link" href={`/admin/users/${encodeURIComponent(row.userId)}`}>核对用户详情 →</a></td></tr>)}
        </tbody></table></div>
      ) : (
        <div className="console-empty-state">
          <span className="console-empty-state-icon" aria-hidden="true"><ShieldCheck size={22} /></span>
          <strong>当前没有待处理的人工注销申请</strong>
          <p>当用户在客户端或官网发起注销请求后，会立即进入此队列等待人工核验与数据清理。</p>
        </div>
      )}
      <div className="gravity-admin-pager">{page>1&&<a className="gravity-admin-mini-button" href={`/admin/privacy?page=${page-1}`}>← 上一页</a>} {rows.length>25&&<a className="gravity-admin-mini-button" href={`/admin/privacy?page=${page+1}`}>下一页 →</a>}</div>
    </div>
  </AdminShell>;
}
