import LogoMark from "../layout/LogoMark";
import type { ReactNode } from "react";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import AmbientSurface, { Orbit } from "../../../../../../../packages/ambient/AmbientEntrySurface";
import "./ambient-auth.css";
interface AuthShellProps { kicker: string; title: ReactNode; subtitle: ReactNode; onBack: () => void; children: ReactNode; tabs?: ReactNode; }
/** Authentication, reset, validation and session handling remain in the live forms. */
export default function AuthShell({ kicker, title, subtitle, onBack, children, tabs }: AuthShellProps) {
 const signup = kicker === "CREATE YOUR WORKSPACE";
 return <AmbientSurface className="desktop-auth"><main className="entry"><header className="entry-top"><div className="logo"><LogoMark size={32}/>Gravity<span className="context">桌面客户端</span></div><button type="button" onClick={onBack} className="entry-return"><ArrowLeft size={16} />返回</button></header><section className="entry-art"><Orbit /><div className="entry-copy"><div className="entry-word">{signup ? <>Begin here.</> : <>Welcome<br />to your orbit.</>}</div><h1>{signup ? <>你的下一个好想法，<br />在这里开始。</> : <>回到你的节奏，<br />继续未完成的好想法。</>}</h1><p>给灵感一个落点，让创作持续发生。<br />从第一句草稿，到下一次回响。</p></div><div className="entry-art-foot"><span>灵感 · 创作 · 发布 · 复盘</span><span>Gravity</span></div></section><section className="entry-form-area"><div className="entry-form gravity-auth-form">{tabs && <nav className="segmented" aria-label="登录注册切换">{tabs}</nav>}<h2>{title}</h2><p>{subtitle}</p>{children}<div className="form-note"><ShieldCheck size={16} />你的内容与媒体账号，归属于自己的工作空间。</div></div></section></main></AmbientSurface>;
}
