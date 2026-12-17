import Link from "next/link";
import { listConsoleSessions, type ConsoleSession } from "@/lib/admin/consoleSessions";
import AdminSubmitButton from "./AdminSubmitButton";
const timestamp=new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"});
export default async function ConsoleSessionPanel({current,revoked}:{current:ConsoleSession;revoked?:string}) {
  let sessions:ConsoleSession[];
  try { sessions=await listConsoleSessions(); }
  catch { return <section className="gravity-admin-panel" id="security"><h3>登录与安全</h3><p role="alert">登录设备暂时无法读取，请刷新重试。</p><Link href="/admin/audit">查看操作审计</Link></section>; }
  const others=sessions.filter(s=>s.id!==current.id).length;
  return <section className="gravity-admin-panel" id="security" aria-labelledby="console-security-title">
    <h3 id="console-security-title">登录与安全</h3>
    <p className="gravity-admin-note">登录最长有效 12 小时，30 分钟没有通过身份验证的服务器请求会提前失效。修改后台数据需在最近 5 分钟内验证身份。</p>
    {revoked!==undefined&&/^\d{1,6}$/.test(revoked)&&<p role="status">已撤销 {Number(revoked)} 个登录会话。</p>}
    <div className="console-security-actions">
      <Link className="gravity-admin-mini-button" href="/admin?reauth=1&returnTo=%2Fadmin%2Fdashboard%23security">重新验证身份</Link>
      <Link className="gravity-admin-mini-button" href="/admin/audit">查看操作审计</Link>
      <form action="/api/admin/sessions/revoke" method="post"><input type="hidden" name="scope" value="others"/><AdminSubmitButton className="gravity-admin-mini-button" disabled={!others} confirmMessage="退出其他全部设备后，这些设备须重新登录；当前设备保持登录。" confirmLabel="确认退出其他设备" pendingLabel="撤销中…">退出其他全部设备</AdminSubmitButton></form>
      <form action="/api/admin/logout" method="post"><AdminSubmitButton className="gravity-admin-mini-button" pendingLabel="退出中…">退出当前登录</AdminSubmitButton></form>
    </div>
    <p className="gravity-admin-note">{current.recent?"当前身份验证仍有效。":"修改前请重新验证身份。"}设备标签仅用于辨认；来源已脱敏。以下最多显示 50 个有效会话，时间为北京时间。</p>
    <ul className="console-session-list">{sessions.map(session=><li key={session.id}>
      <div><strong>{session.id===current.id?"当前设备":"其他设备"} · {session.device_label}</strong><p>{session.source_label} · 最近活动 {timestamp.format(session.last_seen_at)}</p>
        <details><summary>查看登录期限</summary><p>登录于 {timestamp.format(session.created_at)}<br/>绝对到期 {timestamp.format(session.expires_at)}，闲置可能提前失效。</p></details></div>
      {session.id===current.id?<span>当前登录</span>:<form action="/api/admin/sessions/revoke" method="post"><input type="hidden" name="sessionId" value={session.id}/><AdminSubmitButton className="gravity-admin-mini-button" confirmMessage="撤销后，该设备需要重新登录。" confirmLabel="确认撤销" pendingLabel="撤销中…">撤销登录</AdminSubmitButton></form>}
    </li>)}</ul>
  </section>;
}
