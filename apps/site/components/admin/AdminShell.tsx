import "@/app/admin/console.css";
import "@/app/admin/admin-select.css";
import Link from "next/link";
import AdminNavigation from "./AdminNavigation";
import AppearanceToggle from "@/components/ui/AppearanceToggle";
import AdminMotion from "./AdminMotion";
import { GravityBrand, GravityField, GravityOrbits } from "./GravityArtwork";
import { ShieldCheck, CircleCheck, TriangleAlert, Clapperboard } from "lucide-react";
import type { ReactNode } from "react";
import AdminWorkspace from "./AdminWorkspace";
import { requireAdminSession } from "@/lib/admin/session";

export type AdminSection = "dashboard" | "users" | "billing" | "plans" | "releases" | "alerts" | "ai" | "production";

/** Shared visual shell; each page retains its server-side administrator check. */
export default async function AdminShell({ section, title, subtitle, badge, children }: {
  section: AdminSection; eyebrow: string; title: string; subtitle: string; badge?: string; children: ReactNode;
}) {
  const session = await requireAdminSession();
  return <div className="gravity-preauth gravity-admin-shell gravity-final-admin" data-section={section}>
    <header className="console-shell-header">
      <GravityOrbits />
      <div className="console-shell-inner">
      <div className="console-shell-top">
        <Link className="console-brand" href="/admin/dashboard"><GravityBrand /><strong>Gravity</strong><span>管理员控制台</span></Link>
        <div className="console-shell-actions"><span className="console-session"><ShieldCheck size={15} aria-hidden="true" />管理员会话</span><AppearanceToggle /><Link className="console-site-link" href="/admin/dashboard#security">登录与安全</Link><a href="/" className="console-site-link">返回官网</a></div>
      </div>
      <div className="console-navigation-row"><AdminNavigation section={section} /><span className="console-secure"><ShieldCheck size={14} aria-hidden="true" />安全管理</span></div>
      </div>
    </header>
    <main className="gravity-admin-main" id="admin-main">
      <div className="gravity-admin-heading">
        <div className="console-page-heading"><div className="console-title">{section === 'production' ? <span className="production-title-icon"><Clapperboard size={28} strokeWidth={1.7} aria-hidden="true" /></span> : <GravityField />}<h1>{title}</h1></div><p>{subtitle}</p></div>
        {badge && <div className="gravity-admin-health">{badge}</div>}
      </div>
      <AdminWorkspace scope={session.draftScope ?? session.id} recent={session.recent}>{children}</AdminWorkspace>
    </main>
    <footer className="console-shell-footer"><span>Gravity 管理员控制台</span><span>用户、收入、权益与交付，统一管理</span></footer>
    <AdminMotion />
  </div>;
}

export function AdminTip({ tone = "ok", children }: { tone?: "ok" | "error"; children: ReactNode }) {
  return <div className={`gravity-admin-tip${tone === "error" ? " is-error" : ""}`} role={tone === "error" ? "alert" : "status"}>
    {tone === "error" ? <TriangleAlert size={19} aria-hidden="true" /> : <CircleCheck size={19} aria-hidden="true" />}<div>{children}</div>
  </div>;
}
