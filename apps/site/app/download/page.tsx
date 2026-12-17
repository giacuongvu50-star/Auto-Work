import Link from "next/link";
import { Apple, ArrowRight, Download, Monitor, ShieldCheck, Sparkles } from "lucide-react";
import { getSiteContent } from "@/lib/content";

export const metadata = {
  title: "下载引力场客户端 · 引力场 Gravity",
  description: "下载 Windows 或 macOS 客户端，开始产品诊断、内容创作与数据复盘。",
};

export const dynamic = "force-dynamic";

function publishedDownload(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !["example.com", "www.example.com", "example.org", "www.example.org"].includes(parsed.hostname);
  } catch {
    return false;
  }
}

function PlatformCard({ name, icon: Icon, url, version }: { name: string; icon: typeof Apple; url: string; version: string }) {
  const available = publishedDownload(url);
  return (
    <article className="gravity-final-download-card">
      <div className="gravity-final-download-icon"><Icon size={28} /></div>
      <div><h2>{name} 版</h2><p>{available ? `当前发布版本 ${version}` : "安装包准备中，发布后可从这里获取"}</p></div>
      {available ? <a className="gravity-final-primary" href={url}><Download size={16} /> 下载 {name} 版</a> : <span className="gravity-final-download-pending" aria-label={`${name} 版尚未发布`}>即将发布</span>}
    </article>
  );
}

export default async function DownloadPage() {
  const content = await getSiteContent();
  return (
    <div className="gravity-final-site">
      <header className="gravity-final-nav">
        <Link className="gravity-final-brand" href="/"><span>◇</span> Gravity</Link>
        <nav aria-label="官网导航"><Link href="/">首页</Link><Link aria-current="page" href="/download">下载</Link><Link href="/tutorial">使用教程</Link><Link href="/changelog">更新日志</Link><Link href="/privacy-policy">隐私政策</Link></nav>
      </header>
      <main className="gravity-final-main gravity-final-download">
        <section className="gravity-final-download-hero">
          <div><span className="gravity-final-eyebrow">GRAVITY DESKTOP</span><h1>下载客户端，<br /><em>开始你的工作空间。</em></h1><p>Gravity 的账号注册、媒体账号绑定、内容创作与数据复盘都在客户端完成。选择你的系统，安装后跟随教程开始。</p><Link className="gravity-final-secondary" href="/tutorial">查看使用教程 <ArrowRight size={16} /></Link></div>
          <aside><Sparkles size={26} /><strong>从想法到复盘，一处完成。</strong><span>诊断产品 · 规划内容 · 审核发布 · 看清结果</span><small>客户端界面与功能以实际安装版本为准</small></aside>
        </section>
        <section className="gravity-final-download-options" aria-label="客户端安装包">
          <PlatformCard name="macOS" icon={Apple} url={content.downloadMacUrl} version={content.version} />
          <PlatformCard name="Windows" icon={Monitor} url={content.downloadWinUrl} version={content.version} />
        </section>
        <section className="gravity-final-download-guide"><div><ShieldCheck size={22} /><strong>发布前始终由你确认</strong><p>内容生成、审核与发布分开管理；你可以逐条检查并调整。</p></div><div><Sparkles size={22} /><strong>首次使用从教程开始</strong><p>按步骤建立工作空间、绑定媒体账号，再导入已有作品。</p></div><Link href="/tutorial">阅读使用教程 <ArrowRight size={16} /></Link></section>
      </main>
      <footer className="gravity-final-footer"><span>◇ Gravity</span><div><Link href="/">首页</Link><Link href="/tutorial">使用教程</Link><Link href="/privacy-policy">隐私政策</Link></div><small>© 2026 引力场 Gravity</small></footer>
    </div>
  );
}
