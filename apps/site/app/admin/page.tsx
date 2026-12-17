import { getConsoleSession } from "@/lib/admin/consoleSessions";
import { safeAdminReturnTo } from "@/lib/admin/session";
import GravityMark from "../../../../packages/brand/GravityMark";
import { ArrowRight } from "lucide-react";
import AmbientSurface, { Orbit } from "../../../../packages/ambient/AmbientSurface";
import AdminLoginForm from "@/components/admin/AdminLoginForm";
import styles from "./login.module.css";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE } from "@/lib/adminAuth";

export const metadata = {
  title: "管理员登录 · 引力场 Gravity",
  robots: { index: false, follow: false },
};

export default async function AdminLogin({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; reauth?: string; returnTo?: string }>;
}) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const { error, reauth, returnTo } = await searchParams;
  const session = await getConsoleSession(token);
  const refreshing = Boolean(session && reauth === "1");
  if(session && !refreshing)redirect("/admin/dashboard");

  return (
    <AmbientSurface className={`admin-auth ${styles.page}`}>
      <main className="entry admin">
        <header className="entry-top"><a href="/" className="logo"><GravityMark size={32}/>Gravity<span className="context">管理中心</span></a><a href="/" className="entry-return">探索 Gravity<ArrowRight size={16}/></a></header>
        <section className="entry-art" aria-labelledby="admin-intro-title"><Orbit />
          <div className="entry-copy"><div className="entry-word">In control.</div><h1 id="admin-intro-title">让每一项运营，<br/>都有清晰的掌握。</h1><p>用户、商业与交付、系统健康。<br/>把重要的运营工作放在同一视野。</p></div>
          <div className="entry-art-foot"><div className="admin-features"><span>运营总览</span><span>商业与交付</span><span>系统健康</span></div></div>
        </section>
        <section className="entry-form-area" aria-labelledby="admin-login-title"><div className="entry-form">
          <div className="segmented"><span className={styles.activeTab}>管理员登录</span></div>
          <h2 id="admin-login-title">{refreshing ? "确认管理员身份" : "欢迎回来，管理员"}</h2><p>{refreshing ? "完成验证后返回页面，再次提交原操作。" : "登录后，继续管理 Gravity。"}</p>
          <AdminLoginForm error={!!error} reauth={refreshing} otpRequired={Boolean(process.env.ADMIN_TOTP_SECRET)} returnTo={returnTo?safeAdminReturnTo(returnTo):"/admin/dashboard"}/>
        </div></section>
      </main>
    </AmbientSurface>
  );
}
